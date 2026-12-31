-- Terminal in Daily Cash from the approved photos of the card terminal's reports
-- (docs/plans/terminal-report-photos.md, slice 3). Nothing is switched on here.
--
-- From a club's start date nobody types Terminal, the owner included: a day's
-- Terminal is the sum of its photos (261) that were approved in the club's
-- Telegram group and not taken back there. A day without one is saved as
-- "missing", which is a 0 that says so, and is filled by a later approval.
--
--   clubs.terminal_reports_from: the business date it starts on. NULL, as for
--     every club after this file, is off: every save and every approval goes as
--     before. Only maintenance may set it (guard_terminal_reports_from), and a
--     change of it is in the club's history.
--   daily_cash_entries.terminal_kind: NULL = typed, as before the start; report;
--     missing; maintenance = written without a signed-in user, and kept through
--     every later approval.
--   terminal_report_photos.withdrawn_*: who took an approved photo back, and
--     when. Its status stays approved; its reports can be counted again.
--   set_terminal_income: the trigger that decides. What it refuses:
--     42501 terminal_from_reports     an amount somebody typed, also by a move
--     42501 terminal_kind_set_by_app  somebody named the kind
--     42501 terminal_reports_off      a kind for a day that is typed
--     23505 terminal_page_outdated    a member's first save that does not say its
--                                     page showed the field, by naming "report"
--     55000 day_collected             the amount would change on a closed day
--   get_terminal_report_day: what a save of the day would get, for the form.
--   terminal_report_withdraw_photo: takes an approved photo back. Anyone in the
--     group may, so it checks no person, and keeps who did. A photo's amount is
--     without the reports that another approved photo had already, so the photos
--     of the same date that leave one to it are taken back with it: a day never
--     stays "report" with a report on its photos that nobody counts.
--   refuse_closing_without_terminal: a day whose Terminal is missing cannot be
--     closed. One trigger and its function; dropping the two undoes the rule.
--     For every club, also one without a start date, closing a day now waits for
--     an edit of that day's entry that is under way, 3 s at most.
--
-- Locks. Every path takes them in this order: the day's entry, the payment
-- counts of the club when its QR is counted, the club's photos, one photo, the
-- club's method balances. A new entry has no row to lock before the photos, so
-- one saved during an approval can still collide with the next save of the same
-- entry; the database ends that within seconds with an error, and nothing is
-- half done. Closing a day of the reports that has no entry yet takes the photos'
-- lock alone, and a first save looks again whether the day was closed once it has
-- that lock, so of the two at the same moment one is refused.
--
-- REPLACED, with the same signature, security, search_path and grants:
--   get_dashboard_bootstrap (243): the club also has terminal_reports_from;
--   terminal_report_approve_photo (261): fills the day it is for. While no club
--     has a start date and no photo was taken back it answers as before, except
--     that it gives up after 3 s of waiting for another save.
-- The clubs' record_activity_audit trigger is created again to watch the date too.
--
-- Not destructive: nullable columns without a default, constraints every
-- existing row meets, new functions and triggers. No row is changed. It can run
-- again. The app deployed before it keeps working: it names none of the columns,
-- and the two functions answer it as they did.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

alter table public.clubs add column if not exists terminal_reports_from date;
alter table public.daily_cash_entries add column if not exists terminal_kind text;
alter table public.terminal_report_photos
  add column if not exists withdrawn_at timestamptz,
  add column if not exists withdrawn_by_telegram_user_id bigint,
  add column if not exists withdrawn_by_name text;

comment on column public.clubs.terminal_reports_from is 'The business date from which Terminal comes from approved report photos; null = off.';
comment on column public.daily_cash_entries.terminal_kind is 'report = the sum of the approved report photos; missing = none was approved, terminal_income is 0; maintenance = written without a user; null = typed.';
comment on column public.terminal_report_photos.withdrawn_at is 'When an approved photo was taken back in the group; it no longer counts.';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.daily_cash_entries'::regclass and conname = 'daily_cash_entries_terminal_kind_check'
  ) then
    alter table public.daily_cash_entries add constraint daily_cash_entries_terminal_kind_check check (
      terminal_kind is null or terminal_kind in ('report', 'maintenance') or (terminal_kind = 'missing' and terminal_income = 0)
    );
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.terminal_report_photos'::regclass and conname = 'terminal_report_photos_withdrawn'
  ) then
    alter table public.terminal_report_photos add constraint terminal_report_photos_withdrawn check (
      (withdrawn_at is null) = (withdrawn_by_telegram_user_id is null)
      and (withdrawn_at is null) = (withdrawn_by_name is null)
      and (withdrawn_at is null or status = 'approved')
    );
  end if;
