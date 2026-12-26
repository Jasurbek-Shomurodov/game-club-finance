-- The QR amount of a day (243) in every database figure that adds up or lists
-- the payment methods of the daily cash entries
-- (docs/plans/daily-cash-qr-field.md, step 1).
--
-- "How much of it is left": QR money is part of what Terminal holds, for clubs
-- of both kinds. That is our default, because the owner did not answer the bank
-- account question; it is not their final decision. It is one
-- function here, qr_money_method(), and one constant in the app, QR_MONEY_METHOD
-- in src/lib/calculations/qrMoney.ts; qrMoney.test.ts holds the two together, and
-- qrIncomeTotals.test.ts proves the function alone moves it.
--
-- REPLACED, each from its latest definition with the same signature, security,
-- search_path and grants. While no entry has a QR amount every one of them
-- answers as before (the three lists with two more keys, null):
--   lists the entries, now also qr_income and qr_kind:
--     get_dashboard_snapshot, get_finance_report_snapshot, get_money_report_snapshot;
--   Game Club income as a whole, now with QR:
--     owner_source_earned_for_month, get_salary_profit_snapshot, get_owner_profit_snapshot;
--   what one method holds, QR in qr_money_method()'s:
--     get_owner_profit_snapshot, collection_day_method_money, expense_method_balance,
--     method_daily_balances, owner_payment_method_earned_for_month;
--   the check that a deleted or lowered entry leaves nothing overspent:
--     daily_cash_never_negative;
--   the Settings health check, which fingerprints get_owner_profit_snapshot:
--     get_migration_health.
--
-- Not destructive: functions only, no row is read or changed by applying it. It
-- can run again. CREATE OR REPLACE keeps the grants each function has.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- The payment method whose money left includes QR: 'cash', 'terminal', 'card' or
-- 'playstation'. It names no club and no amount, so everybody may call it.
create or replace function public.qr_money_method()
returns text language sql immutable set search_path = public, pg_temp as $$ select 'terminal'::text $$;
revoke all on function public.qr_money_method() from public, anon;
grant execute on function public.qr_money_method() to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_dashboard_snapshot(p_club_id uuid, p_range_from date, p_range_to date, p_previous_from date, p_previous_to date, p_inventory_from date, p_inventory_to date)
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
        select date, cash_income, terminal_income, card_income, playstation_income, qr_income, qr_kind, created_at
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

CREATE OR REPLACE FUNCTION public.get_finance_report_snapshot(p_club_id uuid, p_range_from date, p_range_to date, p_sections text[])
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
          entries.playstation_income, entries.qr_income, entries.qr_kind, entries.comment, entries.created_by,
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

