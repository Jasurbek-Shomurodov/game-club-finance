-- Collect bar money: a "bar" line in collected money (docs/plans/bar-money-collection.md, slice 1).
--
-- The owner collects Game Club money every day (169). Bar customers pay only
-- in cash, and the owner wants to take the bar's cash the same way: collected
-- money gets one more line, 'bar', next to cash, terminal, card and
-- PlayStation. Bar money is never inside a Game Club figure: the bar has its
-- own till and its own collected balance.
--
--   bar till (a running balance per month, from zero on the 1st, like 169)
--     = bar sales (daily_stock_counts.bar_income, by date)
--     - stock purchases (quantity x cost_price, dated 2026-07-02 or later)
--     - bar expenses (payment_source 'bar', not paid from the reserve, not from collected)
--     - bar reserve deposits + bar reserve returns (not from collected, by entry_date, period_month = month)
--     - bar collections
--   bar collected = bar collections - bar expenses paid from collected - bar deposits from collected
--   bar till + bar collected = bar money left (calculateBarMoneyLeft), unchanged.
--
-- Only where the cash sits changes. Bar sales, bar cost, accounting profit,
-- bar money left, owner profit, withdrawals, carryovers and salary KPIs read
-- none of this.
--
-- Never negative, narrower than Game Club's 146 on purpose:
--   * a bar collection may not leave the bar till below zero on its day or
--     any later day of the month (money_collections_never_negative, 169,
--     through assert_method_never_negative(club, 'bar', date));
--   * spending collected bar money (an expense, a reserve deposit) may not
--     leave bar collected below zero (assert_collected_never_negative);
--   * ordinary bar expenses, stock purchases and stock counts stay unchecked
--     by the bar till, as today: the till dips below zero a few days a month
--     when stock is bought before it sells.
--
-- REPLACES FINANCIAL RPCS AND TRIGGER FUNCTIONS (each keeps its signature,
-- grants and every Game Club behaviour; only the 'bar' line is added):
--   method_daily_balances      (169) a 'bar' branch; the Game Club collected
--                                    branch now also requires a Game Club
--                                    expense / deposit, so bar rows never count
--                                    as Game Club cash
--   expenses_collected_guard   (169) a bar expense in cash may be paid from collected
--   expenses_never_negative    (169) a bar expense paid from collected checks bar collected
--   owner_reserve_never_negative (169) a bar deposit from collected checks bar collected
--   get_collection_balances    (169) adds 'bar': { till, collected, month_sales },
--                                    till and collected in whole sums (floored)
--   get_collected_money_moves  (169, grant 186) bar moves report method 'bar'
--   collect_money              (169) accepts 'bar'
--   move_collected_to_reserve  (169) accepts 'bar' (stored as a bar deposit,
--                                    source 'bar', no payment method)
-- deposit_owner_profit_to_reserve (198) is Game Club only (it has no source)
-- and is left unchanged.
--
-- NEW FUNCTION deposit_bar_profit_to_reserve: 198's split for the bar. A bar
-- deposit from Owner Profit used to come out of the bar till alone, unchecked;
-- once the bar's cash was collected that left the till below zero, collected
-- bar money overstated and later bar collections refused. Now the till gives
-- what it holds from that day on (floored) with p_id, and the rest comes from
-- collected bar money through move_collected_to_reserve with an id derived
-- from p_id (p_id itself when the till gives nothing). Whatever neither holds
-- still comes out of the till unchecked, as before 201, so no bar deposit that
-- passed before is refused now. Not an owner, or a malformed request: exactly
-- move_owner_profit_to_reserve, as before.
--
-- CONSTRAINTS WIDENED (dropped and re-added, every existing row still passes):
--   money_collections_method                adds 'bar'
--   owner_reserve_entries_from_collected    allows a bar deposit from collected
--
-- No row is inserted, changed or removed. Re-runnable.

alter table public.money_collections drop constraint if exists money_collections_method;
alter table public.money_collections add constraint money_collections_method
  check (payment_method in ('cash', 'terminal', 'card', 'playstation', 'bar'));

