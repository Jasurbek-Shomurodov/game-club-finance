-- Bar shortages charged to staff lower bar cost (charge credit)
-- (docs/plans/shortage-charge-bar-cost-credit.md, slice 2; the owner's rule
-- of 17 Dec 2026, replacing "bar cost and bar profit are unchanged by a
-- charge" of 215).
--
-- DESTRUCTIVE PARTS (approved by the owner on 17 Dec 2026, "yes do it", after
-- being told past months with charges change):
--   * REPLACES validate_daily_stock_count_integrity() (141), the trigger
--     function every stock save runs: it now stores bar_cost net of the charge
--     credit and bar_profit to match.
--   * REPLACES the financial read RPCs get_dashboard_snapshot (180) and
--     get_finance_report_snapshot (156), only to add charge_credit to their
--     stock rows; same signatures, return types and grants.
--   * REPLACES reject_archived_product_write() (055), the archive guard on
--     stock rows and purchases: it now lets through an UPDATE that changes
--     nothing but the charge credit and the amounts it sets (charge_credit,
--     bar_cost, bar_profit, updated_at), so a charge on an archived product's
--     shortage can be made, deleted and backfilled. Every other write to an
--     archived product is refused as before.
--   * BACKFILL (section 6) re-saves every saved stock count that a shortage
--     charge line points at: bar_cost and bar_profit of those past rows change
--     by their credit, and updated_at moves.
--
-- What a charge brings back of a write-off:
--
--   charged money(row) = sum over the live lines on the row of
--                        charge.amount x line.amount / sum(line.amount of that charge)
--   charge_credit(row) = round(least(charged money(row), writeoff_cost), 2), 0 or more
--   bar_cost(row)      = (sold + giveaway) x cost_price + writeoff_cost - charge_credit
--   bar_profit(row)    = bar_income - bar_cost
--
-- A charge is live while its salary entry is not deleted (215), so deleting
-- the entry in Salaries puts the cost back. No save function is replaced:
-- save_closing_stock_counts (223), record_stock_write_off (188) and
-- delete_stock_purchase (224) keep sending the cost before the credit, and
-- the trigger takes it off. Rows an update leaves alone (223's sold-entry
-- branch moves only stock quantities) keep the net bar_cost they already had,
-- which the trigger accepts too. 223's closing-mode recalculation of later
-- days rewrites a credited row with the same values (only updated_at moves).
--
-- 1. daily_stock_counts.charge_credit numeric not null default 0, checked
--    0 <= charge_credit <= writeoff_cost.
-- 2. stock_shortage_charged_money(club, date, product): the live charged money
--    of one stock row (security definer; no API role may call it).
-- 3. validate_daily_stock_count_integrity() as above.
-- 4. Sync: a deferred constraint trigger on stock_shortage_charge_lines
--    re-saves the line's stock row when the charge commits, and an after-update
--    trigger on salary_entries re-saves a charge's rows when its entry is
--    deleted. Both run inside the writing transaction; a failure aborts it.
-- 5. get_dashboard_snapshot / get_finance_report_snapshot return charge_credit.
-- 6. Backfill.
-- 0. The archive guard (055) lets a credit-only re-save through.
--
-- Re-runnable.

-- 1. The column ----------------------------------------------------------------

alter table public.daily_stock_counts
  add column if not exists charge_credit numeric not null default 0;

alter table public.daily_stock_counts
  drop constraint if exists daily_stock_counts_charge_credit_range,
  add constraint daily_stock_counts_charge_credit_range check (charge_credit >= 0 and charge_credit <= writeoff_cost);

comment on column public.daily_stock_counts.charge_credit is
  'What live shortage charges to staff brought back of writeoff_cost (228), capped at it; bar_cost is already net of it.';

-- 0. The archive guard (REPLACES 055's definition) ---------------------------
-- Archived products take no new stock operations, but a re-save that changes
-- only what a charge brought back (section 4, the backfill) is not one: the
-- stock facts stay as they were. Compared on the whole row, so any other
-- change of an archived product's row or purchase is still refused.

create or replace function public.reject_archived_product_write()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_archived boolean;
begin
  if TG_OP = 'UPDATE' and TG_TABLE_NAME = 'daily_stock_counts'
    and (to_jsonb(NEW) - array['charge_credit', 'bar_cost', 'bar_profit', 'updated_at'])
      = (to_jsonb(OLD) - array['charge_credit', 'bar_cost', 'bar_profit', 'updated_at']) then
    return NEW;
  end if;
  select is_deleted into v_archived from public.products
  where id = NEW.product_id
    -- The existing club-match trigger fills an omitted club_id later in the
    -- BEFORE-trigger sequence. Check that path too; it must not bypass archive.
    and (NEW.club_id is null or club_id = NEW.club_id)
  for update;
  if v_archived then
    raise exception 'Archived products cannot receive new stock operations.' using errcode = '23514';
  end if;
  return NEW;
end;
$$;
revoke all on function public.reject_archived_product_write() from public, anon, authenticated;

-- 2. The charged money of one stock row ---------------------------------------

-- Volatile on purpose: called from the stock trigger right after a charge or
-- its deletion in the same transaction, it must see those rows.
create or replace function public.stock_shortage_charged_money(p_club_id uuid, p_date date, p_product_id uuid)
returns numeric language sql volatile security definer set search_path = public as $$
  select coalesce(sum(charges.amount * lines.amount / totals.value), 0)
  from public.stock_shortage_charge_lines lines
  join public.stock_shortage_charges charges on charges.club_id = lines.club_id and charges.id = lines.charge_id
  join public.salary_entries entries on entries.club_id = charges.club_id and entries.id = charges.salary_entry_id
  join (
    select all_lines.charge_id, sum(all_lines.amount) as value
    from public.stock_shortage_charge_lines all_lines
    where all_lines.club_id = p_club_id
    group by all_lines.charge_id
  ) totals on totals.charge_id = lines.charge_id
  where lines.club_id = p_club_id and lines.stock_date = p_date and lines.product_id = p_product_id
    and entries.deleted_at is null
    and totals.value > 0
$$;
revoke all on function public.stock_shortage_charged_money(uuid, date, uuid) from public, anon, authenticated;

-- 3. The stock row's amounts (REPLACES 141's definition) ----------------------

create or replace function public.validate_daily_stock_count_integrity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tracks_inventory boolean;
  v_expected_sold numeric;
  v_base_cost numeric;
  v_credit numeric;
begin
  select products.tracks_inventory
  into v_tracks_inventory
  from public.products products
  where products.id = NEW.product_id
    and products.club_id = NEW.club_id;

  if not found then
    raise exception 'Product does not exist in this club.'
      using errcode = '23503';
  end if;

  if v_tracks_inventory then
    v_expected_sold := NEW.previous_stock
      + NEW.added_today
      + NEW.adjustment_quantity
      - NEW.giveaway_quantity
      - NEW.closing_stock;

    if v_expected_sold < 0 then
      raise exception 'Closing stock exceeds available stock. Record an explicit inventory adjustment with a reason.'
        using errcode = '23514';
    end if;

    if NEW.sold_quantity <> v_expected_sold then
      raise exception 'Sold quantity does not match opening stock, purchases, adjustment, giveaways, and closing stock.'
        using errcode = '23514';
    end if;
  elsif NEW.previous_stock <> 0
    or NEW.added_today <> 0
    or NEW.adjustment_quantity <> 0
    or NEW.closing_stock <> 0 then
    raise exception 'Made-to-order products cannot carry inventory quantities or adjustments.'
      using errcode = '23514';
  end if;

  if NEW.writeoff_cost <> public.stock_write_off_quantity(NEW.adjustment_quantity, NEW.adjustment_reason) * NEW.cost_price then
    raise exception 'Write-off cost does not match the write-off quantity and cost price.'
      using errcode = '23514';
  end if;

  -- 228: what live charges to staff brought back of the write-off, capped at
  -- it; a row with nothing written off has nothing to bring back.
  if NEW.writeoff_cost = 0 then
    v_credit := 0;
  else
    v_credit := greatest(0, least(
      round(least(public.stock_shortage_charged_money(NEW.club_id, NEW.date, NEW.product_id), NEW.writeoff_cost), 2),
      NEW.writeoff_cost
    ));
  end if;
  v_base_cost := (NEW.sold_quantity + NEW.giveaway_quantity) * NEW.cost_price + NEW.writeoff_cost;

  -- Writers send the cost before the credit; a row an update leaves alone
  -- keeps the net cost it had (its old credit), or already has the new one.
  if NEW.bar_income <> NEW.sold_quantity * NEW.sale_price
    or not (
      NEW.bar_cost = v_base_cost
      or NEW.bar_cost = v_base_cost - v_credit
      or (TG_OP = 'UPDATE' and NEW.bar_cost = v_base_cost - OLD.charge_credit)
    )
    or NEW.bar_profit <> (NEW.sold_quantity * NEW.sale_price) - NEW.bar_cost then
    raise exception 'Saved bar amounts do not match sold quantity, giveaways, write-offs and prices.'
      using errcode = '23514';
  end if;

  NEW.charge_credit := v_credit;
  NEW.bar_cost := v_base_cost - v_credit;
  NEW.bar_profit := NEW.bar_income - NEW.bar_cost;
  return NEW;
end;
$$;

revoke all on function public.validate_daily_stock_count_integrity()
  from public, anon, authenticated;

-- 4. Keeping the credit in step -----------------------------------------------

-- Re-saving a stock row as it is: the integrity trigger above works out its
-- credit again.
create or replace function public.resave_stock_row_charge_credit(p_club_id uuid, p_date date, p_product_id uuid)
returns void language sql volatile security definer set search_path = public as $$
  update public.daily_stock_counts counts
  set updated_at = now()
  where counts.club_id = p_club_id and counts.date = p_date and counts.product_id = p_product_id
$$;
revoke all on function public.resave_stock_row_charge_credit(uuid, date, uuid) from public, anon, authenticated;

-- A new charge line: its stock row, once the charge's transaction commits
-- (all its lines and its salary entry are then written).
create or replace function public.sync_charge_credit_from_line()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.resave_stock_row_charge_credit(NEW.club_id, NEW.stock_date, NEW.product_id);
  return null;
end;
$$;
revoke all on function public.sync_charge_credit_from_line() from public, anon, authenticated;

drop trigger if exists stock_shortage_charge_lines_credit on public.stock_shortage_charge_lines;
create constraint trigger stock_shortage_charge_lines_credit
  after insert on public.stock_shortage_charge_lines
  deferrable initially deferred
  for each row execute function public.sync_charge_credit_from_line();

-- A charge reversed by deleting its salary entry: every stock row it covers.
create or replace function public.sync_charge_credit_from_deleted_entry()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_row record;
begin
  -- The lock every stock save of the club takes first (save_closing_stock_counts,
  -- record_stock_write_off 188, charge_stock_shortage 215), so these re-saves
  -- queue behind a sheet save instead of locking its rows in another order.
  perform pg_advisory_xact_lock(hashtextextended(NEW.club_id::text, 0));
  for v_row in
    select distinct lines.stock_date, lines.product_id
    from public.stock_shortage_charges charges
    join public.stock_shortage_charge_lines lines on lines.club_id = charges.club_id and lines.charge_id = charges.id
    where charges.club_id = NEW.club_id and charges.salary_entry_id = NEW.id
    order by lines.stock_date, lines.product_id
  loop
    perform public.resave_stock_row_charge_credit(NEW.club_id, v_row.stock_date, v_row.product_id);
  end loop;
  return null;
end;
$$;
revoke all on function public.sync_charge_credit_from_deleted_entry() from public, anon, authenticated;

drop trigger if exists salary_entries_shortage_charge_credit on public.salary_entries;
create trigger salary_entries_shortage_charge_credit after update on public.salary_entries
  for each row when (old.kind = 'shortage_charge' and old.deleted_at is null and new.deleted_at is not null)
  execute function public.sync_charge_credit_from_deleted_entry();

-- 5. The snapshot reads return the credit (REPLACE 180 and 156; bodies unchanged otherwise) --

create or replace function public.get_dashboard_snapshot(p_club_id uuid, p_range_from date, p_range_to date, p_previous_from date, p_previous_to date, p_inventory_from date, p_inventory_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_finance_from date := least(p_range_from, p_previous_from);
  v_finance_to date := greatest(p_range_to, p_previous_to);
begin
  if auth.uid() is null or not public.user_has_club_access(p_club_id) then
    raise exception 'Not authorized for this club.';
  end if;

  return jsonb_build_object(
    'cashRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.created_at)
      from (
        select date, cash_income, terminal_income, card_income, playstation_income, created_at
        from public.daily_cash_entries
        where club_id = p_club_id and date between v_finance_from and v_finance_to
      ) rows
    ), '[]'::jsonb),
    'stockRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date)
      from (
        select
          date,
          sum(bar_income) as bar_income,
          sum(bar_profit) as bar_profit,
          sum(bar_cost) as bar_cost,
          sum(charge_credit) as charge_credit,
          sum(sold_quantity) as sold_quantity,
          max(updated_at) as updated_at
        from public.daily_stock_counts
        where club_id = p_club_id and date between v_finance_from and v_finance_to
        group by date
      ) rows
    ), '[]'::jsonb),
    'inventoryRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.product_id)
      from (
        select distinct on (candidates.interval_key, candidates.product_id)
          candidates.product_id,
          candidates.date,
          candidates.closing_stock,
          candidates.cost_price,
          candidates.products
        from (
          select
            'current'::text as interval_key,
            counts.product_id,
            counts.date,
            counts.closing_stock,
            counts.cost_price,
            counts.updated_at,
            jsonb_build_object('tracks_inventory', products.tracks_inventory, 'deleted_at', products.deleted_at) as products
          from public.daily_stock_counts counts
          left join public.products products on products.id = counts.product_id
          where counts.club_id = p_club_id
            and counts.date between p_range_from and p_range_to

          union all

          select
            'comparison'::text as interval_key,
            counts.product_id,
            counts.date,
            counts.closing_stock,
            counts.cost_price,
            counts.updated_at,
            jsonb_build_object('tracks_inventory', products.tracks_inventory, 'deleted_at', products.deleted_at) as products
          from public.daily_stock_counts counts
          left join public.products products on products.id = counts.product_id
          where counts.club_id = p_club_id
            and counts.date between p_inventory_from and p_inventory_to
        ) candidates
        order by candidates.interval_key, candidates.product_id, candidates.date desc, candidates.updated_at desc
      ) rows
    ), '[]'::jsonb),
    'purchaseRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, date, quantity, cost_price, comment, created_at
        from public.stock_purchases
        where club_id = p_club_id and date between v_finance_from and v_finance_to
      ) rows
    ), '[]'::jsonb),
    'expenseRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, date, amount, category, payment_method, payment_source, comment, created_at, paid_from_reserve
        from public.expenses
        where club_id = p_club_id and date between v_finance_from and v_finance_to
      ) rows
    ), '[]'::jsonb),
    'debtRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, person_name, date, amount, remaining_amount, status
        from public.new_debts
        where club_id = p_club_id
          and (status <> 'paid' or date between v_finance_from and v_finance_to)
      ) rows
    ), '[]'::jsonb),
    'debtPaymentRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, date, amount, payment_method
        from public.debt_payments
        where club_id = p_club_id and date between v_finance_from and v_finance_to
      ) rows
    ), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.sort_order nulls last, rows.name, rows.id)
      from (
        select id, name, current_stock, cost_price, tracks_inventory, low_stock_threshold, sort_order
        from public.products
        where club_id = p_club_id and is_active = true
      ) rows
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.get_finance_report_snapshot(p_club_id uuid, p_range_from date, p_range_to date, p_sections text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_sections text[] := coalesce(p_sections, '{}'::text[]);
begin
  if p_range_from > p_range_to then
    raise exception 'Invalid report date range.';
  end if;

  if exists (
    select 1
    from unnest(v_sections) requested(section_name)
    where not requested.section_name = any(array[
      'cash', 'stock_totals', 'stock_counts', 'purchases', 'expenses',
      'debts', 'debt_payments'
    ]::text[])
  ) then
    raise exception 'Invalid finance report section.';
  end if;

  if auth.uid() is null
    or not public.current_user_can_access_club_feature_any(
      p_club_id,
      array['dashboard', 'reports']::text[]
    ) then
    raise exception 'Not authorized for this club report.';
  end if;

  return jsonb_build_object(
    'cashRows', case when 'cash' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.created_at)
      from (
        select entries.id, entries.club_id, entries.date,
          entries.cash_income, entries.terminal_income, entries.card_income,
          entries.playstation_income, entries.comment, entries.created_by,
          entries.created_at, entries.updated_at
        from public.daily_cash_entries entries
        where entries.club_id = p_club_id
          and entries.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'stockTotalRows', case when 'stock_totals' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date)
      from (
        select counts.date,
          sum(counts.bar_income) as bar_income,
          sum(counts.bar_cost) as bar_cost,
          sum(counts.charge_credit) as charge_credit
        from public.daily_stock_counts counts
        where counts.club_id = p_club_id
          and counts.date between p_range_from and p_range_to
        group by counts.date
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'stockCountRows', case when 'stock_counts' = any(v_sections) then coalesce((
      select jsonb_agg(
        to_jsonb(rows)
        order by rows.sort_order nulls last, rows.product_name, rows.product_id
      )
      from (
        select counts.id, counts.club_id, counts.date, counts.product_id,
          counts.previous_stock, counts.added_today, counts.closing_stock,
          counts.sold_quantity, counts.sale_price, counts.cost_price,
          counts.bar_income, counts.bar_cost, counts.bar_profit, counts.charge_credit,
          counts.created_by, counts.created_at, counts.updated_at,
          products.name as product_name,
          products.sort_order
        from public.daily_stock_counts counts
        left join public.products products on products.id = counts.product_id
        where counts.club_id = p_club_id
          and counts.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'purchaseRows', case when 'purchases' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select purchases.id, purchases.club_id, purchases.date,
          purchases.product_id, purchases.quantity, purchases.cost_price,
          purchases.sale_price, purchases.payment_method, purchases.comment,
          purchases.created_by, purchases.created_at,
          products.name as product_name
        from public.stock_purchases purchases
        left join public.products products on products.id = purchases.product_id
        where purchases.club_id = p_club_id
          and purchases.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'expenseRows', case when 'expenses' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select expenses.id, expenses.club_id, expenses.date, expenses.amount,
          expenses.payment_method, expenses.payment_source, expenses.category,
          expenses.comment, expenses.telegram_chat_id,
          expenses.telegram_message_id, expenses.created_by,
          expenses.created_at, expenses.updated_at, expenses.paid_from_reserve
        from public.expenses expenses
        where expenses.club_id = p_club_id
          and expenses.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'debtRows', case when 'debts' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select debts.id, debts.date, debts.amount
        from public.new_debts debts
        where debts.club_id = p_club_id
          and debts.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,
    'debtPaymentRows', case when 'debt_payments' = any(v_sections) then coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select payments.id, payments.date, payments.amount,
          payments.payment_method
        from public.debt_payments payments
        where payments.club_id = p_club_id
          and payments.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$function$;

-- 6. Backfill: every stock row a charge line points at --------------------------
-- (DESTRUCTIVE: rewrites bar_cost, bar_profit and updated_at of those rows.)

update public.daily_stock_counts counts
set updated_at = now()
where exists (
  select 1 from public.stock_shortage_charge_lines lines
  where lines.club_id = counts.club_id
    and lines.stock_date = counts.date
    and lines.product_id = counts.product_id
);
