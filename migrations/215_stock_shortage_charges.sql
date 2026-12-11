-- Bar shortages charged to an employee as a debt
-- (docs/plans/shortage-charged-to-employee.md, slice 1).
--
-- A bar shortage is a daily_stock_counts row with a negative adjustment and
-- reason 'shortage' (164/188). The owner may charge some or all of its units
-- to one or more employees. The stock count is never touched: the charge is
-- its own append-only ledger that points at the write-off, and each person's
-- share is a salary entry of the new kind 'shortage_charge', a debt in the same
-- "owes" pot as an employee loan (209), repaid by the existing
-- 'loan_repayment' entries (from salary or to the owner).
--
--   unit price   = the saved count's sale_price ('sale') or cost_price ('cost')
--   charge total = round(sum(units x unit price))           -- whole UZS
--   shares       = whole UZS per employee, sum <= total     -- rest is the club's loss
--   owes         = live loans + live shortage charges - live repayments
--
-- A charge has no expense and moves no cash; earned pay, salary paid, the
-- salary balance, KPI and bar profit are unchanged by it.
--
-- 1. salary_entries_kind_check also allows 'shortage_charge'; the trigger
--    salary_entries_shortage_charge_guard lets such a row be inserted only by
--    charge_stock_shortage (a transaction-local setting naming its id, as 209
--    does for repayments), keeps it unchanged apart from its deletion, and
--    refuses deleting one that would leave repayments above what is owed
--    (hint 'loan_has_repayments', as for a loan).
-- 2. stock_shortage_charges (one row per employee per save) and
--    stock_shortage_charge_lines (the stock rows and units each covers):
--    owner-only read, no write grants, append-only (club cascade excepted).
--    A charge is live while its salary entry has deleted_at null; deleting
--    that entry in Salaries (delete_salary_record, 113, unchanged) frees the
--    units to be charged again.
-- 3. charge_stock_shortage(): owner only; takes the club's stock advisory
--    lock, then locks the stock rows and the employees, takes prices from the saved rows, refuses anything that is
--    not a shortage or more units than are left uncharged; idempotent on the
--    request id (the batch id).
-- 4. employee_loan_outstanding() (209) also counts live shortage charges, so
--    the repayment cap, the loan delete guard and the hidden-employee guard of
--    209 cover the new kind. REPLACED: this is the only existing function the
--    file redefines; its signature, owner and grants are unchanged. The new
--    trigger salary_entries_repayment_after_debt refuses a repayment dated
--    before the employee's first live loan or shortage charge (209's RPC,
--    unchanged, checks loans only).
-- 5. daily_stock_counts_charged_guard: a stock edit may not reduce, remove,
--    move or switch a shortage below its live charged units.
-- 6. get_stock_shortage_charges(): the ledger's read of charged units and
--    amounts per (date, product), owner only.
-- 7. Activity audit (183): a charge's creation and its deletion are logged
--    in entry_audit_logs under 'stock_shortage_charges' (not shown on
--    /history and not announced by the activity notices; the charge's own
--    notice comes with the API in slice 2).
--
-- Additive only: two new tables, a kind check that allows one more value, a
-- partial index, new triggers and functions, and the one replaced read
-- function above. No existing row is changed. The DROPs are DROP CONSTRAINT /
-- DROP TRIGGER / DROP POLICY IF EXISTS of objects this file (re)creates, so it
-- can run again. Re-runnable.

-- 1. The new salary entry kind ------------------------------------------------

alter table public.salary_entries drop constraint if exists salary_entries_kind_check;
alter table public.salary_entries add constraint salary_entries_kind_check
  check (kind in ('payment', 'bonus', 'fine', 'absence', 'loan_repayment', 'shortage_charge'));

-- One employee's debts and repayments (employee_loan_outstanding below).
create index if not exists salary_entries_debts
  on public.salary_entries(club_id, employee_id, date)
  where is_loan or kind in ('loan_repayment', 'shortage_charge');

-- 2. The charge ledger --------------------------------------------------------