end;
$$;

-- As guard_qr_income_from (243): a session of a browser user, the owner's too, may not move the date.
create or replace function public.guard_terminal_reports_from()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'The first day of Terminal from reports is set by maintenance.' using errcode = '42501', hint = 'terminal_reports_from_maintenance';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_terminal_reports_from() from public, anon, authenticated, service_role;

drop trigger if exists guard_terminal_reports_from_insert on public.clubs;
create trigger guard_terminal_reports_from_insert before insert on public.clubs
  for each row when (NEW.terminal_reports_from is not null) execute function public.guard_terminal_reports_from();
drop trigger if exists guard_terminal_reports_from_update on public.clubs;
create trigger guard_terminal_reports_from_update before update on public.clubs
  for each row when (NEW.terminal_reports_from is distinct from OLD.terminal_reports_from) execute function public.guard_terminal_reports_from();

-- As in 243, with the date added.
drop trigger if exists record_activity_audit on public.clubs;
create trigger record_activity_audit after update on public.clubs
  for each row execute function public.record_activity_audit(
    'id', 'id', 'name', 'address', 'business_day_start_hour', 'enabled_payment_methods', 'internet_payment_day', 'qr_income_from', 'terminal_reports_from');

-- What the approved photos of a date add up to; null, never 0, when there is none.
create or replace function public.terminal_report_sum(p_club_id uuid, p_date date)
returns numeric language sql stable set search_path = public, pg_temp as $$
  select sum(photos.card_amount) from public.terminal_report_photos photos
  where photos.club_id = p_club_id and photos.business_date = p_date and photos.status = 'approved' and photos.withdrawn_at is null
$$;
revoke all on function public.terminal_report_sum(uuid, date) from public, anon, authenticated, service_role;

-- For the form: {on, amount, photos}. "on" is as the day's entry says, else as a
-- save would make it. "photos" is how many approved photos the amount is of. The
-- photos themselves are the owners' to read (261).
create or replace function public.get_terminal_report_day(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.current_user_can_access_club_feature(p_club_id, 'daily_cash') then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'on', coalesce(
      (select entries.terminal_kind is not null from public.daily_cash_entries entries where entries.club_id = p_club_id and entries.date = p_date),
      (select p_date >= clubs.terminal_reports_from from public.clubs where clubs.id = p_club_id),
      false),
    'amount', public.terminal_report_sum(p_club_id, p_date),
    'photos', (
      select count(*) from public.terminal_report_photos photos
      where photos.club_id = p_club_id and photos.business_date = p_date and photos.status = 'approved' and photos.withdrawn_at is null)
  );
end;
$$;
revoke all on function public.get_terminal_report_day(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.get_terminal_report_day(uuid, date) to authenticated;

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
  if is_moved or (NEW.terminal_income, NEW.terminal_kind) is distinct from (OLD.terminal_income, OLD.terminal_kind) then
    perform public.assert_day_not_collected(NEW.club_id, NEW.date);
  end if;
  return NEW;
end;
$$;
revoke all on function public.set_terminal_income() from public, anon, authenticated, service_role;

-- Its name puts it last: after the triggers that refuse a collected or future day, and after set_qr_income.
drop trigger if exists set_terminal_income on public.daily_cash_entries;
create trigger set_terminal_income before insert or update on public.daily_cash_entries
  for each row execute function public.set_terminal_income();

-- What an approval and a withdrawal lock before they look at a photo, and the
-- day they find. is_on: Terminal of the date comes from the photos, by the
-- club's date or by the entry's own kind. The entry_* are null without an entry.
create or replace function public.terminal_report_lock_day(
  p_club_id uuid, p_date date,
  out is_on boolean, out entry_id uuid, out entry_kind text, out entry_amount numeric, out is_collected boolean
)
language plpgsql volatile set search_path = public, pg_temp as $$
begin
  is_on := coalesce((select p_date >= clubs.terminal_reports_from from public.clubs where clubs.id = p_club_id), false)
    or exists (select 1 from public.daily_cash_entries entries where entries.club_id = p_club_id and entries.date = p_date and entries.terminal_kind is not null);
  if is_on then
    -- In the order of a member's save, which holds the entry before its triggers take the other two.
    perform 1 from public.daily_cash_entries entries where entries.club_id = p_club_id and entries.date = p_date for update;
    if exists (
      select 1 from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date = p_date and entries.qr_kind = 'auto' and entries.qr_income is null
    ) then
      -- set_qr_income tries to count such a day again at every save.
      perform public.lock_payment_day_counts(p_club_id);
    end if;
  end if;

  -- Everything after this sees the approvals and the saves that came before.
  perform pg_advisory_xact_lock(hashtextextended('terminal_report_photos:' || p_club_id::text, 0));

  if is_on then
    -- Again: it may have been saved while this waited for the lock.
    select entries.id, entries.terminal_kind, entries.terminal_income into entry_id, entry_kind, entry_amount
    from public.daily_cash_entries entries where entries.club_id = p_club_id and entries.date = p_date for update;
    is_collected := exists (select 1 from public.daily_cash_collections days where days.club_id = p_club_id and days.date = p_date);
  end if;
end;
$$;
revoke all on function public.terminal_report_lock_day(uuid, date) from public, anon, authenticated, service_role;

-- Whether a report on the photo is in no amount: it was left out because another
-- approved photo had it, and that one no longer counts.
create or replace function public.terminal_report_leaves_one_out(p_photo_id uuid)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.terminal_report_readings own
    where own.photo_id = p_photo_id and not own.counted and not exists (
      select 1 from public.terminal_report_readings other
      join public.terminal_report_photos photos on photos.id = other.photo_id and photos.status = 'approved' and photos.withdrawn_at is null
      where other.club_id = own.club_id and other.report_number = own.report_number
        and other.terminal_number is not distinct from own.terminal_number and other.counted
    )
  )
