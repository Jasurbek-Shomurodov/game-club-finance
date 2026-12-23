-- December's bar money on days already closed is marked collected
-- (docs/plans/bar-money-from-december.md, second part). Runs after 230.
--
-- Owner, 23 Dec 2026: "collected mark them". Closing a day now collects the
-- bar's cash too (COL-R57), but the days closed before that left it in the till.
-- For every club, each closed day (daily_cash_collections) from 2026-12-01,
-- earliest first, gets the bar collection its close would have made:
--
--   floor(min(what a collection may take (205), the till as shown (225)))
--
-- from that day on, read after the earlier days' collections. Nothing above
-- zero inserts nothing: a day whose cash paid for stock bought later has none
-- left. Open days are skipped; closing them collects their money.
--
-- INSERTS ROWS into money_collections, and changes or removes none: method bar,
-- dated the closed day, collected_by the member who closed it, no comment. The
-- sums come from the database's own functions when this runs, not from here.
-- The request id is derived from the club and the day, so running this again
-- stores nothing twice, and reopening the day gives the money back like any
-- other collection (delete_money_collection).
--
-- The money_collections_never_negative trigger stays on, but it checks only a
-- signed-in user's write (assert_method_never_negative returns when auth.uid()
-- is null), so the same check is made here and stops the migration if it fails.
-- It takes the same per-club lock as every collection.
--
-- No message is sent: only updates and deletes of money_collections are written
-- to the activity log (111, 183), and the app's notices come from its routes.

do $$
declare
  closed record;
  request uuid;
  amount numeric;
begin
  for closed in
    select d.club_id, d.date, d.collected_by
    from public.daily_cash_collections d
    where d.date >= date '2026-12-01'
    order by d.club_id, d.date
  loop
    perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || closed.club_id::text, 0));
    request := md5('closed-day-bar:' || closed.club_id::text || ':' || closed.date::text)::uuid;
    continue when exists (
      select 1 from public.money_collections c where c.club_id = closed.club_id and c.request_id = request);

    amount := floor(least(
      public.method_spendable_from(closed.club_id, 'bar', closed.date, 'till'),
      public.bar_till_shown_from(closed.club_id, closed.date)));
    continue when amount is null or amount <= 0;

    insert into public.money_collections (club_id, request_id, date, payment_method, amount, comment, collected_by)
      values (closed.club_id, request, closed.date, 'bar', amount, null, closed.collected_by);

    if public.method_daily_lowest_balance(closed.club_id, 'bar', closed.date) < 0 then
      raise exception 'Collecting the bar money of % for club % would leave its till below zero.', closed.date, closed.club_id
        using errcode = 'P0001', hint = 'INSUFFICIENT_BALANCE';
    end if;
  end loop;
end;
$$;
