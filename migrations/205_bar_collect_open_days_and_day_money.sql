-- Open days' stock purchases do not cap a bar collection, and the picked
-- day's bar money (docs/plans/bar-money-collection.md, slice 5).
--
-- 1. An open day's stock purchases no longer cap a bar collection.
--
-- Since 204 a bar collection is capped by the lowest bar till of every later
-- day (method_spendable_from, and assert_method_never_negative through
-- money_collections_never_negative). A day still open has its stock purchases
-- recorded but no stock count yet, so no bar sales: its till reads low or below
-- zero, and every earlier day offers nothing. Real data (Algoritm, 3 Dec 2026):
-- bar till 1 Dec 268 001, 2 Dec 936 501, 3 Dec -8 498 (3 Dec bought, not yet
-- counted), so Collect offered 0 on 1 and 2 Dec.
--
-- Rule: for the bar till's cap only, stock purchases (not paid from collected)
-- dated after the bar's last counted day are left out. Every other flow of
-- those days stays in: bar collections, bar expenses, reserve entries and
-- withdrawals, so cash collected on an open day can never be collected again
-- through an earlier day. The last counted day (bar_counted_through) is the
-- latest date with a real stock count: a daily_stock_counts row that sold
-- something (sold_quantity, giveaway_quantity or bar_income above zero). A
-- write-off (record_stock_write_off, 188) on a day with no count saves a row
-- with nothing sold, so it does not mark the day counted. A club with no
-- counted day leaves nothing out (as 204).
--
-- After this: Algoritm 1 Dec offers 268 001, 2 Dec 936 501, and 3 Dec (open)
-- 936 501; once one of them is collected the others offer only what is left.
-- When the open day is counted its purchases count again and its till may read
-- below zero after such a collection (as ordinary purchases already can, 201);
-- it is shown as it is.
--
-- Game Club methods (cash, terminal, card, playstation), dollars and collected
-- money (every holder 'collected', the bar's too) are unchanged: only
-- p_method = 'bar' on the till reads bar_till_cap_balances.
--
-- REPLACES FINANCIAL FUNCTIONS (signature and grants kept; behaviour changes
-- for the bar till only):
--   method_daily_lowest_balance (169)  bar: the lowest of bar_till_cap_balances
--                                      (assert_method_never_negative reads it,
--                                      so a bar collection's never-negative
--                                      check uses the same series)
--   method_spendable_from       (169)  bar till: its day's balance and the
--                                      later-day minimum from bar_till_cap_balances
--                                      (get_collection_balances and
--                                      deposit_bar_profit_to_reserve read it)
--
-- NEW FUNCTIONS (read-only):
--   bar_counted_through(club)          the bar's last counted day, null if none
--   bar_till_cap_balances(club, from)  the bar till per day (method_daily_balances)
--       with stock purchases after the last counted day added back
--   get_bar_day_money(club, date)      the picked day's bar flows for the
--       Collect form (slice 5): bar sales, whether the day is counted (as
--       bar_counted_through counts it), stock purchases not paid from collected,
--       bar expenses not paid from the reserve or collected, bar reserve
--       deposits less returns not from collected (by entry_date), owner bar
--       withdrawals whose business date is that day and before 2026-12-04, and
--       bar collections dated that day: the bar till's flows (204), one day
--       only. A security definer read for any member of the club, as
--       get_collection_balances: stock purchases, reserve entries and
--       withdrawals are not readable through RLS by every member who collects.
--
-- No row is inserted, changed or removed. No table changes. Re-runnable.

-- The latest day with a real stock count (something sold or given away).
create or replace function public.bar_counted_through(p_club_id uuid)
returns date language sql stable security definer set search_path = public as $$
  select max(s.date) from public.daily_stock_counts s
  where s.club_id = p_club_id
    and (coalesce(s.sold_quantity, 0) > 0 or coalesce(s.giveaway_quantity, 0) > 0 or coalesce(s.bar_income, 0) > 0)
$$;
revoke all on function public.bar_counted_through(uuid) from public, anon, authenticated;

-- The bar till as a collection's cap sees it: stock bought after the last
-- counted day (its sales not entered yet) is added back; every other flow stays.
create or replace function public.bar_till_cap_balances(p_club_id uuid, p_from date)
returns table(day date, balance numeric) language sql stable security definer set search_path = public as $$
  with counted as (
    select coalesce(public.bar_counted_through(p_club_id), date 'infinity') as through
  ), uncounted as (
    select p.date, sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)) as amount
    from public.stock_purchases p, counted c
    where p.club_id = p_club_id and not p.paid_from_collected
      and p.date > c.through and p.date >= date '2026-07-02'
    group by p.date
  )
  select b.day, b.balance + coalesce((select sum(u.amount) from uncounted u where u.date <= b.day), 0)
  from public.method_daily_balances(p_club_id, 'bar', p_from, 'till') b