$$;
revoke all on function public.terminal_report_leaves_one_out(uuid) from public, anon, authenticated, service_role;

-- 261's approval, which now fills the day the photo is for. "already_counted":
-- another approved photo of the club, not taken back, has one of its counted
-- reports. "needs_reread": a report was left out of its amount for a photo that
-- was taken back since, so it has to be read again. "day_collected": the day is
-- closed. None of them changes anything. An approved one answers
--   approved          Terminal of the date is typed, as before
--   approved_waiting  the day is not saved yet: its first save takes the amount
--   approved_kept     the day is saved with an amount the photos do not decide
--   approved_filled   the day's Terminal has the photo now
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
      and other.report_number = own.report_number
      and other.terminal_number is not distinct from own.terminal_number
      and other.photo_id <> own.photo_id
      and other.counted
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

-- Takes an approved photo back: it no longer counts, and its reports may be
-- counted from another one. With it go the approved photos of the same date that
-- had left one of its reports to it, and those that had left one to them. A photo
-- of another date stays: its amount is without that report because the report was
-- another day's. Answers
--   unknown, not_approved  this chat has no such photo, or it is not approved (any more)
--   day_collected          the day is closed
--   money_spent            less Terminal would leave the method below zero, as assert_method_never_negative
--                          (146) refuses it to a member; that one does not look without a user
--   withdrawn              no saved day had it
--   withdrawn_changed      the day has the rest now, or is missing
--   withdrawn_others, withdrawn_others_changed
--                          the same, and other photos were taken back with it
-- The first four change nothing.
create or replace function public.terminal_report_withdraw_photo(p_photo_id uuid, p_chat_id bigint, p_user_id bigint, p_name text)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  photo_club_id uuid;
  photo_date date;
  is_counted boolean;
  day record;
  amount_left numeric;
  has_others boolean := false;
