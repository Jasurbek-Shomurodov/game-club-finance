-- Security of bar purchases through the MCP server (docs/plans/mcp-purchase-security.md).
--
-- Owner, 29 Dec 2026: "Security measures too". Since 258 an outside agent's token may record
-- a delivery of bar stock, and every app a person had connected got that at once. Now each
-- app records nothing until that person turns it on for it in Settings -> Connected apps.
--
-- NEW
--   agent_purchase_access            one row: this person lets this app (OAuth client) record.
--   set_agent_purchase_access(...)   the switch, for the signed-in person only.
--   agent_may_record_purchases()     whether the request may record; true without an agent's token.
-- REPLACES (signature, security, search_path, settings and grants kept)
--   record_stock_purchases(...)      258's body behind that check. This is the boundary.
--   end_agent_access(uuid)           254's body, which now also deletes the person's rows.
--   end_agent_access_with_membership()  254's body; the rows go even when Supabase Auth fails.
--   disconnect_my_agents()           254's, the same: signing out ends the permission even when
--                                    Supabase Auth fails, which is then a warning, not an error.
--
-- The permission widens nothing: role, stock_purchase, collection, closed days and the bar
-- spending limit (255) are still record_stock_purchase's. It does not outlive the connection:
-- it counts only with a consent in Supabase Auth that is not withdrawn and is not newer.
--
-- Not destructive: no existing table, column, row or policy changes. It can run again; it
-- turns no app on or off. Every app connected before starts turned off.
--
-- To stop purchases by every app at once, without touching the rows: docs/runbooks/mcp-server.md.

-- Give up rather than wait on a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

create table if not exists public.agent_purchase_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The client_id claim of the app's tokens.
  client_id text not null check (length(client_id) between 1 and 200),
  allowed_at timestamptz not null default now(),
  primary key (user_id, client_id)
);
alter table public.agent_purchase_access enable row level security;
-- Read by its own person; written only by the security definer functions below.
revoke all on table public.agent_purchase_access from public, anon, authenticated, service_role;
grant select on table public.agent_purchase_access to authenticated;
drop policy if exists "people_read_own_agent_purchase_access" on public.agent_purchase_access;
create policy "people_read_own_agent_purchase_access" on public.agent_purchase_access
  for select to authenticated using (user_id = (select auth.uid()));

