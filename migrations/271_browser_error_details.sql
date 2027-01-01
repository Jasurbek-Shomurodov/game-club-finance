-- What failed and whose code it was, in the record of a browser error
-- (docs/plans/isolate-closing-stock-sections.md). An error of 1 January 2027 had none
-- of our scripts in its stack, and the record could not say more.
--
--   client_errors gets three nullable columns (null in the rows of record_client_error):
--     section: the part of the page that failed while the rest of it worked.
--     reason: a fixed code for a browser's own fixed message, never the message.
--     outside: the places in the stack that are not in our files, each a kind, the
--       host of an extension or a site, and the function's name. With frames empty
--       too, the error had no stack to read.
--   record_browser_error: record_client_error (270) with these three. The same rules:
--     signed-in users only, any value not of the expected shape refused (22023), at
--     most 200 rows in any 24 hours together with record_client_error, rows older
--     than 90 days deleted. record_client_error stays for tabs open on the old code.
--
-- Not destructive: new nullable columns and a new function; the only DELETE is the
-- function's own clean-up of client_errors. Re-runnable.

alter table public.client_errors
  add column if not exists section text,
  add column if not exists reason text,
  add column if not exists outside text[];

-- The shapes and lists are those of src/lib/clientErrors.ts; change them together.
create or replace function public.record_browser_error(
  p_source text,
  p_page text,
  p_name text,
  p_digest text,
  p_chunk text,
  p_frames text[],
  p_browser text,
  p_section text,
  p_reason text,
  p_outside text[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c_extension_id constant text := '([a-p]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})';
  c_host constant text := '[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63}){0,8}';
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
    or p_section not in ('figures', 'glance', 'cards', 'table', 'ingredients', 'bulk_update', 'product', 'write_off', 'write_off_details', 'confirm')
    or p_reason not in ('stack_overflow', 'invalid_date', 'invalid_time_zone', 'invalid_locale', 'invalid_array_length', 'invalid_string_length', 'invalid_digits', 'out_of_memory', 'dom_node_missing')
    or p_outside is null
    or cardinality(p_outside) > 10
    or coalesce(array_ndims(p_outside), 1) <> 1
    or exists (
      select 1 from unnest(p_outside) as place
      where coalesce(place, '') !~ ('^(inline|native|extension( ' || c_extension_id || ')?|other_site( ' || c_host || ')?)( [A-Za-z_$][A-Za-z0-9_$]{0,39}\(\))?$')
    )
  then
    raise exception 'Not a client error record.'
      using errcode = '22023';
  end if;

  -- One at a time with record_client_error too, so that the shared count below is exact.
  perform pg_advisory_xact_lock(hashtextextended('client_errors', 0));
  delete from public.client_errors where created_at < now() - interval '90 days';
  if (select count(*) from public.client_errors where created_at > now() - interval '24 hours') >= 200 then
    return;
  end if;

  insert into public.client_errors (source, page, name, digest, chunk, frames, browser, section, reason, outside)
  values (p_source, p_page, p_name, p_digest, p_chunk, p_frames, p_browser, p_section, p_reason, p_outside);
end;
$$;

comment on table public.client_errors is
  'Errors in the admin app''s browsers: where, which kind, our own script lines, whose other code was running and the browser; never a message, a person, a club or an amount. Kept 90 days, at most 200 in 24 hours (270, 271).';
comment on column public.client_errors.outside is
  'Places in the stack outside our files: extension, other_site, inline or native, with a host and a function name when known. Empty together with frames: no readable stack. Null: recorded by record_client_error (271).';
comment on function public.record_browser_error(text, text, text, text, text, text[], text, text, text, text[]) is
  'Records one error of the admin app''s browser in client_errors with the section, the reason and the outside code, refusing any value that is not of the expected shape (271).';

revoke all on function public.record_browser_error(text, text, text, text, text, text[], text, text, text, text[])
  from public, anon, service_role;
grant execute on function public.record_browser_error(text, text, text, text, text, text[], text, text, text, text[])
  to authenticated;
