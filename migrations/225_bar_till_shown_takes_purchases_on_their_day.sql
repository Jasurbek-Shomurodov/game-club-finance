-- The bar till as shown takes stock purchases off on their own day
-- (docs/plans/one-bar-use-case.md, slice 4).
--
-- Owner, 14 Dec 2026: "It should take too, why not taking? Correct it
-- everywhere we show." Every place that shows "In the bar till now" read
-- get_collection_balances(club, today).bar.till, which is what a bar
-- collection may take (method_spendable_from over bar_till_cap_balances, 205):
-- stock purchases dated after the bar's last counted day are added back there,
-- so the owner can still collect earlier counted days while today's stock
-- count is open (owner's choice, 3 Dec 2026, docs/plans/bar-money-collection.md).
-- Square, 14 Dec 2026: the till read 3 653 353 while 2 063 490 of cash
-- purchases entered that day had already left it.
--
-- From now on the bar has two figures:
--   shown till    every stock purchase not paid from collected money is taken
--                 off on its own date, counted day or not: the bar till per day
--                 (method_daily_balances, 219) with nothing added back, floored
--                 at zero and capped by every later day, in whole sums, exactly
--                 as method_spendable_from reads any other till.
--   collect cap   unchanged (205): bar_till_cap_balances, read by
--                 method_spendable_from (the Collect form's offer, the bar
--                 deposit split of deposit_bar_profit_to_reserve) and
--                 method_daily_lowest_balance (assert_method_never_negative,
--                 so collect_money's check).
--
-- NEW FUNCTION (read-only, no API role may call it):
--   bar_till_shown_from(club, date)   the shown till on a day, as above.
--
-- REPLACES (signature, security definer, search_path, revokes and grants
-- kept; one key added, every existing key unchanged):
--   get_collection_balances (201)     bar gains 'shown_till' =
--                                     floor(bar_till_shown_from(club, date)).
--                                     'till' stays the collect cap, so the
--                                     Collect form, collect_money and the owner
--                                     bot (193, which reads only the Game Club
--                                     methods' 'till') collect exactly as much
--                                     as before.
--
-- Left alone: method_daily_balances (219), bar_till_cap_balances,
-- method_spendable_from, method_daily_lowest_balance, bar_counted_through
-- (205), get_bar_day_money (205), get_bar_till_breakdown (219: it still
-- returns purchases_uncounted and counted_through, which the app no longer
-- reads), collect_money and deposit_bar_profit_to_reserve (201).
--
-- No table, constraint, policy or trigger changes. No row is inserted, changed
-- or removed. Not destructive. Re-runnable.

-- What the bar till holds on a day as shown: its balance that day, capped by
-- every later day and floored at zero (method_spendable_from's rule), over the
-- bar till's own flows with no stock purchase added back.
create or replace function public.bar_till_shown_from(p_club_id uuid, p_date date)
returns numeric language sql stable security definer set search_path = public as $$
  with series as (
    select d.day, d.balance from public.method_daily_balances(p_club_id, 'bar', p_date, 'till') d
  ), on_day as (
    select coalesce((select s.balance from series s where s.day <= p_date order by s.day desc limit 1), 0) as balance
  )
  select greatest(0, least(on_day.balance, coalesce((
    select min(s.balance) from series s where s.day >= p_date), on_day.balance)))
  from on_day
$$;
revoke all on function public.bar_till_shown_from(uuid, date) from public, anon, authenticated;

-- 201, with the bar's shown till beside its collect cap.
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
  -- 'till' is what a collection may take (205); 'shown_till' what the till
  -- holds, every stock purchase taken off on its own day (225).
  return result || jsonb_build_object('bar', jsonb_build_object(
    'till', floor(public.method_spendable_from(p_club_id, 'bar', p_date, 'till')),
    'shown_till', floor(public.bar_till_shown_from(p_club_id, p_date)),
    'collected', floor(public.method_spendable_from(p_club_id, 'bar', p_date, 'collected')),
    'month_sales', (
      select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date >= date_trunc('month', p_date)::date and s.date <= p_date)));
end;
$$;
revoke all on function public.get_collection_balances(uuid, date) from public, anon;
grant execute on function public.get_collection_balances(uuid, date) to authenticated;