-- Turns recording on or off for one app of the signed-in person. An agent cannot turn itself
-- on: 253 makes its transaction read-only, and this refuses its token besides.
create or replace function public.set_agent_purchase_access(p_client_id text, p_allowed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_granted_at timestamptz;
begin
  if v_user is null or public.is_agent_token() then
    raise exception 'Only the signed-in person may change what an app can record.' using errcode = '42501';
  end if;
  if coalesce(p_client_id, '') = '' or p_allowed is null then
    raise exception 'An app and a choice are required.' using errcode = '22023';
  end if;

  if not p_allowed then
    delete from public.agent_purchase_access where user_id = v_user and client_id = p_client_id;
    return;
  end if;

  -- Local test databases have no Supabase Auth.
  if to_regclass('auth.oauth_consents') is not null then
    select granted_at into v_granted_at from auth.oauth_consents
    where user_id = v_user and client_id::text = p_client_id and revoked_at is null;
    if v_granted_at is null then
      raise exception 'This app is not connected.' using errcode = '22023';
    end if;
  end if;
  -- Never before the consent it is for, also when Auth's clock is a moment ahead.
  insert into public.agent_purchase_access (user_id, client_id, allowed_at)
  values (v_user, p_client_id, greatest(now(), v_granted_at))
  on conflict (user_id, client_id) do update set allowed_at = excluded.allowed_at;
end;
$$;
revoke all on function public.set_agent_purchase_access(text, boolean) from public, anon, service_role;
grant execute on function public.set_agent_purchase_access(text, boolean) to authenticated;

-- Whether this request may record bar purchases as far as the app goes. An app withdrawn, or
-- connected again since it was turned on, is off. When it cannot tell, it says no.
-- Security definer because no API role may read Supabase Auth's tables; it tells an agent
-- only about itself.
create or replace function public.agent_may_record_purchases()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client text;
  v_allowed_at timestamptz;
begin
  if not public.is_agent_token() then
    return true;
  end if;
  v_client := current_setting('request.jwt.claims', true)::jsonb ->> 'client_id';
  select allowed_at into v_allowed_at from public.agent_purchase_access
  where user_id = auth.uid() and client_id = v_client;
  if v_allowed_at is null then
    return false;
  end if;
  -- Local test databases have no Supabase Auth.
  if to_regclass('auth.oauth_consents') is null then
    return true;
  end if;
  return exists (
    select 1 from auth.oauth_consents
    where user_id = auth.uid() and client_id::text = v_client
      and revoked_at is null and granted_at <= v_allowed_at
  );
exception when others then
  raise warning 'Could not check whether an app may record purchases: % (%)', sqlerrm, sqlstate;
  return false;
end;
$$;
revoke all on function public.agent_may_record_purchases() from public, anon, service_role;
grant execute on function public.agent_may_record_purchases() to authenticated;

-- 258's body, unchanged after the first check.
create or replace function public.record_stock_purchases(
  p_request_id uuid,
  p_club_id uuid,
  p_date date,
  p_items jsonb,
  p_payment_method text,
  p_comment text,
  p_paid_from_collected boolean
)
returns uuid[]
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_ids uuid[];
  v_taken uuid[];
  v_line record;
  v_code text;
  v_message text;
  v_hint text;
  v_detail text;
begin
  if not public.agent_may_record_purchases() then
    raise exception 'The person has not allowed this app to record bar purchases.'
      using errcode = '42501', hint = 'AGENT_PURCHASES_OFF';
  end if;
  if p_request_id is null then
    raise exception 'A purchase request id is required.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'A delivery needs a list of items.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count not between 1 and 40 then
    raise exception 'A delivery has 1 to 40 items.' using errcode = '22023';
  end if;
  -- Numbers only: a quantity sent as the text 'NaN' would pass the checks below.
  if exists (
    select 1 from jsonb_array_elements(p_items) as item
    where jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item -> 'product_id') is distinct from 'string'
      or jsonb_typeof(item -> 'quantity') is distinct from 'number'
      or jsonb_typeof(item -> 'cost_price') is distinct from 'number'
  ) then
    raise exception 'Each item needs product_id, quantity and cost_price.' using errcode = '22023';
  end if;

  -- Two copies of one request: the second waits here, then finds the first one's purchases.
  perform pg_advisory_xact_lock(hashtextextended('record_stock_purchases:' || p_request_id::text, 0));

  -- Each line's row id comes from the request and its position (a version 8 uuid), one more
  -- than there are lines, so a shorter copy of a longer delivery is noticed.
  v_ids := array(
    select overlay(overlay(md5(p_request_id::text || ':' || position) placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid
    from generate_series(1, v_count + 1) as position
    order by position
  );
  v_taken := public.prepare_stock_purchases(
    p_club_id,
    array(select (item ->> 'product_id')::uuid from jsonb_array_elements(p_items) as item),
    v_ids
  );
  if cardinality(v_taken) > 0
    and not (v_taken @> v_ids[1:v_count] and cardinality(v_taken) = v_count) then
    raise exception 'This purchase request was already used for a different purchase.' using errcode = '23505';
  end if;

  for v_line in
    select position::integer as position,
      (item ->> 'product_id')::uuid as product_id,
      (item ->> 'quantity')::numeric as quantity,
      (item ->> 'cost_price')::numeric as cost_price
    from jsonb_array_elements(p_items) with ordinality as items(item, position)
    order by 2, 1
  loop
    begin
      perform public.record_stock_purchase(
        v_ids[v_line.position], p_club_id, p_date, v_line.product_id, v_line.quantity, v_line.cost_price,
        null::numeric, p_payment_method, p_comment, coalesce(p_paid_from_collected, false)
      );
    exception when others then
      get stacked diagnostics
        v_code = returned_sqlstate, v_message = message_text, v_hint = pg_exception_hint, v_detail = pg_exception_detail;
      raise exception using
        errcode = v_code, message = v_message, hint = coalesce(v_hint, ''),
        detail = jsonb_build_object('line', v_line.position, 'detail', nullif(v_detail, ''))::text;
    end;
  end loop;

  return v_ids[1:v_count];
end;
$$;
revoke all on function public.record_stock_purchases(uuid, uuid, date, jsonb, text, text, boolean) from public, anon;
grant execute on function public.record_stock_purchases(uuid, uuid, date, jsonb, text, text, boolean) to authenticated;

-- 254, and the person's permissions to record go first: also where Supabase Auth's tables do not exist.
create or replace function public.end_agent_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
begin
  delete from public.agent_purchase_access where user_id = p_user_id;

  -- Local test databases have no Supabase Auth.
  if to_regclass('auth.sessions') is null
    or to_regclass('auth.oauth_consents') is null
    or to_regclass('auth.oauth_authorizations') is null then
    return;
  end if;

  -- An approved request first: its code could still be exchanged for a new session.
  delete from auth.oauth_authorizations where user_id = p_user_id;
  -- Auth requires revoked_at >= granted_at, and now() is when this transaction began.
  update auth.oauth_consents set revoked_at = greatest(now(), granted_at)
  where user_id = p_user_id and revoked_at is null;
  delete from auth.sessions where user_id = p_user_id and oauth_client_id is not null;
end;
$$;
revoke all on function public.end_agent_access(uuid) from public, anon, authenticated, service_role;

-- 254, except that a failure in Supabase Auth no longer undoes the end of the permission to
-- record: "Sign out" goes on after any failure and would not try again.
create or replace function public.disconnect_my_agents()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.end_agent_access(auth.uid());
exception when others then
  raise warning 'Could not disconnect the AI apps of user %: % (%)', auth.uid(), sqlerrm, sqlstate;
  delete from public.agent_purchase_access where user_id = auth.uid();
end;
$$;
revoke all on function public.disconnect_my_agents() from public, anon, authenticated, service_role;
grant execute on function public.disconnect_my_agents() to authenticated;

-- 254, except that a failure in Supabase Auth, which leaves the apps connected (they work again
-- when the person is added back), does not leave them able to record.
create or replace function public.end_agent_access_with_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
begin
  -- Two of the person's clubs removed at the same moment: the second waits here, then sees the first gone.
  perform pg_advisory_xact_lock(hashtextextended('end_agent_access:' || old.user_id::text, 0));
  if not exists (
    select 1 from public.club_memberships
    where user_id = old.user_id
      and (role = 'owner' or 'assistant' = any(feature_access))
  ) then
    begin
      perform public.end_agent_access(old.user_id);
    exception when others then
      raise warning 'Could not disconnect the AI apps of user %: % (%)', old.user_id, sqlerrm, sqlstate;
      delete from public.agent_purchase_access where user_id = old.user_id;
    end;
  end if;
  return null;
exception when others then
  -- Removing a member never fails because of this: the MCP server refuses the app anyway (MCP-R12).
  raise warning 'Could not end the access of the AI apps of user %: % (%)', old.user_id, sqlerrm, sqlstate;
  return null;
end;
$$;
revoke all on function public.end_agent_access_with_membership() from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
