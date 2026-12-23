-- Bar money counts from 1 December 2026 (docs/plans/bar-money-from-december.md).
--
-- Owner, 23 Dec 2026: "from the december 1 let's do the calculation for all bar
-- money". The bar till and collected bar money stay one running balance that
-- is never reset, but it starts on 2026-12-01 (219 started it on 2026-07-01):
-- what the bar took in and paid out before that day is no longer in the till.
-- Every club has the same start.
--
-- REPLACES FINANCIAL FUNCTIONS (signatures, security definer, search_path,
-- revokes and grants kept; only the bar's lower bound changes):
--   method_daily_balances (219)   bounds.lo for p_method = 'bar' is 2026-12-01.
--                                 Stock purchases read the same bound (the
--                                 2026-07-02 cutoff is now always earlier).
--                                 Game Club methods and dollars are untouched.
--   bar_till_cap_balances (205)   adds back uncounted stock purchases only from
--                                 2026-12-01: the till no longer takes off an
--                                 earlier one, so adding it back would let a
--                                 collection take money the till never held.
--   get_bar_till_breakdown (219)  every flow, purchases included, from 2026-12-01.
--
-- FOLLOW UNCHANGED, because they read the functions above:
--   method_daily_lowest_balance, method_spendable_from (205), bar_till_shown_from
--   and get_collection_balances (225), collected_daily_lowest_balance and both
--   assert_*_never_negative (146, 169), collect_money (201),
--   deposit_bar_profit_to_reserve (201: before December the till and collected
--   bar money give 0, so a deposit of an earlier month stays an ordinary one).
--
-- LEFT ALONE ON PURPOSE (a period's or a day's own figures, not the till):
--   get_bar_day_money (205)              one day's flows; stock from 2026-07-02
--   get_collection_balances.month_sales  a month's bar sales
--   owner_source_earned_for_month (136), owner_source_earned_through (027),
--   get_owner_profit_snapshot (050)      a month's bar profit; stock from 2026-07-02
--   bar_counted_through (205)            the bar's last counted day, any date
--   owner_bot_bar_sales, owner_bot_amount_limit (193)   one day's bar sales and
--                                        the month's bar profit
--   dashboard, report and salary snapshots              period figures
--   the owner's bar withdrawals cutoff   2026-12-04 stays (204)
--
-- NEW CHECKS. Bar money collected, or paid from collected bar money, before
-- 2026-12-01 would sit outside the balance and escape every never-negative
-- check, so it is refused. They stand beside the 2026-07-02 checks (204, 218)
-- and the 203 trigger, which stay:
--   money_collections_bar_from_december
--   expenses_collected_bar_from_december
--   stock_purchases_collected_bar_from_december
--   owner_reserve_entries_collected_bar_from_december
--   owner_withdrawals_collected_bar_from_december
-- They are validated: a stored row that breaks one stops this migration rather
-- than dropping its money out of the balance unseen.
--
-- No row is inserted, changed or removed; nothing is dropped. Re-runnable.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

do $$
declare
  added record;
begin
  for added in
    select * from (values
      ('money_collections', 'money_collections_bar_from_december',
        $check$payment_method <> 'bar' or date >= date '2026-12-01'$check$),
      ('expenses', 'expenses_collected_bar_from_december',
        $check$not paid_from_collected or coalesce(payment_source, 'game_club') <> 'bar' or date >= date '2026-12-01'$check$),
      ('stock_purchases', 'stock_purchases_collected_bar_from_december',
        $check$not paid_from_collected or date >= date '2026-12-01'$check$),
      ('owner_reserve_entries', 'owner_reserve_entries_collected_bar_from_december',
        $check$not from_collected or source <> 'bar' or entry_date >= date '2026-12-01'$check$),
      ('owner_withdrawals', 'owner_withdrawals_collected_bar_from_december',
        $check$not paid_from_collected or source <> 'bar' or taken_on >= date '2026-12-01'$check$)
    ) as t(table_name, constraint_name, condition)
  loop
    if not exists (
      select 1 from pg_catalog.pg_constraint
      where conrelid = format('public.%I', added.table_name)::regclass and conname = added.constraint_name
    ) then
      execute format('alter table public.%I add constraint %I check (%s)', added.table_name, added.constraint_name, added.condition);
    end if;
  end loop;
end;
$$;

-- 219, with the bar's running balance starting on 2026-12-01.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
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
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;

-- 205, adding back uncounted stock only from 2026-12-01, as the till takes it off.
create or replace function public.bar_till_cap_balances(p_club_id uuid, p_from date)
returns table(day date, balance numeric) language sql stable security definer set search_path = public as $$
  with counted as (
    select coalesce(public.bar_counted_through(p_club_id), date 'infinity') as through
  ), uncounted as (
    select p.date, sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)) as amount
    from public.stock_purchases p, counted c
    where p.club_id = p_club_id and not p.paid_from_collected
      and p.date > c.through and p.date >= date '2026-12-01'
    group by p.date
  )
  select b.day, b.balance + coalesce((select sum(u.amount) from uncounted u where u.date <= b.day), 0)
  from public.method_daily_balances(p_club_id, 'bar', p_from, 'till') b
$$;
revoke all on function public.bar_till_cap_balances(uuid, date) from public, anon, authenticated;

-- 219, with the bar till's flows from 2026-12-01.
create or replace function public.get_bar_till_breakdown(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_start constant date := date '2026-12-01';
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
      where p.club_id = p_club_id and p.date >= v_start and p.date <= p_date
        and not p.paid_from_collected),
    'purchases_uncounted', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date >= v_start and p.date <= p_date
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