create table if not exists public.stock_shortage_charges (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  -- The request id of the save; one batch = one sheet save, one row per person.
  batch_id uuid not null,
  employee_id uuid not null,
  salary_entry_id uuid not null unique,
  basis text not null check (basis in ('sale', 'cost')),
  amount numeric(16,2) not null check (amount > 0 and amount < 100000000000000 and amount = round(amount)),
  comment text not null default '' check (length(comment) <= 200),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (club_id, id),
  unique (club_id, batch_id, employee_id),
  foreign key (club_id, employee_id) references public.salary_employees(club_id, id),
  foreign key (club_id, salary_entry_id) references public.salary_entries(club_id, id)
);
create index if not exists stock_shortage_charges_employee
  on public.stock_shortage_charges(club_id, employee_id);

create table if not exists public.stock_shortage_charge_lines (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  charge_id uuid not null,
  stock_date date not null,
  product_id uuid not null,
  -- Fractional when one stock row is split between people.
  units numeric(12,3) not null check (units > 0),
  -- The saved count's price on the charge's basis, and units x that price.
  unit_price numeric not null check (unit_price >= 0),
  amount numeric(16,2) not null check (amount >= 0),
  unique (charge_id, stock_date, product_id),
  foreign key (club_id, charge_id) references public.stock_shortage_charges(club_id, id) on delete cascade,
  foreign key (club_id, stock_date, product_id) references public.daily_stock_counts(club_id, date, product_id)
);
create index if not exists stock_shortage_charge_lines_stock
  on public.stock_shortage_charge_lines(club_id, stock_date, product_id);

alter table public.stock_shortage_charges enable row level security;
alter table public.stock_shortage_charge_lines enable row level security;
revoke all on public.stock_shortage_charges, public.stock_shortage_charge_lines from public, anon, authenticated;
grant select on public.stock_shortage_charges, public.stock_shortage_charge_lines to authenticated;
drop policy if exists stock_shortage_charges_owner_read on public.stock_shortage_charges;
create policy stock_shortage_charges_owner_read on public.stock_shortage_charges for select to authenticated
  using (public.current_user_club_role(club_id) = 'owner');
drop policy if exists stock_shortage_charge_lines_owner_read on public.stock_shortage_charge_lines;
create policy stock_shortage_charge_lines_owner_read on public.stock_shortage_charge_lines for select to authenticated
  using (public.current_user_club_role(club_id) = 'owner');

-- Append-only: a charge is reversed by deleting its salary entry, never by
-- editing or removing these rows. Only the club's own deletion takes them.
create or replace function public.protect_stock_shortage_charge_rows()
returns trigger language plpgsql set search_path = public as $$
begin
  if TG_OP = 'DELETE' and not exists (select 1 from public.clubs where id = OLD.club_id) then
    return OLD;
  end if;
  raise exception 'A shortage charge is never edited or removed: delete its salary entry instead.'
    using errcode = '42501', hint = 'shortage_charge_append_only';
end;
$$;
revoke all on function public.protect_stock_shortage_charge_rows() from public, anon, authenticated;

drop trigger if exists stock_shortage_charges_append_only on public.stock_shortage_charges;
create trigger stock_shortage_charges_append_only before update or delete on public.stock_shortage_charges
  for each row execute function public.protect_stock_shortage_charge_rows();
drop trigger if exists stock_shortage_charge_lines_append_only on public.stock_shortage_charge_lines;
create trigger stock_shortage_charge_lines_append_only before update or delete on public.stock_shortage_charge_lines
  for each row execute function public.protect_stock_shortage_charge_rows();

-- Units of a stock row that are a shortage: a negative adjustment with reason
-- 'shortage' [': note']. 141's stock_write_off_quantity also counts 'expired';
-- only a shortage can be charged. TS mirror: stockShortageUnits.
create or replace function public.stock_shortage_units(p_adjustment numeric, p_reason text)
returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case
    when coalesce(p_adjustment, 0) < 0 and btrim(coalesce(p_reason, '')) ~ '^shortage(:|$)' then -p_adjustment
    else 0
  end;
$$;
revoke all on function public.stock_shortage_units(numeric, text) from public, anon;
grant execute on function public.stock_shortage_units(numeric, text) to authenticated;

