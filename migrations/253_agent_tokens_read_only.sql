-- Outside AI agents (the MCP server, /api/mcp) sign in through Supabase's OAuth server.
-- Their access tokens carry a client_id claim; the app's own sessions never do. A member's
-- agent token would otherwise be able to do everything that member can, so the database
-- itself keeps it read-only and only lets it in through the MCP server.
--
-- PostgREST calls restrict_agent_tokens() before EVERY REST request of the app. For an
-- agent token it makes the whole transaction read-only, so no table write and no RPC,
-- security definer ones included, can change anything (Postgres refuses to switch such a
-- transaction back), and it refuses a request without the secret header only the MCP
-- server sends: the token cannot read around the MCP tools, for example separate salary records.
-- Every other request pays for one settings lookup and nothing else. Only one pre-request
-- function can exist: extend this one, keep it fast, and keep its grants, because a role
-- that may not execute it gets an error on every request.
--
-- Additive, not destructive: a new table, new functions, three restrictive policies on
-- storage.objects that are always true for app sessions, and one setting of the role
-- authenticator. No existing row, function or policy changes. It can run again.
--
-- Rollback, when the live app cannot read or write (takes effect at once; agents are then
-- refused by /api/mcp, which serves nothing without this guard, but the database no longer
-- limits their tokens, so turn Supabase's OAuth server off too; docs/runbooks/mcp-server.md):
--   alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';

set local lock_timeout = '5s';

-- One row: the hash of the MCP server's secret. No policy on purpose: no role reads or
-- writes it directly, only the two security definer functions below.
create table if not exists public.agent_gateway (
  id boolean primary key default true check (id),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);
alter table public.agent_gateway enable row level security;
revoke all on table public.agent_gateway from public, anon, authenticated, service_role;

-- The MCP server registers the hash of its own secret (src/lib/mcp/server.ts).
create or replace function public.register_agent_gateway(p_secret_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.agent_gateway (id, secret_hash) values (true, p_secret_hash)
  on conflict (id) do update set secret_hash = excluded.secret_hash, updated_at = now()
  where public.agent_gateway.secret_hash <> excluded.secret_hash;
$$;
revoke all on function public.register_agent_gateway(text) from public, anon, authenticated;
grant execute on function public.register_agent_gateway(text) to service_role;

create or replace function public.agent_gateway_accepts(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.agent_gateway
    where secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex')
  );
$$;
revoke all on function public.agent_gateway_accepts(text) from public;
grant execute on function public.agent_gateway_accepts(text) to anon, authenticated, service_role;

create or replace function public.restrict_agent_tokens()
returns void
language plpgsql
set search_path = ''
as $$
declare
  claims text := nullif(current_setting('request.jwt.claims', true), '');
begin
  if claims is not null and coalesce(claims::jsonb ->> 'client_id', '') <> '' then
    perform set_config('transaction_read_only', 'on', true);
    if not public.agent_gateway_accepts(
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-agent-gateway'
    ) then
      raise exception 'Agents may only connect through the MCP server' using errcode = '42501';
    end if;
  end if;
end;
$$;
revoke all on function public.restrict_agent_tokens() from public;
grant execute on function public.restrict_agent_tokens() to anon, authenticated, service_role;

-- What the MCP server asks before it serves anything. Volatile on purpose: PostgREST runs
-- stable functions read-only anyway, which would hide a missing guard.
create or replace function public.agent_token_is_read_only()
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
begin
  return current_setting('transaction_read_only') = 'on';
end;
$$;
revoke all on function public.agent_token_is_read_only() from public, anon;
grant execute on function public.agent_token_is_read_only() to authenticated;

-- Whether the request carries an agent's token, for policies outside PostgREST.
create or replace function public.is_agent_token()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id', '') <> '';
$$;
revoke all on function public.is_agent_token() from public;
grant execute on function public.is_agent_token() to anon, authenticated, service_role;

-- Storage does not go through PostgREST, so the pre-request function never sees an upload:
-- its policies refuse an agent token themselves. Realtime needs nothing, since no table is
-- published to it. Skipped where the storage schema does not exist (local test databases).
do $storage$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;

  execute 'drop policy if exists "agents_never_insert_objects" on storage.objects';
  execute $policy$
    create policy "agents_never_insert_objects" on storage.objects as restrictive
      for insert to authenticated
      with check (not (select public.is_agent_token()))
  $policy$;

  execute 'drop policy if exists "agents_never_update_objects" on storage.objects';
  execute $policy$
    create policy "agents_never_update_objects" on storage.objects as restrictive
      for update to authenticated
      using (not (select public.is_agent_token()))
      with check (not (select public.is_agent_token()))
  $policy$;

  execute 'drop policy if exists "agents_never_delete_objects" on storage.objects';
  execute $policy$
    create policy "agents_never_delete_objects" on storage.objects as restrictive
      for delete to authenticated
      using (not (select public.is_agent_token()))
  $policy$;
end;
$storage$;

-- Turns the guard on. Skipped where PostgREST's role does not exist (local test databases);
-- there agent_token_is_read_only() stays false and the MCP server serves nothing.
do $guard$
declare
  existing text;
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    return;
  end if;

  select split_part(setting, '=', 2) into existing
  from pg_catalog.pg_db_role_setting role_setting
  join pg_catalog.pg_roles role on role.oid = role_setting.setrole
  cross join lateral unnest(role_setting.setconfig) as setting
  where role.rolname = 'authenticator' and setting like 'pgrst.db_pre_request=%'
  limit 1;
  if coalesce(existing, '') not in ('', 'public.restrict_agent_tokens') then
    raise exception 'authenticator already runs % before each request; combine it with 253 first', existing;
  end if;

  execute 'alter role authenticator set pgrst.db_pre_request = ''public.restrict_agent_tokens''';
end;
$guard$;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