alter table public.owner_reserve_entries drop constraint if exists owner_reserve_entries_from_collected;
alter table public.owner_reserve_entries add constraint owner_reserve_entries_from_collected
  check (not from_collected or (kind = 'deposit' and source in ('game_club', 'bar')));

-- An expense paid from collected money: a Game Club expense in sums (169), or
-- a bar expense in cash (201); never the reserve, payroll or a shortage; by
-- someone who collects (or an owner); and it stays paid that way.
create or replace function public.expenses_collected_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.paid_from_collected is distinct from old.paid_from_collected then
    raise exception 'Where an expense was paid from cannot be changed.' using errcode = '23514';
  end if;
  if not new.paid_from_collected then
    return new;
  end if;
  -- No CASE here: PL/pgSQL ends an IF condition at the first THEN, even one inside a CASE.
  if new.paid_from_reserve or new.cash_shortage_id is not null or new.salary_entry_id is not null
    or new.payment_method is null
    or not ((coalesce(new.payment_source, 'game_club') = 'bar' and new.payment_method = 'cash')
      or (coalesce(new.payment_source, 'game_club') = 'game_club'
        and new.payment_method in ('cash', 'terminal', 'card', 'playstation'))) then
    raise exception 'Only a Game Club expense in sums or a bar expense in cash can be paid from collected money.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null
    and not public.current_user_can_access_club_feature(new.club_id, 'collection')
    and public.current_user_club_role(new.club_id) is distinct from 'owner' then
    raise exception 'Collection access is required to pay from collected money.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.expenses_collected_guard() from public, anon, authenticated;