-- Units of one stock row in live charges. Volatile on purpose: called after a
-- row lock (the RPC) or from a trigger, it must see charges committed since
-- the calling statement began.
create or replace function public.stock_shortage_charged_units(p_club_id uuid, p_date date, p_product_id uuid)
returns numeric language sql volatile security definer set search_path = public as $$
  select coalesce(sum(lines.units), 0)
  from public.stock_shortage_charge_lines lines
  join public.stock_shortage_charges charges on charges.club_id = lines.club_id and charges.id = lines.charge_id
  join public.salary_entries entries on entries.club_id = charges.club_id and entries.id = charges.salary_entry_id
  where lines.club_id = p_club_id and lines.stock_date = p_date and lines.product_id = p_product_id
    and entries.deleted_at is null
$$;
revoke all on function public.stock_shortage_charged_units(uuid, date, uuid) from public, anon, authenticated;

-- 4. The shared "owes" figure (REPLACES 209's definition) ---------------------

-- What an employee still owes: live loans and live shortage charges less live repayments.
create or replace function public.employee_loan_outstanding(p_club_id uuid, p_employee_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when e.kind = 'loan_repayment' then -e.amount else e.amount end), 0)
  from public.salary_entries e
  where e.club_id = p_club_id and e.employee_id = p_employee_id and e.deleted_at is null
    and (e.is_loan or e.kind in ('loan_repayment', 'shortage_charge'))
$$;
revoke all on function public.employee_loan_outstanding(uuid, uuid) from public, anon, authenticated;

-- 1 (cont.). The salary entry of a charge -------------------------------------

-- Inserted only by charge_stock_shortage; afterwards only its deletion (and
-- its Telegram coordinates) may change, and a deletion may not leave the
-- employee's repayments above what they owe.
create or replace function public.guard_salary_shortage_charge()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  mutable constant text[] := array['deleted_at', 'deleted_by', 'delete_reason', 'telegram_chat_id', 'telegram_message_id', 'updated_at'];
begin
  if TG_OP = 'INSERT' then
    if NEW.kind = 'shortage_charge'
      and coalesce(current_setting('app.salary_shortage_charge', true), '') <> NEW.id::text then
      raise exception 'A shortage charge is recorded through charge_stock_shortage.' using errcode = '42501';
    end if;
    return NEW;
  end if;
  if NEW.kind is distinct from OLD.kind and (NEW.kind = 'shortage_charge' or OLD.kind = 'shortage_charge') then
    raise exception 'A shortage charge cannot change its kind.';
  end if;
  if OLD.kind <> 'shortage_charge' then
    return NEW;
  end if;
  if (to_jsonb(NEW) - mutable) <> (to_jsonb(OLD) - mutable)
    or (OLD.deleted_at is not null and NEW.deleted_at is null) then
    raise exception 'A shortage charge is never edited: delete it and charge again.' using errcode = '42501';
  end if;
  if OLD.deleted_at is null and NEW.deleted_at is not null
    and public.employee_loan_outstanding(OLD.club_id, OLD.employee_id) - OLD.amount < 0 then
    raise exception 'This shortage charge has repayments: delete them first.' using hint = 'loan_has_repayments';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_salary_shortage_charge() from public, anon, authenticated;

drop trigger if exists salary_entries_shortage_charge_guard on public.salary_entries;
create trigger salary_entries_shortage_charge_guard before insert or update on public.salary_entries
  for each row execute function public.guard_salary_shortage_charge();

-- A repayment is never dated before the employee's first live debt, a loan
-- or a shortage charge. 209's RPC checks only loans and stays unchanged; this
-- trigger covers both, with the same plain error the RPC raises for loans.
create or replace function public.guard_salary_repayment_date()
returns trigger language plpgsql security definer set search_path = public as $$
declare first_debt date;
begin
  if NEW.kind = 'loan_repayment' then
    select min(e.date) into first_debt from public.salary_entries e
      where e.club_id = NEW.club_id and e.employee_id = NEW.employee_id and e.deleted_at is null
        and (e.is_loan or e.kind = 'shortage_charge');
    if first_debt is not null and NEW.date < first_debt then
      raise exception 'Invalid salary entry.';
    end if;
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_salary_repayment_date() from public, anon, authenticated;

