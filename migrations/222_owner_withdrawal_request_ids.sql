-- Owner withdrawals are stored once per request
-- (docs/plans/qa-2026-12-12-fixes.md, slice 3, QA 12 Dec 2026).
--
-- Owner Profit saved a withdrawal with a plain RPC call: when the answer was
-- lost on the way (a dropped connection, a timeout) and the owner pressed
-- Save again, the same withdrawal was stored twice. Each withdrawal RPC now
-- has an overload that takes the form's request id, as collect_money and
-- move_collected_to_reserve (169, 201) do: a repeated id returns without
-- storing anything, and an id already used for a different withdrawal is
-- refused.
--
-- NEW COLUMN owner_withdrawals.request_id uuid (null on every existing row and
-- on every row an older RPC writes). It is set only by the new overloads,
-- through the transaction-local setting app.owner_withdrawal_request, which
-- the BEFORE INSERT trigger trg_owner_withdrawal_request_id copies into the
-- row (and otherwise sets to null, so no other insert can claim an id).
--
-- NEW UNIQUE INDEX owner_withdrawals_request_line_key on
-- (club_id, request_id, source, payment_method or '') where request_id is not
-- null. One request can store several rows: "All" takes Game Club and the
-- bar (051), or each Game Club method and then the bar (142), one row per
-- side and method. So the key is the request and the row's line, not the
-- request alone; the overloads check the whole request under a lock.
--
-- NEW OVERLOADS (security definer, owner only, granted to authenticated;
-- every argument required, so a call without p_request_id still resolves to
-- the older signature). Each takes the request's lock, returns false when the
-- id is already stored for the same withdrawal (nothing is stored again),
-- raises hint withdrawal_request_reused when it is stored for a different
-- one, and otherwise calls the older function unchanged with the id set and
-- returns true:
--   withdraw_owner_money_for_month(uuid, date, text, numeric, text, uuid)          051
--   withdraw_owner_game_club_money_by_method(uuid, date, text, numeric, text, uuid) 066
--   withdraw_owner_money_all_by_method(uuid, date, numeric, text, uuid)            142
--   withdraw_owner_money_from_collected(uuid, date, text, numeric, text, date, uuid) 218
--   withdraw_owner_money_from_reserve(uuid, numeric, text, uuid)                   218
-- The older overloads stay as they are (older app versions call them; 051's
-- body is fingerprinted by the Settings health check, 052).
--
-- Not destructive: no row is inserted, changed or removed; no existing
-- function is replaced. Re-runnable.

alter table public.owner_withdrawals add column if not exists request_id uuid;

create unique index if not exists owner_withdrawals_request_line_key
  on public.owner_withdrawals (club_id, request_id, source, coalesce(payment_method, ''))
  where request_id is not null;

-- The request id comes only from the new overloads' transaction-local setting.
create or replace function public.owner_withdrawal_request_id() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  NEW.request_id := nullif(current_setting('app.owner_withdrawal_request', true), '')::uuid;
  return NEW;
end;
$$;
revoke all on function public.owner_withdrawal_request_id() from public, anon, authenticated;

drop trigger if exists trg_owner_withdrawal_request_id on public.owner_withdrawals;
create trigger trg_owner_withdrawal_request_id
  before insert on public.owner_withdrawals
  for each row execute function public.owner_withdrawal_request_id();

-- Under the request's lock: false when the request is new, true when it is
-- already stored for the same withdrawal, and a refusal when it is stored for
-- a different one. p_kind names the RPC:
--   month          withdraw_owner_money_for_month; p_line is its source (all, game_club, bar)
--   all_by_method  withdraw_owner_money_all_by_method
--   method         withdraw_owner_game_club_money_by_method; p_line is the method
--   collected      withdraw_owner_money_from_collected; p_line is the collected line, p_date the day
--   reserve        withdraw_owner_money_from_reserve
-- The comment is not compared: it does not change what moved.
create or replace function public.owner_withdrawal_request_stored(
  p_club_id uuid,
  p_request_id uuid,
  p_kind text,
  p_period_month date,
  p_line text,
  p_amount numeric,
  p_date date
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  stored_count int;
  stored_total numeric;
  stored_matches boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'owner_withdrawal_request:' || p_club_id::text || ':' || p_request_id::text, 0));

  select count(*), coalesce(sum(w.amount), 0),
      bool_and(coalesce(case p_kind
        when 'month' then not w.paid_from_collected and w.payment_method is null
          and w.period_month = p_period_month
          and w.source in ('game_club', 'bar') and (p_line = 'all' or w.source = p_line)
        when 'all_by_method' then not w.paid_from_collected and w.period_month = p_period_month
          and ((w.source = 'game_club' and w.payment_method is not null)
            or (w.source = 'bar' and w.payment_method is null))
        when 'method' then not w.paid_from_collected and w.period_month = p_period_month
          and w.source = 'game_club' and w.payment_method = p_line
        when 'collected' then w.paid_from_collected and w.period_month = p_period_month
          and w.taken_on = p_date
          and w.source = case when p_line = 'bar' then 'bar' else 'game_club' end
          and w.payment_method is not distinct from case when p_line = 'bar' then null else p_line end
        when 'reserve' then w.source = 'reserve'
        else false
      end, false))
    into stored_count, stored_total, stored_matches
    from public.owner_withdrawals w
    where w.club_id = p_club_id and w.request_id = p_request_id;

  if stored_count = 0 then
    return false;
  end if;
  if not stored_matches or stored_total <> p_amount
    or (p_kind in ('method', 'collected', 'reserve') and stored_count <> 1) then
    raise exception 'This request has already been used for a different withdrawal.'
      using hint = 'withdrawal_request_reused';
  end if;
  return true;
