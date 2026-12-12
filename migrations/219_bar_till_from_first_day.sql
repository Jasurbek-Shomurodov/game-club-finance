-- The bar till counts the bar's first day, 1 July 2026
-- (docs/plans/bar-till-first-day-sales.md).
--
-- Reports' "Bar cash left" (the bar till) and Owner Profit's Bar "left to
-- take" disagreed by the bar's sales of 2026-07-01: owner profit's bar money
-- (027/029/071) counts every bar sale of the month and stock purchases from
-- 2026-07-02 (STOCK_PURCHASE_DEDUCTION_START_DATE), while the bar till
-- (204, 205, 217, 218) started every flow, sales included, on 2026-07-02.
-- The 1 July sales are real cash and owner profit has been carried and
-- withdrawn against them, so the till is the figure corrected.
--
-- From now on the bar's running balance starts on 2026-07-01 (the bar's first
-- day): sales, bar expenses, bar reserve entries, owner bar withdrawals from
-- before collecting (204's cutoff) and bar collections count from that day.
-- Stock purchases still count from 2026-07-02 (opening stock of 1 July and
-- earlier was not bought from the till), as owner profit counts them. With
-- everything carried and nothing collected the till now equals owner profit's
-- bar money.
--
-- REPLACES (signatures, security definer, search_path, revokes and grants
-- kept; only the bar's lower bound changes):
--   method_daily_balances (218)   bounds.lo for p_method = 'bar' is 2026-07-01
--                                 (was 2026-07-02). The till's stock purchase
--                                 clause keeps greatest(b.lo, 2026-07-02).
--                                 Collected bar money reads the same bound; its
--                                 rows are never dated before 2026-07-02 (the
--                                 204 and 218 check constraints), so it is
--                                 unchanged.
--   get_bar_till_breakdown (217)  sales, expenses, reserve, withdrawals and
--                                 collected from 2026-07-01 (was 2026-07-02);
--                                 purchases and purchases_uncounted keep
--                                 2026-07-02.
--
-- Left alone: get_bar_day_money (205) bounds only stock purchases by
-- 2026-07-02 (its sales are the picked day's, unbounded), and
-- bar_till_cap_balances (205) adds back only stock purchases, from 2026-07-02;
-- both already match. The check constraints that date collected bar money
-- from 2026-07-02 (204: money_collections, expenses, owner_reserve_entries;
-- 218: owner_withdrawals_pool_check) and the stock-purchase trigger of 203
-- stay: collected bar money still starts on 2026-07-02.
--
-- No table, constraint, policy or trigger changes. No row is inserted, changed
-- or removed. Not destructive. Re-runnable.

-- 218, with the bar's running balance starting on 2026-07-01; stock purchases from 2026-07-02.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity'
        when p_method = 'bar' then date '2026-07-01'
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
    -- The bar's till, from 2026-07-01 on: its sales, less what stock (from
    -- 2026-07-02), bar expenses, the reserve and the owner's bar withdrawals took.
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
    -- A Game Club deposit counts in its month (169); a bar deposit on its day from 2026-07-02 (204).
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
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;

-- 217, with the bar till's flows from 2026-07-01; stock purchases from 2026-07-02.
create or replace function public.get_bar_till_breakdown(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_start constant date := date '2026-07-01';
  v_purchases_from constant date := date '2026-07-02';
  v_withdrawals_before constant date := date '2026-12-04';
  v_counted date;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;
  v_counted := public.bar_counted_through(p_club_id);
  return jsonb_build_object(
    'sales', (select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date >= v_start and s.date <= p_date),
    'purchases', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date >= v_purchases_from and p.date <= p_date
        and not p.paid_from_collected),
    'purchases_uncounted', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date >= v_purchases_from and p.date <= p_date
        and not p.paid_from_collected
        and p.date > coalesce(v_counted, date 'infinity')),
    'expenses', (select coalesce(sum(x.amount), 0) from public.expenses x
      where x.club_id = p_club_id and x.date >= v_start and x.date <= p_date and x.payment_source = 'bar'
        and not x.paid_from_reserve and x.payment_method is distinct from 'usd'
        and not x.paid_from_collected),
    'reserve', (select coalesce(sum(case r.kind when 'deposit' then r.amount else -r.amount end), 0)
      from public.owner_reserve_entries r
      where r.club_id = p_club_id and r.source = 'bar' and r.entry_date >= v_start and r.entry_date <= p_date
        and not r.from_collected),
    'withdrawals', (select coalesce(sum(w.amount), 0) from (
        select public.club_business_date(o.club_id, o.created_at) as day, o.amount
        from public.owner_withdrawals o
        where o.club_id = p_club_id and o.source = 'bar'
      ) w
      where w.day >= v_start and w.day <= p_date and w.day < v_withdrawals_before),
    'collected', (select coalesce(sum(c.amount), 0) from public.money_collections c
      where c.club_id = p_club_id and c.payment_method = 'bar' and c.date >= v_start and c.date <= p_date),
    'counted_through', v_counted);
end;
$$;
revoke all on function public.get_bar_till_breakdown(uuid, date) from public, anon;
grant execute on function public.get_bar_till_breakdown(uuid, date) to authenticated;
