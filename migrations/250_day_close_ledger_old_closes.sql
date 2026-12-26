-- Collections from before closes were marked count as a day's own
-- (docs/plans/close-collects-own-day.md).
--
-- 249 marks a day's own collections (money_collections.own_day) and left every row
-- there was as one by hand, which pays off the oldest days first. Those rows were
-- made by closes: each belongs to the day it is dated, and only what is over (the
-- sweep of earlier days) to the days before it. Read as by hand, a later day's own
-- old collection was charged to an earlier open day once the day that swept it was
-- reopened, so that day's close took too little.
--
-- get_day_close_ledger is replaced with one change: collected_own also sums the
-- collections created before v_marked_from, when the marks began. Everything else
-- (arguments, result, errors, security, rights) is 249's.
--
-- Not destructive: a read-only function is replaced with the same signature; no row
-- and no other function changes. It can run again.

create or replace function public.get_day_close_ledger(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  -- The day the bar till starts (230) and opens with what November carried over (234).
  v_bar_start constant date := date '2026-12-01';
  v_month_start constant date := date_trunc('month', p_date)::date;
  -- COLLECTIONS_MARKED_FROM in src/lib/calculations/collectedMoney.ts, which the Telegram report's reader uses.
  v_marked_from constant timestamptz := timestamptz '2026-12-26 12:52:00+00';
  v_carried numeric;
  v_line text;
  v_lines jsonb := '{}'::jsonb;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;

  select coalesce(sum(o.amount), 0) into v_carried
  from public.owner_profit_carryovers o
  where o.club_id = p_club_id and o.source = 'bar' and o.to_month = v_bar_start;

  foreach v_line in array array['cash', 'terminal', 'card', 'playstation', 'bar'] loop
    v_lines := v_lines || jsonb_build_object(v_line, (
      select coalesce(jsonb_agg(jsonb_build_object(
          'day', days.day,
          'net', days.moved + days.collected
            - case when v_line = 'bar' and days.day = v_bar_start then v_carried else 0 end,
          'collected', days.collected,
          'collected_own', days.collected_own,
          'balance', floor(days.balance * 100) / 100
        ) order by days.day), '[]'::jsonb)
      from (
        select b.day, b.balance,
          b.balance - lag(b.balance, 1, 0::numeric) over (order by b.day) as moved,
          coalesce(taken.collected, 0) as collected, coalesce(taken.collected_own, 0) as collected_own
        from public.method_daily_balances(p_club_id, v_line, p_date, 'till') b
        left join (
          select c.date, sum(c.amount) as collected, sum(c.amount) filter (where c.own_day or c.created_at < v_marked_from) as collected_own
          from public.money_collections c
          where c.club_id = p_club_id and c.payment_method = v_line
          group by c.date
        ) taken on taken.date = b.day
      ) days));
  end loop;

  return jsonb_build_object(
    'lines', v_lines,
    'carried', v_carried,
    'closed', (
      select coalesce(jsonb_agg(d.date order by d.date), '[]'::jsonb)
      from public.daily_cash_collections d
      where d.club_id = p_club_id and d.date >= least(v_month_start, v_bar_start)
        and d.date < (v_month_start + interval '1 month')::date),
    'requests', jsonb_build_object(
      'game_club', (
        select coalesce(jsonb_agg(r.request_id order by r.request_id), '[]'::jsonb)
        from (select distinct c.request_id from public.money_collections c
          where c.club_id = p_club_id and c.date = p_date and c.payment_method <> 'bar') r),
      'bar', (
        select coalesce(jsonb_agg(r.request_id order by r.request_id), '[]'::jsonb)
        from (select distinct c.request_id from public.money_collections c
          where c.club_id = p_club_id and c.date = p_date and c.payment_method = 'bar') r)));
end;
$$;
revoke all on function public.get_day_close_ledger(uuid, date) from public, anon;
grant execute on function public.get_day_close_ledger(uuid, date) to authenticated;