end;
$$;
revoke all on function public.owner_withdrawal_request_stored(uuid, uuid, text, date, text, numeric, date)
  from public, anon, authenticated;

-- Owner only, and a request id, before anything is looked up.
create or replace function public.owner_withdrawal_request_guard(p_club_id uuid, p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'::public.user_role then
    raise exception 'Only a club owner can take owner money' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'A withdrawal request id is required.' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.owner_withdrawal_request_guard(uuid, uuid) from public, anon, authenticated;

-- 051 with a request id.
create or replace function public.withdraw_owner_money_for_month(
  p_club_id uuid,
  p_period_month date,
  p_source text,
  p_amount numeric,
  p_comment text,
  p_request_id uuid
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owner_withdrawal_request_guard(p_club_id, p_request_id);
  if public.owner_withdrawal_request_stored(p_club_id, p_request_id, 'month', p_period_month, p_source, p_amount, null) then
    return false;
  end if;
  perform set_config('app.owner_withdrawal_request', p_request_id::text, true);
  perform public.withdraw_owner_money_for_month(p_club_id, p_period_month, p_source, p_amount, p_comment);
  perform set_config('app.owner_withdrawal_request', '', true);
  return true;
end;
$$;
revoke all on function public.withdraw_owner_money_for_month(uuid, date, text, numeric, text, uuid) from public, anon;
grant execute on function public.withdraw_owner_money_for_month(uuid, date, text, numeric, text, uuid) to authenticated;

-- 066 with a request id.
create or replace function public.withdraw_owner_game_club_money_by_method(
  p_club_id uuid,
  p_period_month date,
  p_payment_method text,
  p_amount numeric,
  p_comment text,
  p_request_id uuid
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owner_withdrawal_request_guard(p_club_id, p_request_id);
  if public.owner_withdrawal_request_stored(p_club_id, p_request_id, 'method', p_period_month, p_payment_method, p_amount, null) then
    return false;
  end if;
  perform set_config('app.owner_withdrawal_request', p_request_id::text, true);
  perform public.withdraw_owner_game_club_money_by_method(p_club_id, p_period_month, p_payment_method, p_amount, p_comment);
  perform set_config('app.owner_withdrawal_request', '', true);
  return true;
end;
$$;
revoke all on function public.withdraw_owner_game_club_money_by_method(uuid, date, text, numeric, text, uuid) from public, anon;
grant execute on function public.withdraw_owner_game_club_money_by_method(uuid, date, text, numeric, text, uuid) to authenticated;

-- 142 with a request id.
create or replace function public.withdraw_owner_money_all_by_method(
  p_club_id uuid,
  p_period_month date,
  p_amount numeric,
  p_comment text,
  p_request_id uuid
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owner_withdrawal_request_guard(p_club_id, p_request_id);
  if public.owner_withdrawal_request_stored(p_club_id, p_request_id, 'all_by_method', p_period_month, null, p_amount, null) then
    return false;
  end if;
  perform set_config('app.owner_withdrawal_request', p_request_id::text, true);
  perform public.withdraw_owner_money_all_by_method(p_club_id, p_period_month, p_amount, p_comment);
  perform set_config('app.owner_withdrawal_request', '', true);
  return true;
end;
$$;
revoke all on function public.withdraw_owner_money_all_by_method(uuid, date, numeric, text, uuid) from public, anon;
grant execute on function public.withdraw_owner_money_all_by_method(uuid, date, numeric, text, uuid) to authenticated;

-- 218 (collected money) with a request id.
create or replace function public.withdraw_owner_money_from_collected(
  p_club_id uuid,
  p_period_month date,
  p_payment_method text,
  p_amount numeric,
  p_comment text,
  p_date date,
  p_request_id uuid
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owner_withdrawal_request_guard(p_club_id, p_request_id);
  if public.owner_withdrawal_request_stored(p_club_id, p_request_id, 'collected', p_period_month, p_payment_method, p_amount, p_date) then
    return false;
  end if;
  perform set_config('app.owner_withdrawal_request', p_request_id::text, true);
  perform public.withdraw_owner_money_from_collected(p_club_id, p_period_month, p_payment_method, p_amount, p_comment, p_date);
  perform set_config('app.owner_withdrawal_request', '', true);
  return true;
end;
$$;
revoke all on function public.withdraw_owner_money_from_collected(uuid, date, text, numeric, text, date, uuid) from public, anon;
grant execute on function public.withdraw_owner_money_from_collected(uuid, date, text, numeric, text, date, uuid) to authenticated;

-- 218 (the reserve) with a request id. A repeat on a later day still answers
-- the first withdrawal: the day is not part of the request.
create or replace function public.withdraw_owner_money_from_reserve(
  p_club_id uuid,
  p_amount numeric,
  p_comment text,
  p_request_id uuid
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owner_withdrawal_request_guard(p_club_id, p_request_id);
  if public.owner_withdrawal_request_stored(p_club_id, p_request_id, 'reserve', null, null, p_amount, null) then
    return false;
  end if;
  perform set_config('app.owner_withdrawal_request', p_request_id::text, true);
  perform public.withdraw_owner_money_from_reserve(p_club_id, p_amount, p_comment);
  perform set_config('app.owner_withdrawal_request', '', true);
  return true;
end;
$$;
revoke all on function public.withdraw_owner_money_from_reserve(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.withdraw_owner_money_from_reserve(uuid, numeric, text, uuid) to authenticated;