begin
  select photo.club_id, photo.business_date into photo_club_id, photo_date
  from public.terminal_report_photos as photo where photo.id = p_photo_id and photo.chat_id = p_chat_id;
  if photo_club_id is null then return 'unknown'; end if;

  select * into day from public.terminal_report_lock_day(photo_club_id, photo_date);
  select photo.status = 'approved' and photo.withdrawn_at is null into is_counted
  from public.terminal_report_photos as photo where photo.id = p_photo_id for update;
  if is_counted is not true then return 'not_approved'; end if;
  if day.is_collected and day.entry_kind in ('report', 'missing') then return 'day_collected'; end if;

  begin
    update public.terminal_report_photos
    set withdrawn_at = now(), withdrawn_by_telegram_user_id = p_user_id, withdrawn_by_name = p_name
    where id = p_photo_id;
    loop
      update public.terminal_report_photos as photo
      set withdrawn_at = now(), withdrawn_by_telegram_user_id = p_user_id, withdrawn_by_name = p_name
      where photo.club_id = photo_club_id and photo.business_date = photo_date and photo.status = 'approved' and photo.withdrawn_at is null
        and public.terminal_report_leaves_one_out(photo.id);
      exit when not found;
      has_others := true;
    end loop;
    if day.entry_kind is null or day.entry_kind = 'maintenance' then
      return case when has_others then 'withdrawn_others' else 'withdrawn' end;
    end if;

    -- set_terminal_income counts the photos that are left.
    update public.daily_cash_entries as entries set terminal_kind = 'report', updated_at = now()
    where entries.id = day.entry_id returning entries.terminal_income into amount_left;
    if amount_left < day.entry_amount then
      perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || photo_club_id::text, 0));
      if public.method_daily_lowest_balance(photo_club_id, 'terminal', photo_date) < 0 then
        -- A code of its own, so that only this refusal is caught; it takes both updates back.
        raise exception 'The Terminal money of this day was spent.' using errcode = 'TR001';
      end if;
    end if;
  exception when sqlstate 'TR001' then
    return 'money_spent';
  end;
  return case when has_others then 'withdrawn_others_changed' else 'withdrawn_changed' end;
end $$;
revoke all on function public.terminal_report_withdraw_photo(uuid, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.terminal_report_withdraw_photo(uuid, bigint, bigint, text) to service_role;

-- The bot tells the group what an approval or a withdrawal changed from the row
-- that record_entry_audit (111) wrote in the same transaction.
grant select on public.entry_audit_logs to service_role;

-- A day whose Terminal is missing cannot be closed by a member: the photo comes
-- first. A day that is closed already is left to the insert's own conflict. The
-- entry is held, so that an approval, a withdrawal or an edit under way is waited
-- for, and one that comes after finds the day closed. A first save under way has
-- no entry to hold yet; from the club's start date on it holds the photos' lock.
create or replace function public.refuse_closing_without_terminal()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  kind text;
begin
  if auth.uid() is null then return NEW; end if;
  select entries.terminal_kind into kind from public.daily_cash_entries entries
  where entries.club_id = NEW.club_id and entries.date = NEW.date for share;
  if not found and exists (select 1 from public.clubs where clubs.id = NEW.club_id and NEW.date >= clubs.terminal_reports_from) then
    perform pg_advisory_xact_lock(hashtextextended('terminal_report_photos:' || NEW.club_id::text, 0));
    -- Not held: every change of the kind takes the lock too.
    select entries.terminal_kind into kind from public.daily_cash_entries entries
    where entries.club_id = NEW.club_id and entries.date = NEW.date;
  end if;
  if kind = 'missing' and not exists (
    select 1 from public.daily_cash_collections days where days.club_id = NEW.club_id and days.date = NEW.date
  ) then
    raise exception 'Terminal of % is missing: no report of it was approved.', NEW.date using errcode = '55000', hint = 'terminal_missing';
  end if;
  return NEW;
end;
$$;
revoke all on function public.refuse_closing_without_terminal() from public, anon, authenticated, service_role;

drop trigger if exists refuse_closing_without_terminal on public.daily_cash_collections;
create trigger refuse_closing_without_terminal before insert on public.daily_cash_collections
  for each row execute function public.refuse_closing_without_terminal();

-- 243's bootstrap with the club's start date for Terminal added.
create or replace function public.get_dashboard_bootstrap()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required.';
  end if;

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'full_name', profile.full_name,
        'role', profile.role
      )
      from public.profiles profile
      where profile.id = v_user_id
    ),
    'memberships', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'club_id', membership.club_id,
          'user_id', membership.user_id,
          'role', membership.role,
          'feature_access', membership.feature_access,
          'created_at', membership.created_at,
          'updated_at', membership.updated_at,
          'clubs', case when club.id is null then null else jsonb_build_object(
            'id', club.id,
            'name', club.name,
            'address', club.address,
            'logo_url', club.logo_url,
            'business_day_start_hour', club.business_day_start_hour,
            'enabled_payment_methods', club.enabled_payment_methods,
            'qr_income_from', club.qr_income_from,
            'terminal_reports_from', club.terminal_reports_from,
            'is_active', club.is_active,
            'created_at', club.created_at,
            'updated_at', club.updated_at
          ) end
        ) order by membership.created_at
      )
      from public.club_memberships membership
      left join public.clubs club on club.id = membership.club_id
      where membership.user_id = v_user_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_dashboard_bootstrap() from public, anon;
grant execute on function public.get_dashboard_bootstrap() to authenticated;

notify pgrst, 'reload schema';