-- Each day's closing balance of a method ('bar' for the bar) in the till or in
-- collected money. Game Club: 169 unchanged, except that collected money's
-- expenses and deposits must be Game Club's. Bar: the flows at the top.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity' else date_trunc('month', p_from)::date end as lo,
      case when p_method = 'usd' then date 'infinity' else (date_trunc('month', p_from) + interval '1 month')::date end as hi,
      date_trunc('month', p_from)::date as month_start
  ), till(day, amount) as (
    select e.date, case p_method
        when 'cash' then coalesce(e.cash_income, 0)
        when 'terminal' then coalesce(e.terminal_income, 0)
        when 'card' then coalesce(e.card_income, 0)
        else coalesce(e.playstation_income, 0) end
    from public.daily_cash_entries e, bounds b
    where p_method in ('cash', 'terminal', 'card', 'playstation')
      and e.club_id = p_club_id and e.date >= b.lo and e.date < b.hi
    union all
    select x.date, -case when p_method = 'usd' then coalesce(x.usd_amount, 0) else x.amount end
    from public.expenses x, bounds b
    where p_method <> 'bar'
      and x.club_id = p_club_id and x.date >= b.lo and x.date < b.hi
      and not x.paid_from_collected
      and case when p_method = 'usd' then x.payment_method = 'usd'
        else coalesce(x.payment_source, 'game_club') = 'game_club'
          and x.payment_method is distinct from 'usd'
          and not x.paid_from_reserve
          and case when x.payment_method in ('cash', 'terminal', 'playstation') then x.payment_method else 'card' end = p_method
        end
    union all
    select d.date, d.amount
    from public.debt_payments d, bounds b
    where p_method in ('cash', 'terminal', 'card')
      and d.club_id = p_club_id and d.date >= b.lo and d.date < b.hi
      and case when d.payment_method in ('cash', 'terminal') then d.payment_method else 'card' end = p_method
    union all
    select m.date, case when m.to_method = p_method then m.to_amount else 0 end
      - case when m.from_method = p_method then m.from_amount else 0 end
    from public.money_exchanges m, bounds b
    where p_method <> 'bar'
      and m.club_id = p_club_id and m.date >= b.lo and m.date < b.hi
      and (m.from_method = p_method or m.to_method = p_method)
    union all
    select r.entry_date, case r.kind when 'deposit' then -r.amount else r.amount end
    from public.owner_reserve_entries r, bounds b
    where p_method in ('cash', 'terminal', 'card', 'playstation')
      and r.club_id = p_club_id and r.source = 'game_club' and r.payment_method = p_method
      and r.period_month = b.month_start and not r.from_collected
    -- The bar's till: its sales, less what stock, bar expenses and the reserve took.
    union all
    select s.date, coalesce(s.bar_income, 0)
    from public.daily_stock_counts s, bounds b
    where p_method = 'bar'
      and s.club_id = p_club_id and s.date >= b.lo and s.date < b.hi
    union all
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.date >= greatest(b.lo, date '2026-07-02') and p.date < b.hi
    union all
    select x.date, -x.amount
    from public.expenses x, bounds b
    where p_method = 'bar'
      and x.club_id = p_club_id and x.date >= b.lo and x.date < b.hi
      and x.payment_source = 'bar'
      and not x.paid_from_reserve and x.payment_method is distinct from 'usd'
      and not x.paid_from_collected
    union all
    select r.entry_date, case r.kind when 'deposit' then -r.amount else r.amount end
    from public.owner_reserve_entries r, bounds b
    where p_method = 'bar'
      and r.club_id = p_club_id and r.source = 'bar'
      and r.period_month = b.month_start and not r.from_collected
    union all
    select c.date, -c.amount
    from public.money_collections c, bounds b
    where c.club_id = p_club_id and c.payment_method = p_method and c.date >= b.lo and c.date < b.hi
  ), collected(day, amount) as (
    select c.date, c.amount
    from public.money_collections c, bounds b
    where c.club_id = p_club_id and c.payment_method = p_method and c.date >= b.lo and c.date < b.hi
    union all
    select x.date, -x.amount
    from public.expenses x, bounds b
    where x.club_id = p_club_id and x.paid_from_collected
      and case when coalesce(x.payment_source, 'game_club') = 'bar' then 'bar'
        when coalesce(x.payment_source, 'game_club') = 'game_club' then x.payment_method end = p_method
      and x.date >= b.lo and x.date < b.hi
    union all
    select r.entry_date, -r.amount
    from public.owner_reserve_entries r, bounds b
    where r.club_id = p_club_id and r.from_collected
      and case when r.source = 'bar' then 'bar' when r.source = 'game_club' then r.payment_method end = p_method
      and r.period_month = b.month_start
  ), flows as (
    select * from till where p_holder = 'till'
    union all
    select * from collected where p_holder = 'collected' and p_method <> 'usd'
  )
  select day, sum(sum(amount)) over (order by day) as balance
  from flows group by day
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;

-- 169, with a bar expense paid from collected checked against collected bar money.
create or replace function public.expenses_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  spent numeric := case when new.payment_method = 'usd' then new.usd_amount else new.amount end;
  spent_before numeric;
  -- Collected money's line: the bar has one of its own, Game Club one per method.
  collected_line text := case when coalesce(new.payment_source, 'game_club') = 'bar' then 'bar' else new.payment_method end;
begin
  if tg_op = 'UPDATE' then
    spent_before := case when old.payment_method = 'usd' then old.usd_amount else old.amount end;
  end if;
  if new.paid_from_collected then
    if tg_op = 'UPDATE' and old.payment_method = new.payment_method
      and coalesce(old.payment_source, 'game_club') = coalesce(new.payment_source, 'game_club')
      and new.date >= old.date and spent <= spent_before then
      return null;
    end if;
    perform public.assert_collected_never_negative(new.club_id, collected_line, new.date);
    return null;
  end if;
  -- Paid by money that is not a Game Club method, or a shortage already gone.
  if new.cash_shortage_id is not null or new.paid_from_reserve
    or (coalesce(new.payment_source, 'game_club') <> 'game_club' and new.payment_method is distinct from 'usd') then
    return null;
  end if;
  -- A change that spends no more, from the same method, no earlier, is always fine.
  if tg_op = 'UPDATE'
    and public.expense_method_bucket(old.payment_method) = public.expense_method_bucket(new.payment_method)
    and coalesce(old.payment_source, 'game_club') = coalesce(new.payment_source, 'game_club')
    and not old.paid_from_reserve
    and old.cash_shortage_id is null
    and new.date >= old.date
    and spent <= spent_before then
    return null;
  end if;
  perform public.assert_method_never_negative(new.club_id, public.expense_method_bucket(new.payment_method), new.date);
  return null;
