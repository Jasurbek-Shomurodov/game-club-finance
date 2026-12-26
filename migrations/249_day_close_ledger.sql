-- What a day's close may collect, day by day (docs/plans/close-collects-own-day.md):
-- closing a day collects only that day's money, so the app has to see each day's
-- own money, what is already collected and what the till held, all read at once.
--
-- NEW, one column: money_collections.own_day. True for a day's own collection (made by
-- closing the day, collecting it again, or the one-tap collect of an income entry): it
-- pays off the day it is dated first. False for one made by hand (the Collect money
-- form, the owner bot) and for every row there is today: it usually takes older money
-- and is dated the day it is taken. The default reads the transaction-local setting
-- app.collection_own_day, so collect_money is not replaced; no existing row is updated
-- (the default is worked out once, as false, when the column is added).
--
-- NEW, two functions:
-- collect_day_money(...): collect_money with that setting on for the one call: the same
--   arguments, result, errors and rights (a member of the club only). The setting is transaction-local and is
--   switched off again before the function returns or raises, so neither a later
--   statement of the transaction nor the pooled connection's next user can see it.
-- get_day_close_ledger(p_club_id, p_date), for any member of the club, as
-- get_collection_balances. It answers
--   lines: for cash, terminal, card, playstation and bar, the days with any till
--     move, oldest first, over the till's own flows (method_daily_balances):
--       net            what the day itself brought in or took out, collections apart
--       collected      collections dated that day
--       collected_own  the own_day part of them
--       balance        what the till held at its end
--     Game Club lines are p_date's whole month, later days included; the bar's is
--     everything from 2026-12-01 on, as its till. The bar profit carried over into
--     December 2026 (234) is in the balance and in no day's net.
--   carried: that carried bar profit.
--   closed: the ticked days (096) from the earlier of the month's 1st and
--     2026-12-01 to the month's end.
--   requests: the ids of the collections dated p_date that hold Game Club money and
--     those that hold the bar's, sorted.
-- A balance is given to the tiyin, rounded down: stock bought at a price with many
-- decimals must never read as a whole sum the till does not quite hold.
--
-- The daily Telegram report reads which collections are a day's own with the service
-- role, hence the grant (a read it already has for the other ledgers).
--
-- Not destructive: one column and two functions are added; no row and no other
-- function changes. It can run again.

-- Give up rather than queue every read behind a long transaction; the push then stops and can be retried.
set local lock_timeout = '5s';

alter table public.money_collections add column if not exists own_day boolean not null
  default (coalesce(current_setting('app.collection_own_day', true), '') = 'on');
grant select on public.money_collections to service_role;

create or replace function public.collect_day_money(p_club_id uuid, p_request_id uuid, p_date date, p_amounts jsonb, p_comment text default null)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  saved boolean;
begin
  -- Before collect_money's own check, which a user of no club at all passes (its role is null, so
  -- "not (false or null = 'owner')" is null, not true).
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Collection access is required to collect money.' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('app.collection_own_day', 'on', true);
  saved := public.collect_money(p_club_id, p_request_id, p_date, p_amounts, p_comment);
  perform pg_catalog.set_config('app.collection_own_day', '', true);
  return saved;
exception when others then
  perform pg_catalog.set_config('app.collection_own_day', '', true);
  raise;
end;
$$;
revoke all on function public.collect_day_money(uuid, uuid, date, jsonb, text) from public, anon;
grant execute on function public.collect_day_money(uuid, uuid, date, jsonb, text) to authenticated;

create or replace function public.get_day_close_ledger(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  -- The day the bar till starts (230) and opens with what November carried over (234).
  v_bar_start constant date := date '2026-12-01';
  v_month_start constant date := date_trunc('month', p_date)::date;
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
          select c.date, sum(c.amount) as collected, sum(c.amount) filter (where c.own_day) as collected_own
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
