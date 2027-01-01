-- An owner hears in Telegram when a page fails for someone
-- (docs/plans/page-failure-notices.md, SHELL-R69).
--
--   owner_telegram_links.notify_page_failures: whether this person wants these
--     messages, for every club they own. Off until they switch it on in Settings;
--     unlinking deletes the row, so a new link starts off again. The signed-in
--     person changes this one column of their own row and nothing else of it.
--   page_failure_notices: one row for each club, page and business date the owners
--     were told about, so that they are told once; the whole page apart from a part
--     of it, so a small failure never hides a later big one. No person, browser or error.
--   page_failure_telegram_ids(club): who of the club's owners wants them.
--   claim_page_failure_notice(club, page, part, date): true for the one call that is to
--     send the message; deletes rows older than 30 days.
--   release_page_failure_notice(club, page, part, date): nobody got it, so a later
--     failure may try again.
-- The three functions are for the service role only.
--
-- Not destructive: a new column with a default, a new table, policy and functions.
-- DROP POLICY IF EXISTS removes only what this file creates, and the DELETEs in the
-- functions only rows of the new table. Re-runnable.

alter table public.owner_telegram_links
  add column if not exists notify_page_failures boolean not null default false;
comment on column public.owner_telegram_links.notify_page_failures is
  'Whether this person gets a private message when a page fails in a club they own. Off until they switch it on.';

-- Their own row's reading and unlinking are 190's. The grant names the one column:
-- which Telegram account is linked stays with owner_bot_redeem_link_code.
grant update (notify_page_failures) on table public.owner_telegram_links to authenticated;
drop policy if exists owner_telegram_links_own_update on public.owner_telegram_links;
create policy owner_telegram_links_own_update on public.owner_telegram_links for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.page_failure_notices (
  club_id uuid not null references public.clubs(id) on delete cascade,
  page text not null,
  -- The rest of the page worked.
  part boolean not null,
  business_date date not null,
  created_at timestamptz not null default now(),
  primary key (club_id, page, part, business_date),
  -- The path with ids masked, as client_errors keeps it (271).
  constraint page_failure_notices_page check (page ~ '^(/|(/([a-z][a-z-]{0,39}|:id)){1,8})$')
);
create index if not exists page_failure_notices_created on public.page_failure_notices (created_at);
comment on table public.page_failure_notices is
  'Which club''s owners were told of which failed page on which business date, so that they are told once. Kept 30 days.';

alter table public.page_failure_notices enable row level security;
-- No policies: only the functions below write it.
revoke all on table public.page_failure_notices from public, anon, authenticated, service_role;
grant select on table public.page_failure_notices to service_role;

create or replace function public.page_failure_telegram_ids(p_club_id uuid)
returns table(telegram_user_id bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select links.telegram_user_id
  from public.club_memberships memberships
  join public.clubs clubs on clubs.id = memberships.club_id and clubs.is_active
  join public.owner_telegram_links links on links.user_id = memberships.user_id and links.notify_page_failures
  where memberships.club_id = p_club_id and memberships.role = 'owner'
  order by links.telegram_user_id
$$;
revoke all on function public.page_failure_telegram_ids(uuid) from public, anon, authenticated;
grant execute on function public.page_failure_telegram_ids(uuid) to service_role;

create or replace function public.claim_page_failure_notice(p_club_id uuid, p_page text, p_part boolean, p_date date)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  claimed boolean;
begin
  delete from public.page_failure_notices where created_at < now() - interval '30 days';
  -- Of two calls at once the second waits for the first here, and then finds its row.
  insert into public.page_failure_notices (club_id, page, part, business_date)
  values (p_club_id, p_page, p_part, p_date)
  on conflict (club_id, page, part, business_date) do nothing
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
revoke all on function public.claim_page_failure_notice(uuid, text, boolean, date) from public, anon, authenticated;
grant execute on function public.claim_page_failure_notice(uuid, text, boolean, date) to service_role;

create or replace function public.release_page_failure_notice(p_club_id uuid, p_page text, p_part boolean, p_date date)
returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  delete from public.page_failure_notices
  where club_id = p_club_id and page = p_page and part = p_part and business_date = p_date
$$;
revoke all on function public.release_page_failure_notice(uuid, text, boolean, date) from public, anon, authenticated;
grant execute on function public.release_page_failure_notice(uuid, text, boolean, date) to service_role;
