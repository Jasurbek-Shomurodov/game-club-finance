-- An outside AI agent's connection (the MCP server, 253) ends with the person's access: when
-- they sign out, and when an owner removes their last club with the AI assistant.
--
-- A removed membership already counts from the agent's next question (MCP-R12), but the app's
-- session and consent stayed: Settings kept listing it, and it worked again by itself when the
-- person was added back.
--
-- Supabase Auth keeps a connected app in three tables: its sessions (auth.sessions with an
-- oauth_client_id; refresh tokens cascade), the person's consent (auth.oauth_consents) and
-- requests not finished yet (auth.oauth_authorizations). The app's own sessions have no
-- oauth_client_id and are never touched.
--
-- Additive, not destructive: three functions and one trigger. No row changes when it is
-- applied. It can run again.
--
-- Rollback: drop trigger end_agent_access_with_membership on public.club_memberships;

set local lock_timeout = '5s';

-- Ends every AI app of one person. For the two callers below only, never for an API role.
-- The lock timeout keeps a busy Auth from holding up the caller.
create or replace function public.end_agent_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
begin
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

-- What "Sign out" calls first (src/components/layout/useSignOut.ts). An agent's token cannot
-- run it: 253 makes its transaction read-only.
create or replace function public.disconnect_my_agents()
returns void
language sql
security definer
set search_path = ''
as $$
  select public.end_agent_access(auth.uid());
$$;
revoke all on function public.disconnect_my_agents() from public, anon, authenticated, service_role;
grant execute on function public.disconnect_my_agents() to authenticated;

-- Runs for a membership that had the assistant (the trigger's condition). The rule is
-- canAccessFeature's (src/lib/permissions.ts): owners always, others only when it is in
-- feature_access. A person who has it in another club stays connected and loses only this one;
-- an inactive club still counts, so deactivating a club disconnects nobody.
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
    perform public.end_agent_access(old.user_id);
  end if;
  return null;
exception when others then
  -- Removing a member never fails because of Auth: the MCP server refuses the app anyway (MCP-R12).
  raise warning 'Could not disconnect the AI apps of user %: % (%)', old.user_id, sqlerrm, sqlstate;
  return null;
end;
$$;
revoke all on function public.end_agent_access_with_membership() from public, anon, authenticated, service_role;

create or replace trigger end_agent_access_with_membership
  after delete or update of role, feature_access on public.club_memberships
  for each row
  when (old.role = 'owner' or 'assistant' = any(old.feature_access))
  execute function public.end_agent_access_with_membership();

notify pgrst, 'reload schema';
