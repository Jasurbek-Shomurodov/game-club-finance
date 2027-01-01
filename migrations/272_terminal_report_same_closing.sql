-- A terminal report cannot be counted twice when one of its numbers was misread
-- (docs/plans/terminal-report-photos.md).
--
-- terminal_report_approve_photo (265) knew a report that is counted already only by
-- its number together with its terminal's number. Read once with a wrong digit in
-- either, the same report passed as another one, and the day had its money twice.
-- It now answers "already_counted" also when another approved photo of the club, not
-- taken back, counts a report that was closed at the same moment:
--   in the same second, whatever the numbers;
--   in the same minute, when the report number is the same: the seconds of a faint
--     slip are misread too, and two terminals with one report number that close in
--     one minute are far less likely than one report read twice.
-- Only closings read with their date are compared. Two terminals that do close in the
-- same second are taken for one report: the second photo is refused, with a message,
-- and its amount is written by maintenance. Refusing is the safe side of the mistake.
-- The bot says the same before it shows its buttons (countedReadingOf in
-- src/lib/calculations/terminalReports.ts), and keeps such a report under the numbers it is
-- counted with, so that terminal_report_leaves_one_out and the withdrawal (265) find it.
--
-- REPLACED, with the same signature, owner, security, search_path, lock timeout, grants,
-- answers and order of locks: terminal_report_approve_photo (265). Nothing else of it changed.
--
-- Not destructive: one function, no row is changed. It can run again. The app deployed
-- before it knows the answer.

create or replace function public.terminal_report_approve_photo(p_photo_id uuid, p_chat_id bigint, p_user_id bigint, p_name text)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  photo_club_id uuid;
  photo_date date;
  photo_status text;
  day record;
begin
  select photo.club_id, photo.business_date into photo_club_id, photo_date
  from public.terminal_report_photos as photo where photo.id = p_photo_id and photo.chat_id = p_chat_id;
  if photo_club_id is null then return 'unknown'; end if;

  -- Everything below sees the approvals that came before this one.
  select * into day from public.terminal_report_lock_day(photo_club_id, photo_date);
  -- The row as well: a denial does not take the club's lock.
  select photo.status into photo_status from public.terminal_report_photos as photo where photo.id = p_photo_id for update;
  if photo_status is null or photo_status = 'unsure' then return 'unknown'; end if;
  if photo_status <> 'read' then return 'already_decided'; end if;

  if exists (
    select 1
    from public.terminal_report_readings as own
    join public.terminal_report_readings as other
      on other.club_id = own.club_id
      and other.photo_id <> own.photo_id
      and other.counted
      and (
        (other.report_number = own.report_number and other.terminal_number is not distinct from own.terminal_number)
        -- With their dates: 2026-01-05T14:03:09, not 14:03:09.
        or (own.closed_at like '%T%' and other.closed_at = own.closed_at)
        or (own.closed_at like '%T%' and other.closed_at like '%T%' and other.report_number = own.report_number
          and left(other.closed_at, 16) = left(own.closed_at, 16))
      )
    join public.terminal_report_photos as other_photo
      on other_photo.id = other.photo_id and other_photo.status = 'approved' and other_photo.withdrawn_at is null
    where own.photo_id = p_photo_id and own.club_id = photo_club_id and own.counted
  ) then
    return 'already_counted';
  end if;
  if public.terminal_report_leaves_one_out(p_photo_id) then return 'needs_reread'; end if;
  if day.is_collected and day.entry_kind in ('report', 'missing') then return 'day_collected'; end if;

  update public.terminal_report_photos
  set status = 'approved', decided_by_telegram_user_id = p_user_id, decided_by_name = p_name, decided_at = now()
  where id = p_photo_id;
  if not day.is_on then return 'approved'; end if;
  if day.entry_id is null then return 'approved_waiting'; end if;
  if day.entry_kind is null or day.entry_kind = 'maintenance' then return 'approved_kept'; end if;
  -- set_terminal_income counts the photos again.
  update public.daily_cash_entries set terminal_kind = 'report', updated_at = now() where id = day.entry_id;
  return 'approved_filled';
end $$;
revoke all on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) to service_role;
