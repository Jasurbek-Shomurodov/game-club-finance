-- A day without an approved terminal report can be closed: its Terminal counts as
-- 0, and a photo approved later still fills it (the owner, 1 January 2027: "If the
-- terminal is not entered but admins closed the day save the terminal as 0";
-- docs/plans/terminal-report-photos.md). Replaces the rule of 265 that such a day
-- cannot be closed.
--
-- The saved day keeps its shape: terminal_kind 'missing' with terminal_income 0, so
-- a 0 that only means "no report" is still told from a report of 0. No row changes.
--
-- REPLACED, each with the same signature, owner, security, search_path, lock timeout and grants:
--   refuse_closing_without_terminal (265): refuses nothing any more; it only takes
--     the locks that keep a first save, an approval and a closing apart.
--   terminal_report_approve_photo (272): a closed day whose Terminal is missing is
--     filled and answers "approved_filled_closed". A closed day that has a report
--     answers "day_collected" as before, and so does every withdrawal (265).
--   set_terminal_income (265): does not refuse that one change.
-- The daily_cash_entries triggers lock_collected_day and set_qr_income are defined
-- again under their names: the first runs prevent_collected_entry_changes, which
-- is 097's function but for that one change; the second passes over it, as a QR
-- amount that was not counted stays so on a closed day.
-- NEW: terminal_report_fills_closed_day, which says what that one change is, and
-- prevent_collected_entry_changes. 097's function stays for the other ledgers.
--
-- The late amount only adds money. It is in that day's Terminal till, not collected:
-- the owner collects it for the day on Reports, and closing another day leaves it.
--
-- Not destructive: functions and triggers, nothing is dropped, no row is changed. It
-- can run again. The app deployed before it keeps the Close button of such a day
-- shut, and takes the new answer of an approval for one that changed the day.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- The name is of 265, when a day without Terminal was refused here. What is left are
-- its locks, and they are needed: the entry is held, so that an approval, a
-- withdrawal or an edit under way is waited for, and one that comes after finds
-- the day closed. A first save under way has no entry to hold yet; from the club's
-- start date on it holds the photos' lock, and looks again whether the day was closed
-- once it has it (set_terminal_income).
create or replace function public.refuse_closing_without_terminal()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
begin
  if auth.uid() is null then return NEW; end if;
  perform 1 from public.daily_cash_entries entries
  where entries.club_id = NEW.club_id and entries.date = NEW.date for share;
  if not found and exists (select 1 from public.clubs where clubs.id = NEW.club_id and NEW.date >= clubs.terminal_reports_from) then
    perform pg_advisory_xact_lock(hashtextextended('terminal_report_photos:' || NEW.club_id::text, 0));
  end if;
  return NEW;
end;
$$;
revoke all on function public.refuse_closing_without_terminal() from public, anon, authenticated, service_role;

-- The only change of a closed day's entry that is let through: an approval gives a
-- day without a report its Terminal. The setting holds the entry's id, is set by
-- terminal_report_approve_photo alone, for its one update, and no signed-in user
-- passes even then. Everything else of the row, its club and date too, is as it was.
create or replace function public.terminal_report_fills_closed_day(p_before public.daily_cash_entries, p_after public.daily_cash_entries)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    auth.uid() is null
    and current_setting('app.terminal_report_closed_day', true) = p_before.id::text
    and p_before.terminal_kind = 'missing' and p_after.terminal_kind = 'report'
    and p_after.terminal_income >= p_before.terminal_income
    and to_jsonb(p_after) - array['terminal_income', 'terminal_kind', 'updated_at']
      = to_jsonb(p_before) - array['terminal_income', 'terminal_kind', 'updated_at'],
    false)
$$;
revoke all on function public.terminal_report_fills_closed_day(public.daily_cash_entries, public.daily_cash_entries) from public, anon, authenticated, service_role;

-- 097's prevent_collected_day_changes for daily_cash_entries, as 199 has one for expenses.
create or replace function public.prevent_collected_entry_changes()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    -- Saving or clearing the club group's Telegram message is bookkeeping, not money.
    if (to_jsonb(NEW) - array['telegram_chat_id', 'telegram_message_id', 'updated_at'])
      = (to_jsonb(OLD) - array['telegram_chat_id', 'telegram_message_id', 'updated_at']) then
      return NEW;
    end if;
    -- An amount named here would not be the photos': set_terminal_income takes theirs, and looks at the whole change again.
    if NEW.terminal_income = OLD.terminal_income and public.terminal_report_fills_closed_day(OLD, NEW) then
      return NEW;
    end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    -- Deleting a whole club takes its closed days with it.
    if tg_op = 'DELETE' and not exists (select 1 from public.clubs where id = OLD.club_id) then
      return OLD;
    end if;
    perform public.assert_day_not_collected(OLD.club_id, OLD.date);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.assert_day_not_collected(NEW.club_id, NEW.date);
    return NEW;
  end if;
  return OLD;
end;
$$;
revoke all on function public.prevent_collected_entry_changes() from public, anon, authenticated, service_role;

create or replace trigger lock_collected_day before insert or update or delete on public.daily_cash_entries
  for each row execute function public.prevent_collected_entry_changes();

-- It would count a QR amount that could not be counted before, and a closed day's stays as it is.
create or replace trigger set_qr_income before insert or update on public.daily_cash_entries
  for each row when (current_setting('app.terminal_report_closed_day', true) is distinct from NEW.id::text)
  execute function public.set_qr_income();

