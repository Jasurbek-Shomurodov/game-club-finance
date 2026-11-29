-- "Move to reserve" (reserve_deposit) becomes a feature an owner can grant on
-- Team, so a member can move a Daily club entry's money into the owner reserve
-- from its details in Reports with one tap.
--
-- REPLACES A FINANCIAL RPC: move_owner_profit_to_reserve keeps 162's body and
-- signature; only its access guard changes. The club's owner passes as before,
-- so owners and the owner bot (193, which acts as the owner) are unchanged.
-- Anyone else passes only as an admin granted 'reserve_deposit', moving Game
-- Club money (not Bar) dated to a named day (p_date not null). A viewer, even
-- granted, is refused. Role defaults (NULL feature_access) do not include the
-- feature, so no admin gains it until an owner ticks it explicitly.
-- The month's available profit, the day's till (146/162) and the idempotent
-- request id are checked exactly as before; a request id reused for a
-- different deposit now carries the hint 'reserve_request_reused', so the app
-- can say the entry's money is already in the reserve.
--
-- return_owner_reserve, delete_owner_reserve_entry and the reserve exchanges
-- stay owner-only. No rows are changed or removed. Re-runnable.

alter table public.club_memberships
  drop constraint if exists club_memberships_feature_access_valid;

alter table public.club_memberships
  add constraint club_memberships_feature_access_valid
  check (
    feature_access is null
    or feature_access <@ array[
      'dashboard',
      'daily_cash',
      'closing_stock',
      'stock_purchase',
      'expenses',
      'reports',
      'owner_profit',
      'debts',
      'inventory',
      'salaries',
      'assistant',
      'collection',
      'reserve_deposit',
      'showcase',
      'team',
      'settings'
    ]::text[]
  );

CREATE OR REPLACE FUNCTION public.move_owner_profit_to_reserve(p_club_id uuid, p_id uuid, p_period_month date, p_source text, p_payment_method text, p_amount numeric, p_comment text DEFAULT NULL::text, p_date date DEFAULT NULL::date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare existing public.owner_reserve_entries; available numeric;
begin
  -- Owners pass as before. Anyone else must be an admin granted Move to reserve
  -- (194), moving Game Club money on a named day: the one tap from a Reports entry.
  if auth.uid() is null or (
    public.current_user_club_role(p_club_id) is distinct from 'owner'
    and not coalesce(
      public.current_user_club_role(p_club_id) = 'admin'
      and public.current_user_can_access_club_feature(p_club_id, 'reserve_deposit')
      and p_source = 'game_club'
      and p_date is not null,
      false)
  ) then
    raise exception 'Move to reserve access is required.' using errcode = '42501';
  end if;
  if p_id is null or p_period_month is null or p_period_month <> date_trunc('month', p_period_month)::date
    or p_source is null or p_source not in ('game_club', 'bar')
    or (p_source = 'game_club' and (p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card', 'playstation')))
    or (p_source = 'bar' and p_payment_method is not null)
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount) or p_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Invalid reserve month, source, payment method or amount.' using errcode = '23514';
  end if;
  if p_period_month > date_trunc('month', public.club_business_date(p_club_id))::date then
    raise exception 'Owner profit cannot be reserved from a future month.' using errcode = '22008';
  end if;

  -- The day the money moved: in the month it belongs to, and not in the future.
  if p_date is not null and (date_trunc('month', p_date)::date <> p_period_month
      or p_date > public.club_business_date(p_club_id)) then
    raise exception 'The reserve date must be in the chosen month and not in the future.' using errcode = '22008';
  end if;

  -- Same bucket lock as owner withdrawals and carryovers for the month.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':' || p_source || ':' || p_period_month::text, 0));
  select * into existing from public.owner_reserve_entries where club_id = p_club_id and id = p_id;
  if found then
    if existing.kind <> 'deposit' or existing.period_month <> p_period_month or existing.source <> p_source
      or existing.payment_method is distinct from p_payment_method or existing.amount <> p_amount
      or (p_date is not null and existing.entry_date <> p_date) then
      raise exception 'This request has already been used for a different reserve entry.'
        using hint = 'reserve_request_reused';
    end if;
    return false;
  end if;

  available := public.owner_profit_bucket_available(p_club_id, p_source, p_payment_method, p_period_month);
  if p_amount > available then
    raise exception 'The reserve deposit (%) exceeds the available % balance (%) for %',
      p_amount, p_source, greatest(available, 0), p_period_month
      using errcode = '23514', hint = 'reserve_exceeds_available';
  end if;
  insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
    values (p_id, p_club_id, 'deposit', p_period_month, p_source, p_payment_method, p_amount, nullif(btrim(p_comment), ''), p_date, auth.uid());
  return true;
end;
$function$;

revoke all on function public.move_owner_profit_to_reserve(uuid, uuid, date, text, text, numeric, text, date) from public, anon;
grant execute on function public.move_owner_profit_to_reserve(uuid, uuid, date, text, text, numeric, text, date) to authenticated, service_role;
