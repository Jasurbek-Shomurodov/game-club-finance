-- Errors in the admin app's browsers (docs/plans/contain-failed-charts.md): a page
-- that showed the error card, or a chart whose file did not load. Until now nothing
-- recorded them.
--
--   client_errors: where (page path with ids masked), what (the error's class name,
--     Next.js's digest, our own script files with line and column) and in which
--     browser. Never the error's message, a query string, a person, a club or
--     anything typed: the app does not send them and no column holds them.
--     No browser reads or writes the table: no policies, no grants.
--   record_client_error: the only way in, for signed-in users. It refuses any value
--     that is not of the expected shape (22023), keeps at most 200 rows in any 24
--     hours for the whole app (further ones are dropped without an error) and
--     deletes rows older than 90 days.
--
-- Not destructive: a new table and a new function; the only DELETE is the function's
-- own clean-up of client_errors. Re-runnable.

create table if not exists public.client_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null,
  page text not null,
  name text not null,
  digest text,
  chunk text,
  frames text[] not null default '{}',
  browser text not null,
  constraint client_errors_source check (source in ('page', 'chart'))
);
create index if not exists client_errors_created on public.client_errors (created_at);

alter table public.client_errors enable row level security;
-- service_role is revoked too (Supabase grants it everything on a new table).
revoke all on table public.client_errors from public, anon, authenticated, service_role;
grant select on table public.client_errors to service_role;

-- The shapes are those src/lib/clientErrors.ts builds; change them together.
create or replace function public.record_client_error(
  p_source text,
  p_page text,
  p_name text,
  p_digest text,
  p_chunk text,
  p_frames text[],
  p_browser text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c_script constant text := '[A-Za-z0-9_-]{1,60}[.-][0-9a-f]{16}\.js';
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;

  if coalesce(p_source, '') not in ('page', 'chart')
    or coalesce(p_page, '') !~ '^(/|(/([a-z][a-z-]{0,39}|:id)){1,8})$'
    or coalesce(p_name, '') !~ '^[A-Za-z]{1,60}$'
    or p_digest !~ '^[0-9]{1,20}(@E[0-9]{1,6})?$'
    or p_chunk !~ ('^' || c_script || '$')
    or p_frames is null
    or cardinality(p_frames) > 10
    or coalesce(array_ndims(p_frames), 1) <> 1
    or exists (
      select 1 from unnest(p_frames) as frame
      where coalesce(frame, '') !~ ('^' || c_script || ':[0-9]{1,7}:[0-9]{1,7}$')
    )
    or coalesce(p_browser, '') !~ '^(Chrome|Edge|Firefox|Opera|Safari|Samsung Internet|Yandex|Other)( [0-9]{1,4})?, (Android|ChromeOS|iOS|Linux|macOS|Windows|Other)$'
  then
    raise exception 'Not a client error record.'
      using errcode = '22023';
  end if;

  -- One at a time, so that the count below is exact.
  perform pg_advisory_xact_lock(hashtextextended('client_errors', 0));
  delete from public.client_errors where created_at < now() - interval '90 days';
  if (select count(*) from public.client_errors where created_at > now() - interval '24 hours') >= 200 then
    return;
  end if;

  insert into public.client_errors (source, page, name, digest, chunk, frames, browser)
  values (p_source, p_page, p_name, p_digest, p_chunk, p_frames, p_browser);
end;
$$;

comment on table public.client_errors is
  'Errors in the admin app''s browsers: where, which kind, our own script lines and the browser; never a message, a person, a club or an amount. Kept 90 days, at most 200 in 24 hours (270).';
comment on function public.record_client_error(text, text, text, text, text, text[], text) is
  'Records one error of the admin app''s browser in client_errors, refusing any value that is not of the expected shape (270).';

revoke all on function public.record_client_error(text, text, text, text, text, text[], text)
  from public, anon, service_role;
grant execute on function public.record_client_error(text, text, text, text, text, text[], text)
  to authenticated;
