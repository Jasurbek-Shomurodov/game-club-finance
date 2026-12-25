-- Online payments: one boundary per club and day (docs/plans/click-payments-bot.md,
-- slice 2). A day's online payments run from the close of the day before it to
-- its own close, also when that is after the club's start hour the next morning.
-- A day is closed
--   1. where the next day's saved count began, else where its own saved count
--      ended (the Посчитать button on Daily Cash);
--   2. else when its cash entry was first saved (created_at, which edits and a
--      changed date keep: 084), if that is a believable close: after the day's
--      normal start, at most 12 hours after its cutoff, and at least an hour
--      from the closes of the days beside it;
--   3. else at its normal cutoff, the club's start hour on the next day.
-- So a payment is in exactly one day, and what is in a saved count is never in
-- another day, whatever is counted, deleted, moved or saved again.
-- For checking only: nothing here is income or any other ledger, and nothing
-- here ever writes an entry's amounts.
--
--   payment_day_counts: one row per count. saved_at is null until an entry is
--     saved with it; at most one saved count per club and date.
--   daily_cash_entries.payment_count_id: the count the last save named. It only
--     names: what ends the day is its saved count, not this column. Null, and
--     absent from the write, for every save without a count. No foreign key: a
--     removed count must never touch an entry, which could be on a closed day.
--   payment_day_start, _reaches, _limit, _counted_end, _first_save, _end and
--     _count_fits: that rule in SQL; the app's is calculations/paymentDays.ts.
--   record_payment_day_count: keeps a count, not saved yet (service role).
--   use_payment_day_count: a save that names a count makes it the day's saved
--     one, in the save's own transaction, and is refused (hint
--     payment_count_invalid) when the count is not this club's, this date's and
--     unsaved, or when a neighbouring day was saved or deleted meanwhile and
--     the count no longer begins and ends where the day does. A save that names
--     none does not run it. Deleting an entry, or moving it to another date,
--     removes the saved count of the date it leaves: a day without an entry
--     has no count of its own.
--   forget_payment_count: a save that changes the Terminal amount and names no
--     count makes the entry name none any more: what the new amount holds of the
--     online payments is not known. The day still ends at its saved count. A
--     save sent again with the count the entry already names, but another
--     amount, looks the same here and loses the name too: the next count then
--     offers no sum, and nothing else changes.
--   Making a count and saving with one take one lock per club, so two
--   neighbouring days saved at the same time cannot both have a payment. Every
--   other save, and a delete or a move without a new count, takes no lock and is
--   never refused: it can move where a date ends, but never where the next
--   date's saved count began. A count that is not saved yet and no longer begins
--   there is refused when it is saved.
--
-- Non-destructive: a new table, a new nullable column, new functions, triggers
-- and a policy. The DROP POLICY / DROP TRIGGER IF EXISTS statements remove only
-- what this file creates, so it can run again. The DELETEs inside the trigger
-- function touch only the table created here.

create table if not exists public.payment_day_counts (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  -- The business date.
  date date not null,
  -- The payments counted: from the previous day's end on, and before counted_until.
  counted_from timestamptz not null,
  counted_until timestamptz not null,
  -- [{name, count, total}] per source, those without payments too.
  services jsonb not null,
  total numeric(14,2) not null,
  counted_by uuid references auth.users(id) on delete set null,
  counted_at timestamptz not null default now(),
  saved_at timestamptz,
  constraint payment_day_counts_services check (jsonb_typeof(services) = 'array'),
  constraint payment_day_counts_total check (total > 0),
  constraint payment_day_counts_range check (counted_from < counted_until)
);
create unique index if not exists payment_day_counts_saved on public.payment_day_counts (club_id, date) where saved_at is not null;
create index if not exists payment_day_counts_club_date on public.payment_day_counts (club_id, date);
create index if not exists payment_day_counts_counted_by on public.payment_day_counts (counted_by);

alter table public.payment_day_counts enable row level security;
-- service_role is revoked too: it reads the table and writes only through the function.
revoke all on table public.payment_day_counts from public, anon, authenticated, service_role;
grant select on table public.payment_day_counts to authenticated, service_role;
drop policy if exists payment_day_counts_owner_read on public.payment_day_counts;
create policy payment_day_counts_owner_read on public.payment_day_counts for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));

alter table public.daily_cash_entries add column if not exists payment_count_id uuid;

-- One count is recorded or saved at a time per club. Internal: only the functions below call it.
create or replace function public.lock_payment_day_counts(p_club_id uuid)
returns void language sql volatile set search_path = public, pg_temp as $$
  select pg_advisory_xact_lock(hashtextextended('payment_day_counts:' || p_club_id::text, 0))