$$;
revoke all on function public.bar_till_cap_balances(uuid, date) from public, anon, authenticated;

-- 169, with the bar till read through bar_till_cap_balances.
create or replace function public.method_daily_lowest_balance(p_club_id uuid, p_method text, p_from date)
returns numeric language sql stable security definer set search_path = public as $$
  select min(series.balance) from (
    select d.day, d.balance from public.method_daily_balances(p_club_id, p_method, p_from, 'till') d
    where p_method <> 'bar'
    union all
    select c.day, c.balance from public.bar_till_cap_balances(p_club_id, p_from) c
    where p_method = 'bar'
  ) series
  where series.day >= p_from
$$;
revoke all on function public.method_daily_lowest_balance(uuid, text, date) from public, anon, authenticated;

-- 169: what a holder can still give from a day on, its balance at the end of
-- that day capped by every later day; the bar till through bar_till_cap_balances.
create or replace function public.method_spendable_from(p_club_id uuid, p_method text, p_date date, p_holder text)
returns numeric language sql stable security definer set search_path = public as $$
  with series as (
    select d.day, d.balance from public.method_daily_balances(p_club_id, p_method, p_date, p_holder) d
    where not (p_method = 'bar' and p_holder = 'till')
    union all
    select c.day, c.balance from public.bar_till_cap_balances(p_club_id, p_date) c
    where p_method = 'bar' and p_holder = 'till'
  ), on_day as (
    select coalesce((select s.balance from series s where s.day <= p_date order by s.day desc limit 1), 0) as balance
  )
  select greatest(0, least(on_day.balance, coalesce((
    select min(s.balance) from series s where s.day >= p_date), on_day.balance)))
  from on_day
$$;
revoke all on function public.method_spendable_from(uuid, text, date, text) from public, anon, authenticated;

-- The picked day's bar flows (slice 5). Amounts are positive as taken; the
-- client (src/lib/calculations/barDayMoney.ts) turns them into the day's bar money.
create or replace function public.get_bar_day_money(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;
  return jsonb_build_object(
    'sales', (select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date = p_date),
    'counted', exists(select 1 from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date = p_date
        and (coalesce(s.sold_quantity, 0) > 0 or coalesce(s.giveaway_quantity, 0) > 0 or coalesce(s.bar_income, 0) > 0)),
    'purchases', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date = p_date and p.date >= date '2026-07-02'
        and not p.paid_from_collected),
    'expenses', (select coalesce(sum(x.amount), 0) from public.expenses x
      where x.club_id = p_club_id and x.date = p_date and x.payment_source = 'bar'
        and not x.paid_from_reserve and x.payment_method is distinct from 'usd'
        and not x.paid_from_collected),
    'reserve', (select coalesce(sum(case r.kind when 'deposit' then r.amount else -r.amount end), 0)
      from public.owner_reserve_entries r
      where r.club_id = p_club_id and r.source = 'bar' and r.entry_date = p_date and not r.from_collected),
    'withdrawals', case when p_date < date '2026-12-04' then (
      select coalesce(sum(o.amount), 0) from public.owner_withdrawals o
      where o.club_id = p_club_id and o.source = 'bar'
        and public.club_business_date(o.club_id, o.created_at) = p_date) else 0 end,
    'collected', (select coalesce(sum(c.amount), 0) from public.money_collections c
      where c.club_id = p_club_id and c.payment_method = 'bar' and c.date = p_date));
end;
$$;
revoke all on function public.get_bar_day_money(uuid, date) from public, anon;
grant execute on function public.get_bar_day_money(uuid, date) to authenticated;