end;
$$;
revoke all on function public.expenses_never_negative() from public, anon, authenticated;

-- 169, with a bar deposit from collected checked against collected bar money.
-- Other bar deposits stay unchecked, as before.
create or replace function public.owner_reserve_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  entry public.owner_reserve_entries := case when tg_op = 'INSERT' then new else old end;
begin
  if (tg_op = 'INSERT') <> (entry.kind = 'deposit') then
    return null;
  end if;
  if entry.source = 'bar' then
    if entry.from_collected then
      perform public.assert_collected_never_negative(entry.club_id, 'bar', entry.entry_date);
    end if;
    return null;
  end if;
  if entry.source <> 'game_club' or entry.payment_method not in ('cash', 'terminal', 'card', 'playstation') then
    return null;
  end if;
  if entry.from_collected then
    perform public.assert_collected_never_negative(entry.club_id, entry.payment_method, entry.entry_date);
  else
    perform public.assert_method_never_negative(entry.club_id, entry.payment_method, entry.entry_date);
  end if;
  return null;
end;
$$;
revoke all on function public.owner_reserve_never_negative() from public, anon, authenticated;

-- What the collect and pay-from-collected forms offer on a day: per Game Club
-- method (169), and the bar's own line with the month's bar sales so far
-- (the Collect form shows the bar row once the bar has sold something).
create or replace function public.get_collection_balances(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  result jsonb := '{}'::jsonb;
  method text;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;
  foreach method in array array['cash', 'terminal', 'card', 'playstation'] loop
    result := result || jsonb_build_object(method, jsonb_build_object(
      'till', public.method_spendable_from(p_club_id, method, p_date, 'till'),
      'collected', public.method_spendable_from(p_club_id, method, p_date, 'collected')));
  end loop;
  -- The bar till can hold a fraction (stock bought at a fractional cost
  -- price) and collect_money takes whole sums: offer whole sums, as 198 does.
  return result || jsonb_build_object('bar', jsonb_build_object(
    'till', floor(public.method_spendable_from(p_club_id, 'bar', p_date, 'till')),
    'collected', floor(public.method_spendable_from(p_club_id, 'bar', p_date, 'collected')),
    'month_sales', (
      select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date >= date_trunc('month', p_date)::date and s.date <= p_date)));
end;
$$;
revoke all on function public.get_collection_balances(uuid, date) from public, anon;
grant execute on function public.get_collection_balances(uuid, date) to authenticated;

-- Every move of collected money between two dates (169): collections
-- (positive), expenses it paid and deposits into the reserve (negative). The
-- bar's moves carry method 'bar'.
create or replace function public.get_collected_money_moves(p_club_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(moves) order by moves.date, moves.created_at, moves.id)
    from (
      select 'collect' as kind, c.request_id as id, c.date, c.payment_method as method, c.amount,
        c.comment, c.collected_by as created_by, c.created_at
      from public.money_collections c
      where c.club_id = p_club_id and c.date between p_from and p_to
      union all
      select 'expense', x.id, x.date,
        case when coalesce(x.payment_source, 'game_club') = 'bar' then 'bar' else x.payment_method end,
        -x.amount, x.comment, x.created_by, x.created_at
      from public.expenses x
      where x.club_id = p_club_id and x.paid_from_collected and x.date between p_from and p_to
      union all
      select 'reserve', r.id, r.entry_date,
        case when r.source = 'bar' then 'bar' else r.payment_method end,
        -r.amount, r.comment, r.created_by, r.created_at
      from public.owner_reserve_entries r
      where r.club_id = p_club_id and r.from_collected and r.entry_date between p_from and p_to
    ) moves
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_collected_money_moves(uuid, date, date) from public, anon;
grant execute on function public.get_collected_money_moves(uuid, date, date) to authenticated, service_role;

-- A collector takes money out of the till (169); 'bar' takes the bar's cash.
create or replace function public.collect_money(p_club_id uuid, p_request_id uuid, p_date date, p_amounts jsonb, p_comment text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  method text;
  amount numeric;
  saved int := 0;
begin
  if auth.uid() is null or not (public.current_user_can_access_club_feature(p_club_id, 'collection')
      or public.current_user_club_role(p_club_id) = 'owner') then
    raise exception 'Collection access is required to collect money.' using errcode = '42501';
  end if;
  if p_request_id is null or p_date is null or p_date < date '2000-01-01' or p_date > public.club_business_date(p_club_id) then
    raise exception 'Invalid collection date.' using errcode = '22007';
  end if;
  if p_amounts is null or jsonb_typeof(p_amounts) <> 'object' then
    raise exception 'Invalid collection amounts.' using errcode = '23514';
  end if;
  if exists (select 1 from public.money_collections where club_id = p_club_id and request_id = p_request_id) then
    return false;
  end if;
  for method, amount in select key, (value #>> '{}')::numeric from jsonb_each(p_amounts) loop
    if method not in ('cash', 'terminal', 'card', 'playstation', 'bar')
      or amount is null or amount < 0 or amount <> round(amount) or amount::text in ('NaN', 'Infinity', '-Infinity') then
      raise exception 'Invalid collection amounts.' using errcode = '23514';
    end if;
    if amount > 0 then
      insert into public.money_collections (club_id, request_id, date, payment_method, amount, comment, collected_by)
        values (p_club_id, p_request_id, p_date, method, amount, nullif(btrim(p_comment), ''), auth.uid());
      saved := saved + 1;
    end if;
  end loop;
  if saved = 0 then
    raise exception 'Nothing to collect.' using errcode = '23514';
  end if;
  return true;
end;
$$;
revoke all on function public.collect_money(uuid, uuid, date, jsonb, text) from public, anon;
grant execute on function public.collect_money(uuid, uuid, date, jsonb, text) to authenticated;

-- An owner moves collected money into the reserve (169). 'bar' moves collected
-- bar money: a bar deposit (source 'bar', no method) of the day's month,
-- limited by the bar's own available profit under the bar's bucket lock.
create or replace function public.move_collected_to_reserve(p_club_id uuid, p_id uuid, p_date date, p_payment_method text, p_amount numeric, p_comment text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  month_start date := date_trunc('month', p_date)::date;
  side text := case when p_payment_method = 'bar' then 'bar' else 'game_club' end;
  side_method text := case when p_payment_method = 'bar' then null else p_payment_method end;
  existing public.owner_reserve_entries;
  available numeric;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can use the reserve.' using errcode = '42501';
  end if;
  if p_id is null or p_date is null or p_date > public.club_business_date(p_club_id)
    or p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card', 'playstation', 'bar')
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount) or p_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Invalid reserve date, payment method or amount.' using errcode = '23514';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':' || side || ':' || month_start::text, 0));
  select * into existing from public.owner_reserve_entries where club_id = p_club_id and id = p_id;
  if found then
    if existing.kind <> 'deposit' or not existing.from_collected or existing.source <> side
      or existing.payment_method is distinct from side_method
      or existing.amount <> p_amount or existing.entry_date <> p_date then
      raise exception 'This request has already been used for a different reserve entry.';
    end if;
    return false;
  end if;

  available := public.owner_profit_bucket_available(p_club_id, side, side_method, month_start);
  if p_amount > available then
    raise exception 'The reserve deposit (%) exceeds the available % balance (%) for %',
      p_amount, side, greatest(available, 0), month_start
      using errcode = '23514', hint = 'reserve_exceeds_available';
  end if;
  insert into public.owner_reserve_entries
    (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by, from_collected)
    values (p_id, p_club_id, 'deposit', month_start, side, side_method, p_amount,
      nullif(btrim(p_comment), ''), p_date, auth.uid(), true);
  return true;
end;
$$;
revoke all on function public.move_collected_to_reserve(uuid, uuid, date, text, numeric, text) from public, anon;
grant execute on function public.move_collected_to_reserve(uuid, uuid, date, text, numeric, text) to authenticated, service_role;

-- A bar deposit from Owner Profit (/api/reserve): the till first, then
-- collected bar money (see the header). Locks in 198's order: the bar's
-- bucket for the month, then the expense lock the never-negative triggers take.
create or replace function public.deposit_bar_profit_to_reserve(
  p_club_id uuid, p_id uuid, p_period_month date, p_amount numeric,
  p_comment text default null, p_date date default null
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  collected_id uuid;
  on_day date;
  till numeric;
  collected numeric;
  till_room numeric;
  collected_part numeric;
  stored_count int;
  stored_amount numeric;
  stored_matches boolean;
  available numeric;
begin
  if auth.uid() is null or p_club_id is null or p_id is null or p_period_month is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount) or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_period_month <> date_trunc('month', p_period_month)::date then
    -- Not an owner's well-formed bar deposit: the original RPC decides (and refuses what it must).
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount, p_comment, p_date);
  end if;

  on_day := coalesce(p_date, greatest(p_period_month,
    least(public.club_business_date(p_club_id), (p_period_month + interval '1 month - 1 day')::date)));
  if date_trunc('month', on_day)::date <> p_period_month or on_day > public.club_business_date(p_club_id) then
    raise exception 'The reserve date must be in the chosen month and not in the future.' using errcode = '22008';
  end if;
  if p_period_month > date_trunc('month', public.club_business_date(p_club_id))::date then
    raise exception 'Owner profit cannot be reserved from a future month.' using errcode = '22008';
  end if;
  collected_id := md5(p_id::text || ':collected')::uuid;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':bar:' || p_period_month::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || p_club_id::text, 0));

  select count(*), coalesce(sum(amount), 0),
      coalesce(bool_and(kind = 'deposit' and source = 'bar' and payment_method is null
        and period_month = p_period_month and (p_date is null or entry_date = p_date)), true)
    into stored_count, stored_amount, stored_matches
    from public.owner_reserve_entries where club_id = p_club_id and id in (p_id, collected_id);
  if stored_count > 0 then
    if not stored_matches or stored_amount <> p_amount then
      raise exception 'This request has already been used for a different reserve entry.'
        using hint = 'reserve_request_reused';
    end if;
    return false;
  end if;

  available := public.owner_profit_bucket_available(p_club_id, 'bar', null, p_period_month);
  if p_amount > available then
    raise exception 'The reserve deposit (%) exceeds the available bar balance (%) for %',
      p_amount, greatest(available, 0), p_period_month
      using errcode = '23514', hint = 'reserve_exceeds_available';
  end if;

  till := floor(public.method_spendable_from(p_club_id, 'bar', on_day, 'till'));
  till_room := greatest(till, 0);
  collected := greatest(floor(coalesce(public.method_spendable_from(p_club_id, 'bar', on_day, 'collected'), 0)), 0);
  collected_part := case when p_amount <= till_room then 0 else least(p_amount - till_room, collected) end;
  if collected_part <= 0 then
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount, p_comment, on_day);
  end if;

  if p_amount - collected_part > 0 then
    perform public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount - collected_part, p_comment, on_day);
  else
    collected_id := p_id;
  end if;
  perform public.move_collected_to_reserve(p_club_id, collected_id, on_day, 'bar', collected_part, p_comment);
  return true;
end;
$$;
revoke all on function public.deposit_bar_profit_to_reserve(uuid, uuid, date, numeric, text, date) from public, anon;
grant execute on function public.deposit_bar_profit_to_reserve(uuid, uuid, date, numeric, text, date) to authenticated, service_role;