$$;
revoke all on function public.lock_payment_day_counts(uuid) from public, anon, authenticated, service_role;

-- A business date's first moment by the club's start hour, which is also the
-- cutoff of the date before it. Internal, like the next three.
create or replace function public.payment_day_start(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select (p_date::timestamp + make_interval(hours => clubs.business_day_start_hour::int)) at time zone 'Asia/Tashkent'
  from public.clubs where clubs.id = p_club_id
$$;
revoke all on function public.payment_day_start(uuid, date) from public, anon, authenticated, service_role;

-- Whether the date can have been closed at this moment. A later one is an entry
-- made afterwards; one outside the date also comes of a changed start hour.
create or replace function public.payment_day_reaches(p_club_id uuid, p_date date, p_at timestamptz)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select p_at > public.payment_day_start(p_club_id, p_date)
    and p_at <= public.payment_day_start(p_club_id, p_date + 1) + interval '12 hours'
$$;
revoke all on function public.payment_day_reaches(uuid, date, timestamptz) from public, anon, authenticated, service_role;

-- Where the saved count of the next date began, which the date cannot pass;
-- null without one.
create or replace function public.payment_day_limit(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select counts.counted_from from public.payment_day_counts counts
  where counts.club_id = p_club_id and counts.date = p_date + 1 and counts.saved_at is not null
    and public.payment_day_reaches(p_club_id, p_date, counts.counted_from)
$$;
revoke all on function public.payment_day_limit(uuid, date) from public, anon, authenticated, service_role;

-- Where the date ends by a saved count, the next date's first; null without one.
create or replace function public.payment_day_counted_end(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    public.payment_day_limit(p_club_id, p_date),
    (select counts.counted_until from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date = p_date and counts.saved_at is not null
        and public.payment_day_reaches(p_club_id, p_date, counts.counted_until)))
$$;
revoke all on function public.payment_day_counted_end(uuid, date) from public, anon, authenticated, service_role;

-- When the date's entry was first saved, if the date can have been closed then.
-- In milliseconds, as the app reads it: a count has to begin exactly there.
create or replace function public.payment_day_first_save(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select date_trunc('milliseconds', entries.created_at) from public.daily_cash_entries entries
  where entries.club_id = p_club_id and entries.date = p_date
    and public.payment_day_reaches(p_club_id, p_date, date_trunc('milliseconds', entries.created_at))
$$;
revoke all on function public.payment_day_first_save(uuid, date) from public, anon, authenticated, service_role;

-- Where a date's online payments end. A first save nearer than an hour to the
-- close of a date beside it is not believed: the two were entered together.
-- p_next_save false leaves out when the next date was first saved.
create or replace function public.payment_day_end(p_club_id uuid, p_date date, p_next_save boolean default true)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    public.payment_day_counted_end(p_club_id, p_date),
    case when (beside.before is null or beside.before + interval '1 hour' <= beside.saved)
      and (beside.after is null or beside.saved + interval '1 hour' <= beside.after) then beside.saved end,
    public.payment_day_start(p_club_id, p_date + 1))
  from (select
    public.payment_day_first_save(p_club_id, p_date) as saved,
    coalesce(public.payment_day_counted_end(p_club_id, p_date - 1), public.payment_day_first_save(p_club_id, p_date - 1)) as before,
    coalesce(public.payment_day_counted_end(p_club_id, p_date + 1), case when p_next_save then public.payment_day_first_save(p_club_id, p_date + 1) end) as after
  ) as beside
$$;
revoke all on function public.payment_day_end(uuid, date, boolean) from public, anon, authenticated, service_role;

-- Whether a count of the date still begins and ends where it may: from the end
-- of the date before it, up to a moment the date can be closed at, and exactly
-- to where the next date's saved count began, when there is one. It never has a
-- moment that another date's saved count has. When the date itself was first
-- saved plays no part: that may be the save being checked.
create or replace function public.payment_day_count_fits(p_club_id uuid, p_date date, p_from timestamptz, p_until timestamptz)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    p_from = public.payment_day_end(p_club_id, p_date - 1, false)
    and public.payment_day_reaches(p_club_id, p_date, p_until)
    and p_until = coalesce(public.payment_day_limit(p_club_id, p_date), p_until)
    and not exists (
      select 1 from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date <> p_date and counts.saved_at is not null
        and counts.counted_from < p_until and counts.counted_until > p_from
    ), false)
$$;
revoke all on function public.payment_day_count_fits(uuid, date, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- The totals come from the app's one use case, which counted from
-- p_counted_from up to p_counted_until. Both have to fit the date, and the
-- end must not be in the future (a minute for the clocks to differ).
create or replace function public.record_payment_day_count(
  p_club_id uuid, p_date date, p_counted_from timestamptz, p_counted_until timestamptz, p_services jsonb, p_total numeric, p_counted_by uuid
)
returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  new_id uuid;
begin
  perform public.lock_payment_day_counts(p_club_id);
  if p_counted_until > now() + interval '1 minute'
    or not public.payment_day_count_fits(p_club_id, p_date, p_counted_from, p_counted_until) then
    raise exception 'The payments were not counted inside this business date.' using errcode = '22023';
  end if;
  insert into public.payment_day_counts (club_id, date, counted_from, counted_until, services, total, counted_by)
  values (p_club_id, p_date, p_counted_from, p_counted_until, p_services, p_total, p_counted_by)
  returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.record_payment_day_count(uuid, date, timestamptz, timestamptz, jsonb, numeric, uuid) from public, anon, authenticated;
grant execute on function public.record_payment_day_count(uuid, date, timestamptz, timestamptz, jsonb, numeric, uuid) to service_role;

create or replace function public.use_payment_day_count()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    delete from public.payment_day_counts counts
    where counts.club_id = OLD.club_id and counts.date = OLD.date and counts.saved_at is not null;
    return null;
  end if;

  if tg_op = 'UPDATE' then
    if (NEW.club_id, NEW.date) is distinct from (OLD.club_id, OLD.date) then
      -- The date it leaves has no entry any more, so no early end either.
      delete from public.payment_day_counts counts
      where counts.club_id = OLD.club_id and counts.date = OLD.date and counts.saved_at is not null;
    end if;
    -- Moved with the count it already had, which was the old date's.
    if NEW.payment_count_id is null or NEW.payment_count_id is not distinct from OLD.payment_count_id then
      return null;
    end if;
  end if;

  perform public.lock_payment_day_counts(NEW.club_id);
  perform 1 from public.payment_day_counts counts
  where counts.id = NEW.payment_count_id and counts.club_id = NEW.club_id and counts.date = NEW.date and counts.saved_at is null
    and public.payment_day_count_fits(counts.club_id, counts.date, counts.counted_from, counts.counted_until)
  for update;
  if not found then
    raise exception 'This count of the online payments cannot be used for this entry.'
      using errcode = '22023', hint = 'payment_count_invalid';
  end if;
  -- One saved count per day: an earlier one gives way.
  delete from public.payment_day_counts counts
  where counts.club_id = NEW.club_id and counts.date = NEW.date and counts.saved_at is not null;
  update public.payment_day_counts counts set saved_at = now() where counts.id = NEW.payment_count_id;
  return null;
end;
$$;
revoke all on function public.use_payment_day_count() from public, anon, authenticated, service_role;

-- Only this one assignment, so it cannot fail the save.
create or replace function public.forget_payment_count()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  NEW.payment_count_id := null;
  return NEW;
end;
$$;
revoke all on function public.forget_payment_count() from public, anon, authenticated, service_role;
drop trigger if exists forget_payment_count on public.daily_cash_entries;
create trigger forget_payment_count before update on public.daily_cash_entries
  for each row when (
    NEW.terminal_income is distinct from OLD.terminal_income
    and NEW.payment_count_id is not null and NEW.payment_count_id is not distinct from OLD.payment_count_id
  )
  execute function public.forget_payment_count();

-- The conditions keep every save without a count, and on its own date, away from the function.
drop trigger if exists use_payment_day_count_insert on public.daily_cash_entries;
create trigger use_payment_day_count_insert after insert on public.daily_cash_entries
  for each row when (NEW.payment_count_id is not null)
  execute function public.use_payment_day_count();
drop trigger if exists use_payment_day_count_update on public.daily_cash_entries;
create trigger use_payment_day_count_update after update on public.daily_cash_entries
  for each row when (
    (NEW.payment_count_id is not null and NEW.payment_count_id is distinct from OLD.payment_count_id)
    or NEW.date is distinct from OLD.date
    or NEW.club_id is distinct from OLD.club_id
  )
  execute function public.use_payment_day_count();
drop trigger if exists use_payment_day_count_delete on public.daily_cash_entries;
create trigger use_payment_day_count_delete after delete on public.daily_cash_entries
  for each row execute function public.use_payment_day_count();