-- As in 265, but for the last check: an approval may fill a closed day without a report.
-- Decides the kind of a day's Terminal when its entry is first saved or moved,
-- and takes the amount from the approved photos at every save of such a day.
create or replace function public.set_terminal_income()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  -- OLD is all null in an insert.
  is_user constant boolean := auth.uid() is not null;
  is_moved constant boolean := tg_op = 'INSERT' or (NEW.club_id, NEW.date) is distinct from (OLD.club_id, OLD.date);
  is_kind_named constant boolean := NEW.terminal_kind is distinct from OLD.terminal_kind;
  -- An amount this save gives, or one typed on another day that it brings here.
  is_typed constant boolean := case
    when tg_op = 'INSERT' then NEW.terminal_income is distinct from 0
    else NEW.terminal_income is distinct from OLD.terminal_income
      or (is_moved and OLD.terminal_kind is null and NEW.terminal_income is distinct from 0)
  end;
  is_on boolean := OLD.terminal_kind is not null;
  total numeric;
begin
  if is_moved then
    is_on := coalesce((select NEW.date >= clubs.terminal_reports_from from public.clubs where clubs.id = NEW.club_id), false);
  end if;

  if not is_on then
    if is_kind_named then
      raise exception 'Terminal of this day is typed.' using errcode = '42501', hint = 'terminal_reports_off';
    end if;
    -- An amount of the reports would become one that anybody may change.
    if is_user and OLD.terminal_kind is not null then
      raise exception 'Terminal of this day comes from the approved reports.' using errcode = '42501', hint = 'terminal_from_reports';
    end if;
    NEW.terminal_kind := null;
    return NEW;
  end if;

  if not is_user and (is_typed or NEW.terminal_kind is not distinct from 'maintenance') then
    NEW.terminal_kind := 'maintenance';
    return NEW;
  end if;

  -- "report" is all that may be named: by a first save, to say that its page showed the field, and without a user, to count again.
  if is_kind_named and (NEW.terminal_kind is distinct from 'report' or (is_user and tg_op = 'UPDATE')) then
    raise exception 'Where Terminal comes from is set by the app.' using errcode = '42501', hint = 'terminal_kind_set_by_app';
  end if;
  -- The code is that of an entry that exists already, which older pages answer with "Refresh the page" (248).
  if tg_op = 'INSERT' and is_user and NEW.terminal_kind is null then
    raise exception 'This page is out of date: Terminal comes from the approved reports. Reload the page.' using errcode = '23505', hint = 'terminal_page_outdated';
  end if;
  if is_typed then
    raise exception 'Terminal of this day comes from the approved reports and cannot be typed.' using errcode = '42501', hint = 'terminal_from_reports';
  end if;
  if not is_moved and NEW.terminal_kind = 'maintenance' then
    return NEW;
  end if;

  -- The approvals' lock (261): one that is under way is either in the sum, or finds this entry and fills it.
  perform pg_advisory_xact_lock(hashtextextended('terminal_report_photos:' || NEW.club_id::text, 0));
  total := public.terminal_report_sum(NEW.club_id, NEW.date);
  NEW.terminal_income := coalesce(total, 0);
  NEW.terminal_kind := case when total is null then 'missing' else 'report' end;
  -- lock_collected_day looked before this change was made, and before a closing that was waited for.
  if (is_moved or (NEW.terminal_income, NEW.terminal_kind) is distinct from (OLD.terminal_income, OLD.terminal_kind))
    and not (tg_op = 'UPDATE' and public.terminal_report_fills_closed_day(OLD, NEW)) then
    perform public.assert_day_not_collected(NEW.club_id, NEW.date);
  end if;
  return NEW;
end;
$$;
revoke all on function public.set_terminal_income() from public, anon, authenticated, service_role;

-- 272's approval. It answers what 265 lists, and
--   approved_filled_closed  the day was closed without a report; its Terminal has the photo now, and is not collected
-- "day_collected" is left for a closed day that has a report already: the owner reopens it.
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
  if day.is_collected and day.entry_kind = 'report' then return 'day_collected'; end if;

  update public.terminal_report_photos
  set status = 'approved', decided_by_telegram_user_id = p_user_id, decided_by_name = p_name, decided_at = now()
  where id = p_photo_id;
  if not day.is_on then return 'approved'; end if;
  if day.entry_id is null then return 'approved_waiting'; end if;
  if day.entry_kind is null or day.entry_kind = 'maintenance' then return 'approved_kept'; end if;
  -- set_terminal_income counts the photos again.
  if not day.is_collected then
    update public.daily_cash_entries set terminal_kind = 'report', updated_at = now() where id = day.entry_id;
    return 'approved_filled';
  end if;
  -- Closed without a report: the lock opens for this one update (terminal_report_fills_closed_day).
  begin
    perform pg_catalog.set_config('app.terminal_report_closed_day', day.entry_id::text, true);
    -- Not now(), which may be before a closing that was waited for: the 08:00 report tells a late amount by a change after the closing.
    update public.daily_cash_entries set terminal_kind = 'report', updated_at = clock_timestamp() where id = day.entry_id;
    perform pg_catalog.set_config('app.terminal_report_closed_day', '', true);
  exception when others then
    perform pg_catalog.set_config('app.terminal_report_closed_day', '', true);
    raise;
  end;
  return 'approved_filled_closed';
end $$;
revoke all on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) to service_role;