CREATE OR REPLACE FUNCTION public.get_money_report_snapshot(p_club_id uuid, p_range_from date, p_range_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
begin
  if p_range_from > p_range_to then
    raise exception 'Invalid report date range.';
  end if;

  if auth.uid() is null
    or not public.current_user_can_access_club_feature(p_club_id, 'reports') then
    raise exception 'Not authorized for this club report.';
  end if;

  return jsonb_build_object(
    'cash', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.created_at)
      from (
        select entries.id, entries.date, entries.cash_income,
          entries.terminal_income, entries.card_income,
          entries.playstation_income, entries.qr_income, entries.qr_kind, entries.comment, entries.created_by,
          entries.created_at, profiles.full_name as creator_name
        from public.daily_cash_entries entries
        left join public.profiles profiles on profiles.id = entries.created_by
        where entries.club_id = p_club_id
          and entries.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select expenses.id, expenses.date, expenses.amount, expenses.category,
          expenses.payment_method, expenses.payment_source, expenses.comment,
          expenses.created_by, expenses.created_at, expenses.paid_from_reserve,
          profiles.full_name as creator_name
        from public.expenses expenses
        left join public.profiles profiles on profiles.id = expenses.created_by
        where expenses.club_id = p_club_id
          and expenses.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb),
    'debtPayments', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select payments.id, payments.date, payments.amount,
          payments.payment_method, payments.comment, payments.created_at
        from public.debt_payments payments
        where payments.club_id = p_club_id
          and payments.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb),
    -- One row per day: the client only sums bar income by date.
    'barSales', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date)
      from (
        select counts.date, sum(coalesce(counts.bar_income, 0)) as bar_income
        from public.daily_stock_counts counts
        where counts.club_id = p_club_id
          and counts.date between p_range_from and p_range_to
        group by counts.date
      ) rows
    ), '[]'::jsonb),
    'stockPurchases', coalesce((
      select jsonb_agg(to_jsonb(rows))
      from (
        select purchases.date, purchases.quantity, purchases.cost_price
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id
          and purchases.date between p_range_from and p_range_to
      ) rows
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.owner_source_earned_for_month(p_club_id uuid, p_source text, p_period_month date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  month_start date := date_trunc('month', p_period_month)::date;
  next_month date := (date_trunc('month', p_period_month) + interval '1 month')::date;
  earned numeric := 0;
  source_costs numeric := 0;
  carried numeric := 0;
begin
  if p_period_month <> month_start then
    raise exception 'Owner withdrawal period must be the first day of a calendar month'
      using errcode = '23514';
  end if;

  if p_source = 'game_club' then
    select coalesce(sum(
      coalesce(cash_income, 0)
      + coalesce(terminal_income, 0)
      + coalesce(card_income, 0)
      + coalesce(playstation_income, 0)
      + coalesce(qr_income, 0)
    ), 0)
    into earned
    from public.daily_cash_entries
    where club_id = p_club_id
      and date >= month_start
      and date < next_month;

    select earned + coalesce(sum(amount), 0)
    into earned
    from public.debt_payments
    where club_id = p_club_id
      and date >= month_start
      and date < next_month;

    select coalesce(sum(amount), 0)
    into source_costs
    from public.expenses
    where club_id = p_club_id
      and payment_source = 'game_club'
      and date >= month_start
      and date < next_month;
  elsif p_source = 'bar' then
    select coalesce(sum(bar_income), 0)
    into earned
    from public.daily_stock_counts
    where club_id = p_club_id
      and date >= month_start
      and date < next_month;

    select coalesce(sum(quantity * cost_price), 0)
    into source_costs
    from public.stock_purchases
    where club_id = p_club_id
      and date >= greatest(month_start, date '2026-07-02')
      and date < next_month;

    select source_costs + coalesce(sum(amount), 0)
    into source_costs
    from public.expenses
    where club_id = p_club_id
      and payment_source = 'bar'
      and date >= month_start
      and date < next_month;
  else
    raise exception 'Unknown owner withdrawal source: %', p_source
      using errcode = '23514';
  end if;

  select coalesce(sum(case when to_month = month_start then amount else -amount end), 0)
  into carried
  from public.owner_profit_carryovers
  where club_id = p_club_id
    and source = p_source
    and (to_month = month_start or from_month = month_start);

  return earned - source_costs + carried
    + public.owner_reserve_month_effect(p_club_id, p_source, null, month_start);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_salary_profit_snapshot(p_club_id uuid, p_through_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club payroll.' using errcode = '42501';
  end if;
  if p_through_date is null or p_through_date > public.club_business_date(p_club_id) then
    raise exception 'Invalid payroll date.';
  end if;
  return jsonb_build_object('monthlyBalances', coalesce((
    select jsonb_agg(jsonb_build_object(
      'period_month', row->'period_month',
      'game_club_earned', row->'game_club_earned',
      'bar_earned', row->'bar_earned',
      'game_club_withdrawn', row->'game_club_withdrawn',
      'bar_withdrawn', row->'bar_withdrawn',
      'game_club_investments', coalesce(investments.game_club, 0),
      'bar_investments', coalesce(investments.bar, 0),
      -- 156: what the reserve paid that month, investments and payroll aside (already added back).
      'game_club_reserve_paid', coalesce(investments.game_club_reserve, 0),
      'bar_reserve_paid', coalesce(investments.bar_reserve, 0)
    ))
    from jsonb_array_elements(public.get_owner_profit_snapshot(p_club_id, p_through_date)->'monthlyBalances') row
    left join (
      select date_trunc('month', expenses.date)::date as period_month,
        sum(expenses.amount) filter (where expenses.category = 'investments' and expenses.payment_source = 'game_club') as game_club,
        sum(expenses.amount) filter (where expenses.category = 'investments' and expenses.payment_source = 'bar') as bar,
        sum(expenses.amount) filter (where expenses.category <> 'investments' and expenses.salary_entry_id is null
          and (expenses.paid_from_reserve or expenses.payment_method = 'usd')
          and coalesce(expenses.payment_source, 'game_club') = 'game_club') as game_club_reserve,
        sum(expenses.amount) filter (where expenses.category <> 'investments' and expenses.salary_entry_id is null
          and expenses.paid_from_reserve and expenses.payment_source = 'bar') as bar_reserve
      from public.expenses expenses
      where expenses.club_id = p_club_id and expenses.date <= p_through_date
        and (expenses.category = 'investments' or expenses.paid_from_reserve or expenses.payment_method = 'usd')
      group by 1
    ) investments on investments.period_month = (row->>'period_month')::date
  ), '[]'::jsonb),
  'dailyGameClubIncome', coalesce((
    select jsonb_agg(jsonb_build_object(
      'date', coalesce(income.date, discounts.date),
      'amount', coalesce(income.amount, 0) - coalesce(discounts.amount, 0)
    ) order by coalesce(income.date, discounts.date))
    from (
      select entries.date,
        entries.cash_income + entries.terminal_income + entries.card_income + entries.playstation_income
          + coalesce(entries.qr_income, 0) as amount
      from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date <= p_through_date
    ) income
    full join (
      select expenses.date, sum(expenses.amount) as amount
      from public.expenses expenses
      where expenses.club_id = p_club_id and expenses.date <= p_through_date
        and expenses.category in ('discount', 'correction') and expenses.payment_source = 'game_club'
      group by expenses.date
    ) discounts on discounts.date = income.date
  ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_owner_profit_snapshot(p_club_id uuid, p_through_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not public.user_has_club_access(p_club_id) then
    raise exception 'Not authorized for this club.';
  end if;

  return jsonb_build_object(
    'monthlyBalances', coalesce((
      with monthly_values as (
        select date_trunc('month', entries.date)::date as period_month,
          sum(coalesce(entries.cash_income, 0) + coalesce(entries.terminal_income, 0)
            + coalesce(entries.card_income, 0) + coalesce(entries.playstation_income, 0)
            + coalesce(entries.qr_income, 0)) as game_club_earned,
          0::numeric as bar_earned, 0::numeric as game_club_withdrawn, 0::numeric as bar_withdrawn
        from public.daily_cash_entries entries
        where entries.club_id = p_club_id and entries.date <= p_through_date
        group by 1
        union all
        select date_trunc('month', payments.date)::date, sum(payments.amount), 0::numeric, 0::numeric, 0::numeric
        from public.debt_payments payments
        where payments.club_id = p_club_id and payments.date <= p_through_date
        group by 1
        union all
        select date_trunc('month', counts.date)::date, 0::numeric, sum(counts.bar_income), 0::numeric, 0::numeric
        from public.daily_stock_counts counts
        where counts.club_id = p_club_id and counts.date <= p_through_date
        group by 1
        union all
        select date_trunc('month', purchases.date)::date, 0::numeric,
          -sum(purchases.quantity * purchases.cost_price), 0::numeric, 0::numeric
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id and purchases.date between date '2026-07-02' and p_through_date
        group by 1
        union all
        select date_trunc('month', expenses.date)::date,
          -sum(expenses.amount) filter (where expenses.payment_source = 'game_club'),
          -sum(expenses.amount) filter (where expenses.payment_source = 'bar'), 0::numeric, 0::numeric
        from public.expenses expenses
        where expenses.club_id = p_club_id and expenses.date <= p_through_date
        group by 1
        union all
        select withdrawals.period_month, 0::numeric, 0::numeric,
          sum(withdrawals.amount) filter (where withdrawals.source = 'game_club'),
          sum(withdrawals.amount) filter (where withdrawals.source = 'bar')
        from public.owner_withdrawals withdrawals
        where withdrawals.club_id = p_club_id
          and withdrawals.period_month <= date_trunc('month', p_through_date)::date
        group by 1
      ), balances as (
        select period_month, coalesce(sum(game_club_earned), 0) as game_club_earned,
          coalesce(sum(bar_earned), 0) as bar_earned,
          coalesce(sum(game_club_withdrawn), 0) as game_club_withdrawn,
          coalesce(sum(bar_withdrawn), 0) as bar_withdrawn
        from monthly_values group by period_month
      )
      select jsonb_agg(to_jsonb(balances) order by period_month) from balances
    ), '[]'::jsonb),
    'withdrawalRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.period_month desc, rows.created_at desc)
      from (
        select id, club_id, period_month, source, amount, comment, created_by, created_at, updated_at
        from public.owner_withdrawals
        where club_id = p_club_id and period_month <= date_trunc('month', p_through_date)::date
      ) rows
    ), '[]'::jsonb),
    'paymentMethodBalancesByMonth', coalesce((
      with amounts as (
        select date_trunc('month', entries.date)::date as period_month,
          coalesce(entries.cash_income, 0) + case when 'cash' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end as cash,
          coalesce(entries.terminal_income, 0) + case when 'terminal' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end as terminal,
          coalesce(entries.card_income, 0) + case when 'card' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end as card,
          coalesce(entries.playstation_income, 0) + case when 'playstation' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end as playstation
        from public.daily_cash_entries entries
        where entries.club_id = p_club_id and entries.date <= p_through_date
        union all
        select date_trunc('month', payments.date)::date,
          case when payments.payment_method = 'cash' then payments.amount else 0 end,
          case when payments.payment_method = 'terminal' then payments.amount else 0 end,
          case when coalesce(payments.payment_method, 'card') not in ('cash', 'terminal') then payments.amount else 0 end,
          0
        from public.debt_payments payments
        where payments.club_id = p_club_id and payments.date <= p_through_date
        union all
        select date_trunc('month', expenses.date)::date,
          case when expenses.payment_method = 'cash' then -expenses.amount else 0 end,
          case when expenses.payment_method = 'terminal' then -expenses.amount else 0 end,
          case when coalesce(expenses.payment_method, 'card') not in ('cash', 'terminal') then -expenses.amount else 0 end,
          0
        from public.expenses expenses
        where expenses.club_id = p_club_id and expenses.date <= p_through_date
          and coalesce(expenses.payment_source, 'game_club') = 'game_club'
      ), monthly as (
        select to_char(period_month, 'YYYY-MM') as month,
          jsonb_build_object('cash', sum(cash), 'terminal', sum(terminal),
            'card', sum(card), 'playstation', sum(playstation)) as balances
        from amounts group by period_month
      )
      select jsonb_object_agg(month, balances) from monthly
    ), '{}'::jsonb),
    'paymentMethodBalances', jsonb_build_object(
      'cash',
        coalesce((select sum(entries.cash_income + case when 'cash' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end) from public.daily_cash_entries entries
          where entries.club_id = p_club_id and entries.date <= p_through_date), 0)
        + coalesce((select sum(payments.amount) from public.debt_payments payments
          where payments.club_id = p_club_id and payments.date <= p_through_date and payments.payment_method = 'cash'), 0)
        - coalesce((select sum(expenses.amount) from public.expenses expenses
          where expenses.club_id = p_club_id and expenses.date <= p_through_date
            and expenses.payment_source = 'game_club' and expenses.payment_method = 'cash'), 0),
      'terminal',
        coalesce((select sum(entries.terminal_income + case when 'terminal' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end) from public.daily_cash_entries entries
          where entries.club_id = p_club_id and entries.date <= p_through_date), 0)
        + coalesce((select sum(payments.amount) from public.debt_payments payments
          where payments.club_id = p_club_id and payments.date <= p_through_date and payments.payment_method = 'terminal'), 0)
        - coalesce((select sum(expenses.amount) from public.expenses expenses
          where expenses.club_id = p_club_id and expenses.date <= p_through_date
            and expenses.payment_source = 'game_club' and expenses.payment_method = 'terminal'), 0),
      'card',
        coalesce((select sum(entries.card_income + case when 'card' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end) from public.daily_cash_entries entries
          where entries.club_id = p_club_id and entries.date <= p_through_date), 0)
        + coalesce((select sum(payments.amount) from public.debt_payments payments
          where payments.club_id = p_club_id and payments.date <= p_through_date
            and coalesce(payments.payment_method, 'card') not in ('cash', 'terminal')), 0)
        - coalesce((select sum(expenses.amount) from public.expenses expenses
          where expenses.club_id = p_club_id and expenses.date <= p_through_date
            and expenses.payment_source = 'game_club'
            and coalesce(expenses.payment_method, 'card') not in ('cash', 'terminal')), 0),
      'playstation', coalesce((select sum(entries.playstation_income + case when 'playstation' = public.qr_money_method() then coalesce(entries.qr_income, 0) else 0 end) from public.daily_cash_entries entries
        where entries.club_id = p_club_id and entries.date <= p_through_date), 0)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.collection_day_method_money(p_club_id uuid, p_method text, p_date date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare money numeric := 0;
begin
  select coalesce(sum(case p_method
      when 'cash' then coalesce(cash_income, 0)
      when 'terminal' then coalesce(terminal_income, 0)
      when 'card' then coalesce(card_income, 0)
      else coalesce(playstation_income, 0)
    end + case when p_method = public.qr_money_method() then coalesce(qr_income, 0) else 0 end), 0)
  into money
  from public.daily_cash_entries
  where club_id = p_club_id and date = p_date;

  select money - coalesce(sum(amount), 0)
  into money
  from public.expenses
  where club_id = p_club_id
    and date = p_date
    and coalesce(payment_source, 'game_club') = 'game_club'
    and payment_method is distinct from 'usd'
    and not paid_from_reserve
    and case when payment_method in ('cash', 'terminal', 'playstation') then payment_method else 'card' end = p_method;

  if p_method <> 'playstation' then
    select money + coalesce(sum(amount), 0)
    into money
    from public.debt_payments
    where club_id = p_club_id
      and date = p_date
      and case when payment_method in ('cash', 'terminal') then payment_method else 'card' end = p_method;

    select money
      + coalesce(sum(case when to_method = p_method then to_amount else 0 end), 0)
      - coalesce(sum(case when from_method = p_method then from_amount else 0 end), 0)
    into money
    from public.money_exchanges
    where club_id = p_club_id
      and date = p_date
      and (from_method = p_method or to_method = p_method);
  end if;

  return money;
end;
$function$;

CREATE OR REPLACE FUNCTION public.expense_method_balance(p_club_id uuid, p_method text, p_date date, p_exclude_expense uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  month_start date := date_trunc('month', p_date)::date;
  next_month date := (date_trunc('month', p_date) + interval '1 month')::date;
  balance numeric := 0;
begin
  if p_method = 'usd' then
    select coalesce(sum(case when to_method = 'usd' then to_amount else -from_amount end), 0)
    into balance
    from public.money_exchanges
    where club_id = p_club_id and (to_method = 'usd' or from_method = 'usd');

    select balance - coalesce(sum(usd_amount), 0)
    into balance
    from public.expenses
    where club_id = p_club_id
      and payment_method = 'usd'
      and id is distinct from p_exclude_expense;
    return balance;
  end if;

  if p_method is null or p_method not in ('cash', 'terminal', 'card', 'playstation') then
    raise exception 'Unknown payment method: %', p_method using errcode = '22023';
  end if;

  select coalesce(sum(case p_method
      when 'cash' then coalesce(cash_income, 0)
      when 'terminal' then coalesce(terminal_income, 0)
      when 'card' then coalesce(card_income, 0)
      else coalesce(playstation_income, 0)
    end + case when p_method = public.qr_money_method() then coalesce(qr_income, 0) else 0 end), 0)
  into balance
  from public.daily_cash_entries
  where club_id = p_club_id and date >= month_start and date < next_month;

  select balance - coalesce(sum(amount), 0)
  into balance
  from public.expenses
  where club_id = p_club_id
    and date >= month_start and date < next_month
    and coalesce(payment_source, 'game_club') = 'game_club'
    and payment_method is distinct from 'usd'
    and case when payment_method in ('cash', 'terminal', 'playstation') then payment_method else 'card' end = p_method
    and id is distinct from p_exclude_expense;

  if p_method <> 'playstation' then
    select balance + coalesce(sum(amount), 0)
    into balance
    from public.debt_payments
    where club_id = p_club_id
      and date >= month_start and date < next_month
      and case when payment_method in ('cash', 'terminal') then payment_method else 'card' end = p_method;

    select balance
      + coalesce(sum(case when to_method = p_method then to_amount else 0 end), 0)
      - coalesce(sum(case when from_method = p_method then from_amount else 0 end), 0)
    into balance
    from public.money_exchanges
    where club_id = p_club_id
      and date >= month_start and date < next_month
      and (from_method = p_method or to_method = p_method);
  end if;

  return balance + public.owner_reserve_month_effect(p_club_id, 'game_club', p_method, month_start);
end;
$function$;

CREATE OR REPLACE FUNCTION public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text DEFAULT 'till'::text)
 RETURNS TABLE(day date, balance numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity'
        when p_method = 'bar' then date '2026-12-01'
        else date_trunc('month', p_from)::date end as lo,
      case when p_method in ('usd', 'bar') then date 'infinity'
        else (date_trunc('month', p_from) + interval '1 month')::date end as hi,
      date_trunc('month', p_from)::date as month_start,
      -- Bar withdrawals before this business date took cash out of the bar till;
      -- from it on, cash leaves through collections (see 204's header).
      date '2026-12-04' as bar_withdrawals_from_till_before
  ), till(day, amount) as (
    select e.date, case p_method
        when 'cash' then coalesce(e.cash_income, 0)
        when 'terminal' then coalesce(e.terminal_income, 0)
        when 'card' then coalesce(e.card_income, 0)
        else coalesce(e.playstation_income, 0) end
      + case when p_method = public.qr_money_method() then coalesce(e.qr_income, 0) else 0 end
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
    -- The bar's till, from 2026-12-01 on: its sales, less what stock, bar
    -- expenses, the reserve and the owner's bar withdrawals took.
    union all
    select s.date, coalesce(s.bar_income, 0)
    from public.daily_stock_counts s, bounds b
    where p_method = 'bar'
      and s.club_id = p_club_id and s.date >= b.lo and s.date < b.hi
    union all
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.date >= b.lo and p.date < b.hi
      and not p.paid_from_collected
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
      and r.entry_date >= b.lo and r.entry_date < b.hi and not r.from_collected
    union all
    -- The owner's bar withdrawals from before collecting, on the business day they were recorded (204).
    select w.day, -w.amount
    from (
      select public.club_business_date(o.club_id, o.created_at) as day, o.amount
      from public.owner_withdrawals o
      where p_method = 'bar' and o.club_id = p_club_id and o.source = 'bar'
    ) w, bounds b
    where w.day >= b.lo and w.day < b.hi and w.day < b.bar_withdrawals_from_till_before
    union all
    -- What the club carried into the month the bar's till starts in, in the till from its first day (234).
    select b.lo, o.amount
    from public.owner_profit_carryovers o, bounds b
    where p_method = 'bar'
      and o.club_id = p_club_id and o.source = 'bar' and o.to_month = b.lo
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
    -- Stock paid with collected bar money (203).
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.paid_from_collected
      and p.date >= b.lo and p.date < b.hi
    union all
    -- A Game Club deposit counts in its month (169); a bar deposit on its day from 2026-12-01 (230).
    select r.entry_date, -r.amount
    from public.owner_reserve_entries r, bounds b
    where r.club_id = p_club_id and r.from_collected
      and case when r.source = 'bar' then 'bar' when r.source = 'game_club' then r.payment_method end = p_method
      and case when p_method = 'bar' then r.entry_date >= b.lo and r.entry_date < b.hi
        else r.period_month = b.month_start end
    union all
    -- The owner took it home from collected money (218): Game Club in its month, the bar on its day.
    select w.taken_on, -w.amount
    from public.owner_withdrawals w, bounds b
    where w.club_id = p_club_id and w.paid_from_collected
      and case when w.source = 'bar' then 'bar' when w.source = 'game_club' then w.payment_method end = p_method
      and case when p_method = 'bar' then w.taken_on >= b.lo and w.taken_on < b.hi
        else w.period_month = b.month_start end
  ), flows as (
    select * from till where p_holder = 'till'
    union all
    select * from collected where p_holder = 'collected' and p_method <> 'usd'
  )
  select day, sum(sum(amount)) over (order by day) as balance
  from flows group by day
$function$;

CREATE OR REPLACE FUNCTION public.owner_payment_method_earned_for_month(p_club_id uuid, p_payment_method text, p_period_month date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  month_start date := date_trunc('month', p_period_month)::date;
  next_month date := (date_trunc('month', p_period_month) + interval '1 month')::date;
  earned numeric := 0;
begin
  if p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card', 'playstation') then
    raise exception 'Unknown owner withdrawal payment method: %', p_payment_method
      using errcode = '23514';
  end if;

  select coalesce(sum(case p_payment_method
      when 'cash' then coalesce(cash_income, 0)
      when 'terminal' then coalesce(terminal_income, 0)
      when 'card' then coalesce(card_income, 0)
      else coalesce(playstation_income, 0)
    end + case when p_payment_method = public.qr_money_method() then coalesce(qr_income, 0) else 0 end), 0)
  into earned
  from public.daily_cash_entries
  where club_id = p_club_id
    and date >= month_start
    and date < next_month;

  select earned - coalesce(sum(amount), 0)
  into earned
  from public.expenses
  where club_id = p_club_id
    and date >= month_start
    and date < next_month
    and coalesce(payment_source, 'game_club') = 'game_club'
    and payment_method is distinct from 'usd'
    and case when payment_method in ('cash', 'terminal', 'playstation') then payment_method else 'card' end
      = p_payment_method;

  if p_payment_method <> 'playstation' then
    select earned + coalesce(sum(amount), 0)
    into earned
    from public.debt_payments
    where club_id = p_club_id
      and date >= month_start
      and date < next_month
      and case when payment_method in ('cash', 'terminal') then payment_method else 'card' end
        = p_payment_method;

    select earned
      + coalesce(sum(case when to_method = p_payment_method then to_amount else 0 end), 0)
      - coalesce(sum(case when from_method = p_payment_method then from_amount else 0 end), 0)
    into earned
    from public.money_exchanges
    where club_id = p_club_id
      and date >= month_start
      and date < next_month
      and (from_method = p_payment_method or to_method = p_payment_method);
  end if;

  select earned + coalesce(sum(case when to_month = month_start then amount else -amount end), 0)
  into earned
  from public.owner_profit_carryovers
  where club_id = p_club_id
    and source = 'game_club'
    and payment_method = p_payment_method
    and (to_month = month_start or from_month = month_start);

  return earned + public.owner_reserve_month_effect(p_club_id, 'game_club', p_payment_method, month_start);
end;
$function$;

CREATE OR REPLACE FUNCTION public.daily_cash_never_negative()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  method text;
  before_amount numeric;
  after_amount numeric;
  from_day date := case when tg_op = 'DELETE' then old.date else least(old.date, new.date) end;
begin
  foreach method in array array['cash', 'terminal', 'card', 'playstation'] loop
    before_amount := case method when 'cash' then old.cash_income when 'terminal' then old.terminal_income
      when 'card' then old.card_income else old.playstation_income end;
    if method = public.qr_money_method() then
      before_amount := coalesce(before_amount, 0) + coalesce(old.qr_income, 0);
    end if;
    after_amount := case when tg_op = 'DELETE' then 0 else case method when 'cash' then new.cash_income
      when 'terminal' then new.terminal_income when 'card' then new.card_income else new.playstation_income end end;
    if tg_op = 'UPDATE' and method = public.qr_money_method() then
      after_amount := coalesce(after_amount, 0) + coalesce(new.qr_income, 0);
    end if;
    if coalesce(after_amount, 0) < coalesce(before_amount, 0)
      or (tg_op = 'UPDATE' and new.date > old.date and coalesce(before_amount, 0) > 0) then
      perform public.assert_method_never_negative(old.club_id, method, from_day);
    end if;
  end loop;
  return null;
end;
$function$;

-- Settings' health check knows get_owner_profit_snapshot by its exact body, which
-- this file changed: only that fingerprint and its number differ from 052.
create or replace function public.get_migration_health(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  versions jsonb := '[]'::jsonb;
  history_available boolean := false;
  checks jsonb;
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'::public.user_role then
    raise exception 'Only a club owner can inspect migration health' using errcode = '42501';
  end if;

  if to_regclass('supabase_migrations.schema_migrations') is not null then
    begin
      execute 'select coalesce(jsonb_agg(version::text order by version), ''[]''::jsonb) from supabase_migrations.schema_migrations'
        into versions;
      history_available := true;
    exception when insufficient_privilege or undefined_column then
      history_available := false;
    end;
  end if;

  -- Exact bodies distinguish partially applied 051 from a matching installation.
  -- A different body requires review; it does not prove a migration is missing.
  with expected(version, name, signature, body_hash) as (
    values
      ('244', 'get_owner_profit_snapshot', 'public.get_owner_profit_snapshot(uuid,date)', '01fca1975c9d585d085900f1be961ed9'),
      ('051', 'withdraw_owner_money_for_month', 'public.withdraw_owner_money_for_month(uuid,date,text,numeric,text)', 'd8046ece3f06f379d502dbb6f31e7506'),
      ('051', 'enforce_owner_withdrawal_month_balance', 'public.enforce_owner_withdrawal_month_balance()', 'b40fa8129d33f06c4d69868b07f23f8c')
  )
  select jsonb_agg(jsonb_build_object(
    'version', expected.version,
    'name', expected.name,
    'status', case when proc.oid is null then 'missing'
      when md5(proc.prosrc) <> expected.body_hash then 'different'
      when expected.name = 'enforce_owner_withdrawal_month_balance' and not exists (
        select 1 from pg_trigger
        where tgrelid = to_regclass('public.owner_withdrawals')
          and tgfoid = proc.oid and tgenabled in ('O', 'A') and not tgisinternal
          and tgtype = 7
      ) then 'different'
      when expected.name <> 'enforce_owner_withdrawal_month_balance'
        and not has_function_privilege('authenticated', proc.oid, 'EXECUTE') then 'different'
      else 'matching' end
  ) order by expected.version, expected.name)
  into checks
  from expected left join pg_proc proc on proc.oid = to_regprocedure(expected.signature);

  return jsonb_build_object('historyAvailable', history_available, 'recordedVersions', versions, 'checks', checks);
end;
$$;
