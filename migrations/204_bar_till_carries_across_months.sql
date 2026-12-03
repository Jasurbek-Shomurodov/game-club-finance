-- The bar till carries across months (docs/plans/bar-money-collection.md, slice 4).
--
-- Since 201 the bar till restarted at zero on the 1st, as Game Club methods do
-- (169). Early in a month, when stock bought outweighs what has sold, the till
-- then read below zero and Collect offered nothing, although last month's
-- unspent bar cash was still in the bar. The owner (3 December 2026): the bar
-- till and collected bar money are one running balance from 2026-07-02, the
-- day the bar till starts counting stock purchases, never reset monthly:
--
--   bar till(day) = sum over 2026-07-02 .. day of
--       bar sales (daily_stock_counts.bar_income, by date)
--     - stock purchases not paid from collected (quantity x cost_price, by date)
--     - bar expenses (not paid from the reserve, not from collected, by date)
--     - bar reserve deposits + bar reserve returns (not from collected, by entry_date)
--     - owner bar withdrawals dated before 2026-12-04 (new: by the club's
--       business date of created_at, public.club_business_date, the same rule
--       as todayIso / serverTodayIso; see the cutoff below)
--     - bar collections (by date)
--   bar collected(day) = sum over 2026-07-02 .. day of
--       bar collections - bar expenses, stock purchases and bar deposits paid
--       from collected
--
-- Owner bar withdrawals: the cutoff (bar_withdrawals_from_till_before).
-- Before collecting existed (201, live on 3 December 2026) the owner took bar
-- cash straight out of the bar, so a bar withdrawal took cash from the till.
-- Since then bar cash leaves the till through a collection, and a withdrawal
-- is only an accounting record of profit, as on the Game Club side (owner
-- withdrawals never touch a Game Club till). Counting a later withdrawal too
-- would take the same cash out twice (once collected, once withdrawn), leave
-- the till below zero and block every bar collection. So only a bar
-- withdrawal whose business date is before 2026-12-04 counts against the
-- till; later ones never do. Carryovers between
-- months move no cash and are ignored. The till is no longer one month's bar
-- money left; owner profit, KPI, Reports' bar money left (monthly), withdrawal
-- limits and every Game Club figure are unchanged.
--
-- Every Game Club method (cash, terminal, card, playstation) keeps 169's
-- monthly reset exactly, and dollars their whole history: only the 'bar'
-- branch of method_daily_balances changes. method_spendable_from,
-- method_daily_lowest_balance, assert_method_never_negative and
-- assert_collected_never_negative read method_daily_balances unchanged, so
-- for the bar they now see every day from 2026-07-02 on: a bar collection is
-- capped by the lowest later day overall (not only of its month), and
-- spending collected bar money by its lowest later day overall.
--
-- REPLACES (signature and grants kept):
--   method_daily_balances (203) the 'bar' branch: bounds [2026-07-02, infinity)
--                               for both holders, bar reserve entries by
--                               entry_date instead of period_month, plus owner
--                               bar withdrawals dated before 2026-12-04 on the
--                               till side
--
-- NEW CHECK CONSTRAINTS (NOT VALID: no existing row is read or changed; only
-- new and updated rows are checked). Collected bar money counts from
-- 2026-07-02, so a write of it dated earlier would sit outside both balances
-- and pass every never-negative check unseen:
--   money_collections_bar_from_start      a bar collection is dated 2026-07-02 or later
--   expenses_collected_bar_from_start     a bar expense paid from collected, likewise
--   owner_reserve_entries_collected_bar_from_start
--                                         a bar deposit from collected, likewise
-- (A stock purchase paid from collected bar money already is, 203.)
--
-- No row is inserted, changed or removed. Not destructive. Re-runnable.

alter table public.money_collections drop constraint if exists money_collections_bar_from_start;
alter table public.money_collections add constraint money_collections_bar_from_start
  check (payment_method <> 'bar' or date >= date '2026-07-02') not valid;

alter table public.expenses drop constraint if exists expenses_collected_bar_from_start;
alter table public.expenses add constraint expenses_collected_bar_from_start
  check (not paid_from_collected or coalesce(payment_source, 'game_club') <> 'bar' or date >= date '2026-07-02') not valid;

alter table public.owner_reserve_entries drop constraint if exists owner_reserve_entries_collected_bar_from_start;
alter table public.owner_reserve_entries add constraint owner_reserve_entries_collected_bar_from_start
  check (not from_collected or source <> 'bar' or entry_date >= date '2026-07-02') not valid;

-- 203, with the bar a running balance from 2026-07-02 that subtracts owner bar
-- withdrawals. Game Club and dollar branches are unchanged.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity'
        when p_method = 'bar' then date '2026-07-02'
        else date_trunc('month', p_from)::date end as lo,
      case when p_method in ('usd', 'bar') then date 'infinity'
        else (date_trunc('month', p_from) + interval '1 month')::date end as hi,
      date_trunc('month', p_from)::date as month_start,
      -- Bar withdrawals before this business date took cash out of the bar till;
      -- from it on, cash leaves through collections (see the header).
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
    -- The bar's till, from 2026-07-02 on: its sales, less what stock, bar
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
  ), flows as (
    select * from till where p_holder = 'till'
    union all
    select * from collected where p_holder = 'collected' and p_method <> 'usd'
  )
  select day, sum(sum(amount)) over (order by day) as balance
  from flows group by day
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;