drop trigger if exists salary_entries_repayment_after_debt on public.salary_entries;
create trigger salary_entries_repayment_after_debt before insert on public.salary_entries
  for each row execute function public.guard_salary_repayment_date();

-- 3. Charging -----------------------------------------------------------------

-- p_lines:  [{ "date": "YYYY-MM-DD", "product_id": uuid, "units": number }]  (each stock row once)
-- p_shares: [{ "employee_id": uuid, "amount": whole UZS }]                    (each employee once)
-- Each employee's charge covers every line, its units split in proportion to
-- the shares (the largest share takes the rounding), so all chosen units are
-- charged even when the shares forgive part of the value.
create or replace function public.charge_stock_shortage(
  p_club_id uuid, p_request_id uuid, p_basis text, p_lines jsonb, p_shares jsonb, p_comment text
) returns table(charge_id uuid, employee_id uuid, salary_entry_id uuid, amount numeric, created boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_today date;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_line record;
  v_share record;
  v_stock public.daily_stock_counts;
  v_employee public.salary_employees;
  v_active boolean;
  v_dates date[] := '{}';
  v_products uuid[] := '{}';
  v_units numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_allocated numeric[] := '{}';
  v_value numeric := 0;
  v_total numeric;
  v_shares_sum numeric := 0;
  v_share_count integer;
  v_latest date;
  v_index integer;
  v_position integer := 0;
  v_part numeric;
  v_written integer;
  v_left numeric;
  v_entry_id uuid;
  v_charge_id uuid;
  v_entry_date date;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can charge a shortage to an employee.' using errcode = '42501';
  end if;
  if p_request_id is null or p_basis is null or p_basis not in ('sale', 'cost')
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_shares) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 1000
    or jsonb_array_length(p_shares) not between 1 and 50
    or length(v_comment) > 200 then
    raise exception 'Invalid shortage charge.';
  end if;

  -- The lock every stock save of the club takes first (save_closing_stock_counts 034/038,
  -- record_stock_write_off 188), before any count row: a sheet save locking its rows in
  -- another order then waits here instead of deadlocking. Employee rows are locked only
  -- after it, and no path that holds an employee lock goes on to the stock lock.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));
  -- One save at a time per request id, so a retry waits for the first and then answers with it.
  perform pg_advisory_xact_lock(hashtextextended('charge_stock_shortage:' || p_request_id::text, 0));
  if exists (select 1 from public.stock_shortage_charges c where c.club_id = p_club_id and c.batch_id = p_request_id) then
    if exists (
        select c.employee_id, c.amount, c.basis, c.comment from public.stock_shortage_charges c
        where c.club_id = p_club_id and c.batch_id = p_request_id
        except
        select s.employee_id, s.amount, p_basis, v_comment from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric))
      or exists (
        select s.employee_id, s.amount, p_basis, v_comment from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
        except
        select c.employee_id, c.amount, c.basis, c.comment from public.stock_shortage_charges c
        where c.club_id = p_club_id and c.batch_id = p_request_id)
      or exists (
        select l.stock_date, l.product_id, sum(l.units) from public.stock_shortage_charge_lines l
        join public.stock_shortage_charges c on c.club_id = l.club_id and c.id = l.charge_id
        where c.club_id = p_club_id and c.batch_id = p_request_id group by l.stock_date, l.product_id
        except
        select r.date, r.product_id, r.units from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric))
      or exists (
        select r.date, r.product_id, r.units from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
        except
        select l.stock_date, l.product_id, sum(l.units) from public.stock_shortage_charge_lines l
        join public.stock_shortage_charges c on c.club_id = l.club_id and c.id = l.charge_id
        where c.club_id = p_club_id and c.batch_id = p_request_id group by l.stock_date, l.product_id) then
      raise exception 'This request has already been used for a different entry.';
    end if;
    return query select c.id, c.employee_id, c.salary_entry_id, c.amount, false
      from public.stock_shortage_charges c
      where c.club_id = p_club_id and c.batch_id = p_request_id
      order by c.amount, c.employee_id;
    return;
  end if;

  v_today := public.club_business_date(p_club_id);

  -- Lines: each stock row once, locked in a fixed order, a shortage with units left.
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
    where r.date is null or r.product_id is null or r.units is null
      or r.units::text in ('NaN', 'Infinity', '-Infinity') or r.units <= 0 or r.units <> round(r.units, 3)
      or r.units >= 1000000000 or r.date > v_today
  ) or (
    select count(*) <> count(distinct (r.date, r.product_id))
    from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
  ) then
    raise exception 'Invalid shortage charge.';
  end if;
  for v_line in
    select r.date, r.product_id, r.units
    from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
    order by r.date, r.product_id
  loop
    select * into v_stock from public.daily_stock_counts counts
      where counts.club_id = p_club_id and counts.date = v_line.date and counts.product_id = v_line.product_id
      for update;
    if not found or public.stock_shortage_units(v_stock.adjustment_quantity, v_stock.adjustment_reason) <= 0 then
      raise exception 'Only a bar shortage can be charged to an employee.' using hint = 'not_a_shortage';
    end if;
    v_left := public.stock_shortage_units(v_stock.adjustment_quantity, v_stock.adjustment_reason)
      - public.stock_shortage_charged_units(p_club_id, v_line.date, v_line.product_id);
    if v_line.units > v_left then
      raise exception 'More units than are left to charge: % of %.', v_line.units, greatest(v_left, 0)
        using hint = 'shortage_overcharged';
    end if;
    v_dates := v_dates || v_line.date;
    v_products := v_products || v_line.product_id;
    v_units := v_units || v_line.units;
    v_prices := v_prices || greatest(coalesce(case when p_basis = 'sale' then v_stock.sale_price else v_stock.cost_price end, 0), 0);
    v_allocated := v_allocated || 0::numeric;
    v_value := v_value + v_line.units * v_prices[array_length(v_prices, 1)];
    v_latest := greatest(v_latest, v_line.date);
  end loop;
  v_total := round(v_value);

  -- Shares: whole UZS, each employee once, together at most the total.
  if exists (
    select 1 from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
    where s.employee_id is null or s.amount is null or s.amount::text in ('NaN', 'Infinity', '-Infinity')
      or s.amount <= 0 or s.amount <> round(s.amount) or s.amount >= 100000000000000
  ) or (
    select count(*) <> count(distinct s.employee_id) from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
  ) then
    raise exception 'Invalid shortage charge.';
  end if;
  select coalesce(sum(s.amount), 0), count(*) into v_shares_sum, v_share_count
    from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric);
  if v_total <= 0 or v_shares_sum > v_total then
    raise exception 'The shares are above the charge total: % of %.', v_shares_sum, v_total using hint = 'shortage_shares_too_large';
  end if;

  -- The employee row is the lock every payroll write of this employee takes; ids in order.
  for v_share in
    select s.employee_id from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric) order by s.employee_id
  loop
    select * into v_employee from public.salary_employees e
      where e.club_id = p_club_id and e.id = v_share.employee_id for update;
    if not found or v_employee.deleted_at is not null or v_employee.joined_on > v_today then
      raise exception 'Employee does not belong to this club.';
    end if;
    select r.active into v_active from public.salary_rates r
      where r.club_id = p_club_id and r.employee_id = v_share.employee_id and r.deleted_at is null and r.effective_date <= v_today
      order by r.effective_date desc limit 1;
    if v_active is distinct from true then
      raise exception 'Only an active employee can be charged.' using hint = 'employee_not_active';
    end if;
  end loop;

  -- Smallest share first: the largest takes what rounding leaves of each line.
  for v_share in
    select s.employee_id, s.amount from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
    order by s.amount, s.employee_id
  loop
    v_position := v_position + 1;
    select * into v_employee from public.salary_employees e where e.club_id = p_club_id and e.id = v_share.employee_id;
    v_entry_id := gen_random_uuid();
    v_charge_id := gen_random_uuid();
    -- The latest write-off day of the save, never before joining nor after today.
    v_entry_date := least(v_today, greatest(v_employee.joined_on, v_latest));

    -- Transaction-local: read only by guard_salary_shortage_charge for this entry id.
    perform set_config('app.salary_shortage_charge', v_entry_id::text, true);
    insert into public.salary_entries(id, club_id, employee_id, date, kind, amount, comment, created_by)
      values (v_entry_id, p_club_id, v_share.employee_id, v_entry_date, 'shortage_charge', v_share.amount, v_comment, auth.uid());
    perform set_config('app.salary_shortage_charge', '', true);

    insert into public.stock_shortage_charges(id, club_id, batch_id, employee_id, salary_entry_id, basis, amount, comment, created_by)
      values (v_charge_id, p_club_id, p_request_id, v_share.employee_id, v_entry_id, p_basis, v_share.amount, v_comment, auth.uid());

    v_written := 0;
    for v_index in 1 .. coalesce(array_length(v_units, 1), 0) loop
      v_part := case when v_position = v_share_count then v_units[v_index] - v_allocated[v_index]
        else round(v_units[v_index] * v_share.amount / v_shares_sum, 3) end;
      if v_part < 0 then
        raise exception 'A share is too small to cover any unit.' using hint = 'shortage_share_too_small';
      end if;
      v_allocated[v_index] := v_allocated[v_index] + v_part;
      if v_part > 0 then
        insert into public.stock_shortage_charge_lines(club_id, charge_id, stock_date, product_id, units, unit_price, amount)
          values (p_club_id, v_charge_id, v_dates[v_index], v_products[v_index], v_part, v_prices[v_index], round(v_part * v_prices[v_index], 2));
        v_written := v_written + 1;
      end if;
    end loop;
    -- A share so small it covers no thousandth of a unit (TS mirror: allocateShortageChargeUnits).
    if v_written = 0 then
      raise exception 'A share is too small to cover any unit.' using hint = 'shortage_share_too_small';
    end if;

    charge_id := v_charge_id;
    employee_id := v_share.employee_id;
    salary_entry_id := v_entry_id;
    amount := v_share.amount;
    created := true;
    return next;
  end loop;
