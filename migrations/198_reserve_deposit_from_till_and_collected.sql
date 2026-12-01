-- An owner's Game Club deposit into the reserve takes its money from the till
-- and, for what the till no longer holds, from collected money.
--
-- Owner Profit offers a method's whole month left to put into the reserve.
-- Since 169 that money sits in two places: the admin's till and collected
-- money (what a collector took out of the till). move_owner_profit_to_reserve
-- only takes from the till, so once a month's cash was collected, putting the
-- month's whole cash into the reserve was refused with "the method held less
-- on that day" although the money was there.
--
-- NEW FUNCTION ONLY: move_owner_profit_to_reserve and move_collected_to_reserve
-- are unchanged and do every check (access, the month's available profit, the
-- till and collected money never negative, the day in the month and not in
-- the future). deposit_owner_profit_to_reserve calls them in one transaction:
--   * not the owner (an admin granted Move to reserve, 194): exactly
--     move_owner_profit_to_reserve, as before;
--   * the till can give the amount on that day: one till deposit, as before;
--   * otherwise: the till's part (what it can give from that day on) as a till
--     deposit with p_id, the rest as a deposit from collected money with an id
--     derived from p_id (p_id itself when the till gives nothing, so a Reports
--     entry's one-tap mark, 196, still finds its deposit). Both are stored or
--     neither is. When the till and
--     collected money together hold less, it is refused as before
--     (INSUFFICIENT_BALANCE).
-- More than the month's available profit is refused first, as before
-- (reserve_exceeds_available). A retried request (p_id already used) returns
-- false when its rows add up to the same deposit (the same day when one is
-- named), and is refused as reused otherwise.
-- No table, row or existing function changes. Re-runnable.

create or replace function public.deposit_owner_profit_to_reserve(
  p_club_id uuid, p_id uuid, p_period_month date, p_payment_method text, p_amount numeric,
  p_comment text default null, p_date date default null
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  collected_id uuid;
  on_day date;
  till numeric;
  collected numeric;
  till_part numeric;
  stored_count int;
  stored_amount numeric;
  stored_matches boolean;
  available numeric;
begin
  if auth.uid() is null or p_club_id is null or p_id is null or p_period_month is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'
    or p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card', 'playstation')
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount) or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_period_month <> date_trunc('month', p_period_month)::date then
    -- Not an owner's well-formed Game Club deposit: the original RPC decides (and refuses what it must).
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'game_club', p_payment_method, p_amount, p_comment, p_date);
  end if;

  -- The day the money moves: the chosen day, or as 162 fills it, today kept inside the month.
  on_day := coalesce(p_date, greatest(p_period_month,
    least(public.club_business_date(p_club_id), (p_period_month + interval '1 month - 1 day')::date)));
  if date_trunc('month', on_day)::date <> p_period_month or on_day > public.club_business_date(p_club_id) then
    raise exception 'The reserve date must be in the chosen month and not in the future.' using errcode = '22008';
  end if;
  collected_id := md5(p_id::text || ':collected')::uuid;

  -- The same locks, in the same order, as the two RPCs and the never-negative triggers take them.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':game_club:' || p_period_month::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || p_club_id::text, 0));

  select count(*), coalesce(sum(amount), 0),
      coalesce(bool_and(kind = 'deposit' and source = 'game_club' and payment_method = p_payment_method
        and period_month = p_period_month and (p_date is null or entry_date = p_date)), true)
    into stored_count, stored_amount, stored_matches
    from public.owner_reserve_entries where club_id = p_club_id and id in (p_id, collected_id);
  if stored_count > 0 then
    if not stored_matches or stored_amount <> p_amount then
      raise exception 'This request has already been used for a different reserve entry.'
        using hint = 'reserve_request_reused';
    end if;
    return false;
  end if;

  available := public.owner_profit_bucket_available(p_club_id, 'game_club', p_payment_method, p_period_month);
  if p_amount > available then
    raise exception 'The reserve deposit (%) exceeds the available game_club balance (%) for %',
      p_amount, greatest(available, 0), p_period_month
      using errcode = '23514', hint = 'reserve_exceeds_available';
  end if;

  till := floor(public.method_spendable_from(p_club_id, p_payment_method, on_day, 'till'));
  if p_amount <= till then
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'game_club', p_payment_method, p_amount, p_comment, on_day);
  end if;

  collected := floor(public.method_spendable_from(p_club_id, p_payment_method, on_day, 'collected'));
  if p_amount > till + collected then
    raise exception 'Insufficient payment method balance: % would be negative by %', p_payment_method, p_amount - till - collected
      using errcode = 'P0001', hint = 'INSUFFICIENT_BALANCE';
  end if;

  till_part := greatest(till, 0);
  if till_part > 0 then
    perform public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'game_club', p_payment_method, till_part, p_comment, on_day);
  else
    collected_id := p_id;
  end if;
  perform public.move_collected_to_reserve(p_club_id, collected_id, on_day, p_payment_method, p_amount - till_part, p_comment);
  return true;
end;
$$;
revoke all on function public.deposit_owner_profit_to_reserve(uuid, uuid, date, text, numeric, text, date) from public, anon;
grant execute on function public.deposit_owner_profit_to_reserve(uuid, uuid, date, text, numeric, text, date) to authenticated, service_role;
