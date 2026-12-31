-- Photos of card terminal reports (docs/plans/terminal-report-photos.md, slice
-- 2): a photo sent to a club's own Telegram group with /terminal <date>, the
-- figures the payments bot read from it, and who approved or denied them there.
-- For checking only: nothing here is income, a till or any other ledger, and
-- Daily Cash does not read it.
--
--   terminal_report_photos: one row per Telegram message, so a message Telegram
--     sends again is not read twice. It is inserted before the photo is read
--     (unsure, not_finished), then becomes "read" with an amount that waits for
--     a person, or stays "unsure" with the reason. A press of the bot's button
--     makes a "read" one approved or denied, once. Only a report whose shift is
--     closed is ever counted: an open one (shift_open) leaves the photo unsure.
--   terminal_report_readings: one row per report on the photo. "counted" is
--     whether the photo's amount has it: false for a report an approved photo
--     had already, and for every report of an unsure photo.
--   terminal_report_approve_photo: the approval, one at a time per club, so that
--     two photos of one report approved at the same moment do not both count.
--
-- The picture itself is not stored, nor the seller's name on it.
--
-- Read by the owners of the row's club. Written only by the payments bot's
-- webhook under the service role, which cannot delete a row or change a reading.
--
-- Non-destructive: new tables, indexes, policies and a function only. The DROP POLICY IF
-- EXISTS statements remove only what this file creates, so it can run again.

create table if not exists public.terminal_report_photos (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  chat_id bigint not null,
  message_id bigint not null,
  sender_telegram_user_id bigint not null,
  -- The date of the caption, or the club's business date when it had none.
  business_date date not null,
  status text not null,
  unsure_reason text,
  -- Card sales minus card returns of the counted reports, whole UZS.
  card_amount bigint,
  model text,
  -- The bot's message with the buttons.
  reply_message_id bigint,
  decided_by_telegram_user_id bigint,
  decided_by_name text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint terminal_report_photos_once unique (chat_id, message_id),
  constraint terminal_report_photos_status check (status in ('read', 'unsure', 'approved', 'denied')),
  constraint terminal_report_photos_amount check (card_amount >= 0),
  constraint terminal_report_photos_amount_known check ((status = 'unsure') = (card_amount is null)),
  constraint terminal_report_photos_reason check ((status = 'unsure') = (unsure_reason is not null)),
  constraint terminal_report_photos_decided check (
    (status in ('approved', 'denied')) = (decided_at is not null)
    and (decided_at is null) = (decided_by_telegram_user_id is null)
    and (decided_at is null) = (decided_by_name is null)
  )
);
create index if not exists terminal_report_photos_club_date on public.terminal_report_photos (club_id, business_date);
-- How many photos a club sent in the current business day.
create index if not exists terminal_report_photos_club_created on public.terminal_report_photos (club_id, created_at);

create table if not exists public.terminal_report_readings (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.terminal_report_photos(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade,
  terminal_number text,
  report_number integer not null,
  kind text,
  -- As on the screen: 2026-01-05T14:03:09, or 14:03:09 when it shows no date.
  opened_at text,
  closed_at text,
  card_sales bigint,
  card_returns bigint,
  cash_sales bigint,
  cash_returns bigint,
  -- Cash and card together.
  total_received bigint,
  -- Lifetime counters of the terminal at the end of the report.
  gross_cash bigint,
  gross_card bigint,
  -- The report's card money; null when its figures do not give it for certain.
  card_amount bigint,
  counted boolean not null,
  created_at timestamptz not null default now(),
  constraint terminal_report_readings_number check (report_number > 0),
  constraint terminal_report_readings_kind check (kind in ('x', 'z')),
  constraint terminal_report_readings_amounts check (
    card_sales >= 0 and card_returns >= 0 and cash_sales >= 0 and cash_returns >= 0
    and total_received >= 0 and gross_cash >= 0 and gross_card >= 0 and card_amount >= 0
  ),
  constraint terminal_report_readings_counted check (not counted or card_amount is not null)
);
create index if not exists terminal_report_readings_club_report on public.terminal_report_readings (club_id, report_number);
create index if not exists terminal_report_readings_photo on public.terminal_report_readings (photo_id);

alter table public.terminal_report_photos enable row level security;
alter table public.terminal_report_readings enable row level security;

-- service_role is revoked too (Supabase grants it everything on a new table).
revoke all on table public.terminal_report_photos from public, anon, authenticated, service_role;
revoke all on table public.terminal_report_readings from public, anon, authenticated, service_role;
grant select on table public.terminal_report_photos to authenticated;
grant select on table public.terminal_report_readings to authenticated;
grant select, insert, update on table public.terminal_report_photos to service_role;
grant select, insert on table public.terminal_report_readings to service_role;

drop policy if exists terminal_report_photos_owner_read on public.terminal_report_photos;
create policy terminal_report_photos_owner_read on public.terminal_report_photos for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));
drop policy if exists terminal_report_readings_owner_read on public.terminal_report_readings;
create policy terminal_report_readings_owner_read on public.terminal_report_readings for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));

-- Approves a photo that waits in this chat. "already_counted": another approved
-- photo of the club has one of its counted reports, so nothing changes.
create or replace function public.terminal_report_approve_photo(p_photo_id uuid, p_chat_id bigint, p_user_id bigint, p_name text)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  photo_club_id uuid;
  photo_status text;
begin
  select photo.club_id into photo_club_id
  from public.terminal_report_photos as photo where photo.id = p_photo_id and photo.chat_id = p_chat_id;
  if photo_club_id is null then return 'unknown'; end if;

  -- Everything below sees the approvals that came before this one.
  perform pg_advisory_xact_lock(hashtextextended('terminal_report_photos:' || photo_club_id::text, 0));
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
    join public.terminal_report_photos as other_photo on other_photo.id = other.photo_id and other_photo.status = 'approved'
    where own.photo_id = p_photo_id and own.club_id = photo_club_id and own.counted
  ) then
    return 'already_counted';
  end if;

  update public.terminal_report_photos
  set status = 'approved', decided_by_telegram_user_id = p_user_id, decided_by_name = p_name, decided_at = now()
  where id = p_photo_id;
  return 'approved';
end $$;
revoke all on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.terminal_report_approve_photo(uuid, bigint, bigint, text) to service_role;