end;
$$;
revoke all on function public.charge_stock_shortage(uuid, uuid, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.charge_stock_shortage(uuid, uuid, text, jsonb, jsonb, text) to authenticated;

-- 5. A stock edit may not leave a charge pointing at nothing -----------------

create or replace function public.guard_charged_stock_shortage()
returns trigger language plpgsql security definer set search_path = public as $$
declare charged numeric;
begin
  -- Most edits (recounts, forward recalculation) leave the adjustment alone.
  if TG_OP = 'UPDATE'
    and NEW.club_id is not distinct from OLD.club_id and NEW.date is not distinct from OLD.date
    and NEW.product_id is not distinct from OLD.product_id
    and NEW.adjustment_quantity is not distinct from OLD.adjustment_quantity
    and NEW.adjustment_reason is not distinct from OLD.adjustment_reason then
    return NEW;
  end if;
  charged := public.stock_shortage_charged_units(OLD.club_id, OLD.date, OLD.product_id);
  if charged <= 0 then
    return case when TG_OP = 'DELETE' then OLD else NEW end;
  end if;
  if TG_OP = 'DELETE'
    or NEW.club_id is distinct from OLD.club_id or NEW.date is distinct from OLD.date
    or NEW.product_id is distinct from OLD.product_id
    or public.stock_shortage_units(NEW.adjustment_quantity, NEW.adjustment_reason) < charged then
    raise exception 'This shortage is charged to an employee: reverse the charge first.'
      using errcode = '23514', hint = 'shortage_charged';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_charged_stock_shortage() from public, anon, authenticated;

drop trigger if exists daily_stock_counts_charged_guard on public.daily_stock_counts;
create trigger daily_stock_counts_charged_guard before update or delete on public.daily_stock_counts
  for each row execute function public.guard_charged_stock_shortage();

-- 6. The ledger's read --------------------------------------------------------

-- Live charges per stock row in [p_from, p_to]: units, their value at the
-- charge's price, the money charged (each charge's amount spread over its
-- lines by value) and who, oldest first.
create or replace function public.get_stock_shortage_charges(p_club_id uuid, p_from date, p_to date)
returns table(stock_date date, product_id uuid, charged_units numeric, charged_value numeric, charged_amount numeric, charges jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can read shortage charges.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Invalid date range.';
  end if;
  return query
    with live as (
      select c.id, c.batch_id, c.employee_id, c.salary_entry_id, c.basis, c.amount, c.created_at, e.date as entry_date
      from public.stock_shortage_charges c
      join public.salary_entries e on e.club_id = c.club_id and e.id = c.salary_entry_id
      where c.club_id = p_club_id and e.deleted_at is null
        and exists (
          select 1 from public.stock_shortage_charge_lines l
          where l.club_id = c.club_id and l.charge_id = c.id and l.stock_date between p_from and p_to
        )
    ),
    charge_values as (
      select l.charge_id, sum(l.amount) as value
      from public.stock_shortage_charge_lines l
      where l.club_id = p_club_id and l.charge_id in (select live.id from live)
      group by l.charge_id
    ),
    parts as (
      select l.stock_date, l.product_id, l.units, l.amount as value, live.*,
        case when cv.value > 0 then live.amount * l.amount / cv.value else 0 end as charged
      from public.stock_shortage_charge_lines l
      join live on live.id = l.charge_id
      join charge_values cv on cv.charge_id = l.charge_id
      where l.club_id = p_club_id and l.stock_date between p_from and p_to
    )
    select parts.stock_date, parts.product_id,
      sum(parts.units), round(sum(parts.value), 2), round(sum(parts.charged), 2),
      jsonb_agg(jsonb_build_object(
        'charge_id', parts.id,
        'batch_id', parts.batch_id,
        'salary_entry_id', parts.salary_entry_id,
        'employee_id', parts.employee_id,
        'employee_name', staff.name,
        'basis', parts.basis,
        'units', parts.units,
        'value', parts.value,
        'amount', round(parts.charged, 2),
        'charge_amount', parts.amount,
        'entry_date', parts.entry_date,
        'created_at', parts.created_at
      ) order by parts.created_at, staff.name)
    from parts
    join public.salary_employees staff on staff.club_id = p_club_id and staff.id = parts.employee_id
    group by parts.stock_date, parts.product_id
    order by parts.stock_date, parts.product_id;
end;
$$;
revoke all on function public.get_stock_shortage_charges(uuid, date, date) from public, anon;
grant execute on function public.get_stock_shortage_charges(uuid, date, date) to authenticated;

-- 7. Activity audit -----------------------------------------------------------

drop trigger if exists record_activity_audit on public.stock_shortage_charges;
create trigger record_activity_audit after insert on public.stock_shortage_charges
  for each row execute function public.record_activity_audit('club_id', 'id');

-- A charge is reversed by deleting its salary entry; log it against the charge.
create or replace function public.record_shortage_charge_deletion_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare charge public.stock_shortage_charges;
begin
  select * into charge from public.stock_shortage_charges
    where club_id = NEW.club_id and salary_entry_id = NEW.id;
  if found and exists (select 1 from public.clubs where id = NEW.club_id) then
    insert into public.entry_audit_logs (club_id, table_name, row_id, action, old_row, new_row, changed_by, changed_on)
    values (
      NEW.club_id, 'stock_shortage_charges', charge.id::text, 'update',
      to_jsonb(charge) || jsonb_build_object('deleted_at', null, 'deleted_by', null, 'delete_reason', null),
      to_jsonb(charge) || jsonb_build_object('deleted_at', NEW.deleted_at, 'deleted_by', NEW.deleted_by, 'delete_reason', NEW.delete_reason),
      auth.uid(),
      public.club_business_date(NEW.club_id, now())
    );
  end if;
  return NEW;
end;
$$;
revoke all on function public.record_shortage_charge_deletion_audit() from public, anon, authenticated;

drop trigger if exists record_activity_audit_shortage_charge_deleted on public.salary_entries;
create trigger record_activity_audit_shortage_charge_deleted after update on public.salary_entries
  for each row when (old.kind = 'shortage_charge' and old.deleted_at is null and new.deleted_at is not null)
  execute function public.record_shortage_charge_deletion_audit();
