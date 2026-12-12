-- What the bar till is made of (docs/plans/bar-till-breakdown.md).
--
-- Reports' "Bar cash left" shows the bar till now
-- (get_collection_balances(club, today).bar.till, 201/205), but tapping it
-- opened the period's bar money details, which never explain that figure. The
-- new read returns the bar till's own flows summed from the day it starts
-- (2026-07-02) through p_date inclusive, so the dialog can list them line by
-- line and end in the card's figure.
--
-- Every filter is the 'bar' / 'till' branch of method_daily_balances (204)
-- and the cap of bar_till_cap_balances (205), as get_bar_day_money (205)
-- reads them for one day. Amounts are positive as taken:
--   sales                bar sales (daily_stock_counts.bar_income, by date)
--   purchases            stock purchases not paid from collected (quantity x cost_price, by date)
--   purchases_uncounted  the part of purchases dated after bar_counted_through:
--                        the till's cap adds it back (205); 0 when no day is counted
--   expenses             bar expenses not paid from the reserve or from collected, not in dollars
--   reserve              bar reserve deposits less returns, not from collected (by entry_date)
--   withdrawals          owner bar withdrawals whose business date is before 2026-12-04 (204's cutoff)
--   collected            bar collections (by date)
--   counted_through      bar_counted_through(club): the last counted day, or null
--
-- The till itself is the running sum of these, with the uncounted purchases
-- added back, floored at zero and capped by later days (method_spendable_from);
-- the client (src/lib/calculations/barTillBreakdown.ts) shows any difference
-- on a line of its own.
--
-- A security definer read for any member of the club, as get_bar_day_money:
-- stock purchases, reserve entries and withdrawals are not readable through
-- RLS by every member who sees Reports.
--
-- NEW FUNCTION (read-only): get_bar_till_breakdown(club, date).
-- No table, policy or existing function changes. No row is inserted, changed
-- or removed. Not destructive. Re-runnable.

create or replace function public.get_bar_till_breakdown(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_start constant date := date '2026-07-02';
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
