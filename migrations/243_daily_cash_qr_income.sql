-- QR code payments as a field of their own on Daily Cash
-- (docs/plans/daily-cash-qr-field.md, step 1).
--
-- From a club's start date every day has a QR amount beside Terminal. Which kind
-- it is, the database decides when the day's entry is first saved, and the entry
-- remembers it:
--   auto    a payment group whose bot is known is linked to the club (238), and
--           every such group was linked before the date started, at the club's
--           start hour (qr_payments_known). The amount is what the payments bot
--           saved for the day, fixed in the transaction of that save. Nobody
--           types it: no browser, no owner, not the service role.
--   manual  every other day, the day of a link too. It is typed like Terminal,
--           with the same rights, locks and history, and it is never left out: no
--           QR payments is a 0.
--
--   clubs.qr_income_from: the business date the field starts on. NULL, as for
--     every club after this file, is off: no figure, form or message changes.
--     Setting it is a separate step and not part of this file. Only maintenance
--     may: a signed-in user's change is refused (guard_qr_income_from), and every
--     change is in the club's history (183's trigger with one more column).
--   daily_cash_entries.qr_kind NULL: the day has no QR field (before the start),
--     which is not 0. qr_kind 'auto' without qr_income: the day has the field,
--     but its payments could not be counted; every later save of the entry tries
--     again. qr_counted_from, qr_counted_until, qr_services: what an automatic
--     amount was made of.
--   qr_payment_range / qr_payment_totals: the time an automatic day covers, and
--     its payments. `saveRange` in src/lib/calculations/paymentDays.ts is the
--     same rule for the form, and qrIncomeMigration.test.ts holds them together.
--   set_qr_income: the trigger that decides, checks and fixes. What it refuses:
--     42501 qr_income_set_by_app  somebody named the kind or what it was made of
--     42501 qr_income_automatic   an amount for an automatic day
--     23502 qr_income_required    no amount for a by-hand day
--     42501 qr_income_off         an amount for a day without the field
--
-- An automatic day's QR covers the payments
--   from  where the day before ends (payment_day_end): its fixed QR or saved
--         count, else its first save when that is believable, else its cutoff
--         (the club's start hour), which is also so while it is not saved yet;
--   until where the next day's QR or saved count began, else the cutoff when
--         the next day already has an entry or the save is more than 12 hours
--         after the cutoff, else the moment of the save.
-- A fixed range is a fact: 239's functions end and begin the days beside it
-- there, so every payment is in one day's QR at most and none falls between two.
--
-- REPLACED, with the same signature, security, search_path and grants, and the
-- same answer while no entry has a QR range (the link command's is always the same):
--   payment_day_limit, payment_day_counted_end (239): a fixed QR range ends the
--     day before it and its own day, like a saved count;
--   payment_day_count_fits (239): no count (the button under Terminal) for a
--     day with the QR field, nor over payments a QR amount has;
--   queue_payment_day_message (240): the group's message gets the fixed QR;
--   payments_bot_link_group (238): a group that gets another club or source is
--     linked to them from that moment on, not from its first link;
--   get_dashboard_bootstrap (107): every page gets the club's start date with the
--     club, so the form knows of the field also when the payments cannot be read.
-- Two triggers are created again: the update one that calls
-- queue_payment_day_message, to also run when only the QR amount changed, and 183's
-- on clubs, to also watch qr_income_from.
--
-- Not destructive: nullable columns without a default, a constraint every
-- existing row meets, new functions and triggers. No row is changed. It can run
-- again. The app deployed before it keeps working while no club has a start date:
-- it names none of the columns.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

alter table public.clubs add column if not exists qr_income_from date;

alter table public.daily_cash_entries
  add column if not exists qr_income numeric(14,2),
  add column if not exists qr_kind text,
  add column if not exists qr_counted_from timestamptz,
  add column if not exists qr_counted_until timestamptz,
  add column if not exists qr_services jsonb;

-- Which money is income is not a club setting: a session of a browser user, the
-- owner's too, may not move the date. Every other column is as before.
create or replace function public.guard_qr_income_from()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'The first day of the QR field is set by maintenance.' using errcode = '42501', hint = 'qr_income_from_maintenance';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_qr_income_from() from public, anon, authenticated, service_role;

drop trigger if exists guard_qr_income_from_insert on public.clubs;
create trigger guard_qr_income_from_insert before insert on public.clubs
  for each row when (NEW.qr_income_from is not null) execute function public.guard_qr_income_from();
drop trigger if exists guard_qr_income_from_update on public.clubs;
create trigger guard_qr_income_from_update before update on public.clubs
  for each row when (NEW.qr_income_from is distinct from OLD.qr_income_from) execute function public.guard_qr_income_from();

-- As in 183, with the date added.
drop trigger if exists record_activity_audit on public.clubs;
create trigger record_activity_audit after update on public.clubs
  for each row execute function public.record_activity_audit(
    'id', 'id', 'name', 'address', 'business_day_start_hour', 'enabled_payment_methods', 'internet_payment_day', 'qr_income_from');

comment on column public.clubs.qr_income_from is 'The business date from which Daily Cash has the QR code field; null = off.';
comment on column public.daily_cash_entries.qr_income is 'QR code payments of the day. Null: no QR field that day (qr_kind null), or not counted yet (qr_kind auto).';
comment on column public.daily_cash_entries.qr_kind is 'auto = counted by set_qr_income from the payment groups; manual = typed; null = no QR field that day.';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.daily_cash_entries'::regclass and conname = 'daily_cash_entries_qr_check'
  ) then
    alter table public.daily_cash_entries add constraint daily_cash_entries_qr_check check (
      case
        -- NaN is above every number, so >= 0 alone would take it.
        when qr_kind = 'auto' and qr_income is not null then qr_income >= 0 and qr_income <> 'NaN' and qr_services is not null
          and qr_counted_from is not null and qr_counted_until is not null and qr_counted_from <= qr_counted_until
        else qr_services is null and qr_counted_from is null and qr_counted_until is null
          and case when qr_kind = 'manual' then qr_income is not null and qr_income >= 0 and qr_income <> 'NaN'
            else qr_income is null and (qr_kind is null or qr_kind = 'auto') end
      end
    );
  end if;
end;
$$;

alter table public.payment_day_messages
  add column if not exists qr_income numeric,
  add column if not exists qr_kind text;
comment on column public.payment_day_messages.qr_kind is 'As in the entry (243): null = the day has no QR field.';

-- Where the next day's QR or saved count began: the day never ends anywhere else.
create or replace function public.payment_day_limit(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    (select entries.qr_counted_from from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date = p_date + 1),
    (select counts.counted_from from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date = p_date + 1 and counts.saved_at is not null
        and public.payment_day_reaches(p_club_id, p_date, counts.counted_from)))
$$;
revoke all on function public.payment_day_limit(uuid, date) from public, anon, authenticated, service_role;

create or replace function public.payment_day_counted_end(p_club_id uuid, p_date date)
returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    public.payment_day_limit(p_club_id, p_date),
    (select entries.qr_counted_until from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date = p_date),
    (select counts.counted_until from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date = p_date and counts.saved_at is not null
        and public.payment_day_reaches(p_club_id, p_date, counts.counted_until)))
$$;
revoke all on function public.payment_day_counted_end(uuid, date) from public, anon, authenticated, service_role;

-- Whether the date's QR payments are in a field of their own and not in
-- Terminal: as its entry says, else as a save would make it.
create or replace function public.has_qr_field(p_club_id uuid, p_date date)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    (select entries.qr_kind is not null from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date = p_date),
    (select p_date >= clubs.qr_income_from from public.clubs where clubs.id = p_club_id),
    false)
$$;
revoke all on function public.has_qr_field(uuid, date) from public, anon, authenticated, service_role;

create or replace function public.payment_day_count_fits(p_club_id uuid, p_date date, p_from timestamptz, p_until timestamptz)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    p_from = public.payment_day_end(p_club_id, p_date - 1, false)
    and public.payment_day_reaches(p_club_id, p_date, p_until)
    and p_until = coalesce(public.payment_day_limit(p_club_id, p_date), p_until)
    and not public.has_qr_field(p_club_id, p_date)
    and not exists (
      select 1 from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date <> p_date and counts.saved_at is not null
        and counts.counted_from < p_until and counts.counted_until > p_from
    )
    and not exists (
      select 1 from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date <> p_date
        and entries.qr_counted_from < p_until and entries.qr_counted_until > p_from
    ), false)
$$;
revoke all on function public.payment_day_count_fits(uuid, date, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- The time the QR of a day covers when its entry is first saved at p_at.
-- p_left: the date the entry is being moved from; what it had there is gone.
create or replace function public.qr_payment_range(
  p_club_id uuid, p_date date, p_at timestamptz, p_left date default null,
  out counted_from timestamptz, out counted_until timestamptz
)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  day_start constant timestamptz := public.payment_day_start(p_club_id, p_date);
  cutoff constant timestamptz := public.payment_day_start(p_club_id, p_date + 1);
  next_limit timestamptz;
  is_next_saved boolean;
begin
  counted_from := case when p_left = p_date - 1 then day_start else public.payment_day_end(p_club_id, p_date - 1, false) end;
  -- The day before was entered after this one: that did not close it.
  if counted_from > p_at then
    counted_from := day_start;
  end if;

  if p_left is distinct from p_date + 1 then
    next_limit := public.payment_day_limit(p_club_id, p_date);
    is_next_saved := exists (
      select 1 from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date = p_date + 1 and date_trunc('milliseconds', entries.created_at) <= p_at
    );
  end if;
  counted_until := coalesce(next_limit, least(p_at, case when is_next_saved or p_at > cutoff + interval '12 hours' then cutoff end));

  -- Never over what another day has, also after the club's start hour was changed.
  counted_from := greatest(counted_from, (
    select max(fixed.ends) from (
      select entries.qr_counted_until as ends from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date < p_date and entries.date is distinct from p_left
      union all
      select counts.counted_until from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date < p_date and counts.date is distinct from p_left and counts.saved_at is not null
    ) as fixed));
  counted_until := least(counted_until, (
    select min(fixed.starts) from (
      select entries.qr_counted_from as starts from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date > p_date and entries.date is distinct from p_left
      union all
      select counts.counted_from from public.payment_day_counts counts
      where counts.club_id = p_club_id and counts.date > p_date and counts.date is distinct from p_left and counts.saved_at is not null
    ) as fixed));
  counted_from := least(counted_from, counted_until);
end;
$$;
revoke all on function public.qr_payment_range(uuid, date, timestamptz, date) from public, anon, authenticated, service_role;

-- What each source of the club has in this time: [{name, count, total}], the
-- club's sources in the order they were linked, also without payments, then any
-- other label its payments have.
create or replace function public.qr_payment_totals(p_club_id uuid, p_from timestamptz, p_until timestamptz)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with sources as (
    select groups.source, min(groups.linked_at) as linked
    from public.payment_groups groups
    where groups.club_id = p_club_id and groups.service_id is not null
    group by groups.source
  ), totals as (
    select payments.source, count(*) as payment_count, sum(payments.amount) as total, min(payments.paid_at) as first_paid_at
    from public.monitored_payments payments
    where payments.club_id = p_club_id and payments.paid_at >= p_from and payments.paid_at < p_until
    group by payments.source
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('name', source, 'count', coalesce(totals.payment_count, 0), 'total', coalesce(totals.total, 0))
    order by sources.linked nulls last, totals.first_paid_at, source), '[]'::jsonb)
  from sources full join totals using (source)
$$;
revoke all on function public.qr_payment_totals(uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- Whether the payments bot hears the whole day of the club: it has a linked group
-- whose bot is known, and every such group was linked to this club and source
-- (payments_bot_link_group below) by the moment the date starts. The start hour
-- on the date is what counts, not where the day before was closed. Payments
-- imported from before a link do not make a day known. To the millisecond, as
-- the form reads the moments (arePaymentsKnown in calculations/paymentDays.ts).
create or replace function public.qr_payments_known(p_club_id uuid, p_date date)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce(bool_and(date_trunc('milliseconds', groups.linked_at) <= public.payment_day_start(p_club_id, p_date)), false)
  from public.payment_groups groups where groups.club_id = p_club_id and groups.service_id is not null
$$;
revoke all on function public.qr_payments_known(uuid, date) from public, anon, authenticated, service_role;

-- 238's link command, where a group that gets another club or source is linked to
-- them from now on. Its row kept the moment of its first link, so the days of
-- the new club from before the change would have been counted, as 0. The same
-- link repeated, or its awaited bot found, leaves the moment as it is.
create or replace function public.payments_bot_link_group(
  p_chat_id bigint, p_telegram_user_id bigint, p_club_id uuid, p_word text, p_label text
)
returns table(status text, source text, bot_found boolean, previous_club_id uuid, counted_payments integer, service_names text[])
language plpgsql volatile security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  owner_id uuid := public.owner_bot_act_as(p_telegram_user_id, p_club_id);
  before public.payment_groups%rowtype;
  linked public.payment_groups%rowtype;
  payers bigint[];
  payer_names text[];
  matching bigint[];
  matching_names text[];
  counted integer := 0;
begin
  perform public.payments_bot_lock_group(p_chat_id);
  select * into before from public.payment_groups groups where groups.telegram_chat_id = p_chat_id;
  linked := before;

  select coalesce(array_agg(services.service_id), '{}'), coalesce(array_agg(services.name order by services.name), '{}')
  into payers, payer_names
  from public.payment_services services
  where exists (select 1 from public.monitored_payments payments
    where payments.telegram_chat_id = p_chat_id and payments.service_id = services.service_id);

  if p_word is null then
    if before.club_id is null then
      if cardinality(payers) <> 1 then
        return query select 'source_needed', null::text, false, null::uuid, 0, payer_names;
        return;
      end if;
      linked.source := payer_names[1];
      linked.service_id := payers[1];
    end if;
  elsif before.service_id is null or before.source is distinct from p_label then
    select coalesce(array_agg(services.service_id), '{}'), coalesce(array_agg(services.name order by services.name), '{}')
    into matching, matching_names
    from public.payment_services services
    where strpos(services.search_name, p_word) > 0 and (
      services.service_id = any(payers)
      or services.service_id = before.service_id
      or exists (select 1 from public.payment_message_flags flags
        where flags.telegram_chat_id = p_chat_id and flags.service_id = services.service_id)
    );
    if cardinality(matching) > 1 or (cardinality(matching) = 0 and cardinality(payers) > 0) then
      return query select case when cardinality(matching) > 1 then 'ambiguous' else 'contradiction' end,
        p_label, false, null::uuid, 0, case when cardinality(matching) > 1 then matching_names else payer_names end;
      return;
    end if;
    linked.source := p_label;
    linked.service_id := matching[1];
    linked.awaited_word := case when matching[1] is null then p_word end;
  end if;

  insert into public.payment_groups (telegram_chat_id, club_id, source, service_id, awaited_word, linked_by)
  values (p_chat_id, p_club_id, linked.source, linked.service_id, linked.awaited_word, owner_id)
  on conflict (telegram_chat_id) do update
    set club_id = excluded.club_id, source = excluded.source, service_id = excluded.service_id,
      awaited_word = excluded.awaited_word, linked_by = excluded.linked_by, notice_due = false, updated_at = now(),
      linked_at = case when (payment_groups.club_id, payment_groups.source) is distinct from (excluded.club_id, excluded.source)
        then now() else payment_groups.linked_at end
    where (payment_groups.club_id, payment_groups.source, payment_groups.service_id, payment_groups.awaited_word)
      is distinct from (excluded.club_id, excluded.source, excluded.service_id, excluded.awaited_word);

  update public.payment_message_flags flags set club_id = p_club_id where flags.telegram_chat_id = p_chat_id and flags.club_id is null;
  if linked.service_id is not null then
    update public.payment_services services
    set approved_at = coalesce(services.approved_at, now()), approved_by = coalesce(services.approved_by, owner_id), notice_due = false
    where services.service_id = linked.service_id;
    counted := public.payments_bot_count_held(p_chat_id, linked.service_id, p_club_id, linked.source);
  end if;

  return query select
    case
      when before.club_id is null then 'linked'
      when (before.club_id, before.source, before.service_id, before.awaited_word)
        is not distinct from (p_club_id, linked.source, linked.service_id, linked.awaited_word) then 'unchanged'
      else 'changed'
    end,
    linked.source,
    linked.service_id is not null,
    case when before.club_id <> p_club_id then before.club_id end,
    counted,
    coalesce((select array_remove(array[services.name, nullif(split_part(services.search_name, E'\n', 2), '')], null)
      from public.payment_services services where services.service_id = linked.service_id), '{}');
end;
$$;
revoke all on function public.payments_bot_link_group(bigint, bigint, uuid, text, text) from public, anon, authenticated;
grant execute on function public.payments_bot_link_group(bigint, bigint, uuid, text, text) to service_role;

-- Decides the kind of a day's QR amount at its first save in a club, checks a
-- typed one, and counts an automatic one: of a new entry, of one moved to
-- another date or club and of one that was not counted. Every other edit leaves
-- an automatic amount. A typed amount moved to another date stays typed; every
-- other move, and one to another club, is decided again, as for a new entry.
create or replace function public.set_qr_income()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  starts_on date;
  -- What this save gives as the amount: a new one, or in an edit a changed one.
  is_named constant boolean := NEW.qr_income is distinct from OLD.qr_income;
  is_new_club constant boolean := tg_op = 'INSERT' or NEW.club_id is distinct from OLD.club_id;
  is_moved constant boolean := is_new_club or NEW.date is distinct from OLD.date;
  -- The amount a person typed, now or before; a counted one is not theirs.
  typed constant numeric := case when is_named or OLD.qr_kind = 'manual' then NEW.qr_income end;
  is_decided boolean := false;
  saved_at timestamptz;
  left_date date;
  day_from timestamptz;
  day_until timestamptz;
  -- Null when the links could not be read.
  is_known boolean;
  services jsonb;
  amount numeric;
begin
  -- OLD is all null in an insert.
  if (NEW.qr_kind, NEW.qr_counted_from, NEW.qr_counted_until, NEW.qr_services)
    is distinct from (OLD.qr_kind, OLD.qr_counted_from, OLD.qr_counted_until, OLD.qr_services) then
    raise exception 'What a QR amount is made of is set by the app.' using errcode = '42501', hint = 'qr_income_set_by_app';
  end if;

  if is_moved then
    select clubs.qr_income_from into starts_on from public.clubs where clubs.id = NEW.club_id;
    if NEW.date < starts_on or starts_on is null then
      NEW.qr_kind := null;
    else
      is_decided := is_new_club or NEW.qr_kind is distinct from 'manual';
    end if;
    if not is_new_club then
      left_date := OLD.date;
    end if;
    -- Maintenance may name the moment of the save; a signed-in user's is now.
    if auth.uid() is null then
      saved_at := case tg_op when 'INSERT' then NEW.created_at else NEW.updated_at end;
    end if;
  elsif NEW.qr_kind = 'auto' and OLD.qr_income is null and not is_named then
    -- Not counted yet. Counting it now changes the day's money.
    perform public.assert_day_not_collected(NEW.club_id, NEW.date);
    saved_at := OLD.created_at;
  elsif NEW.qr_kind = 'auto' then
    if not is_named then
      return NEW;
    end if;
    raise exception 'The QR amount of this day is counted by the app and cannot be typed.' using errcode = '42501', hint = 'qr_income_automatic';
  end if;

  if is_decided or NEW.qr_kind = 'auto' then
    begin
      is_known := public.qr_payments_known(NEW.club_id, NEW.date);
    exception when others then
      raise warning 'payment groups not read for the qr income: % %', sqlstate, sqlerrm;
    end;
  end if;
  if is_decided then
    -- Nobody but a person knows a day the bot did not hear from its start. When that could not be read, the day is not counted.
    NEW.qr_kind := case when not is_known then 'manual' else 'auto' end;
  end if;

  if NEW.qr_kind = 'auto' and is_known then
    begin
      -- One save of the club at a time, so that two days saved at once see each other's end.
      perform public.lock_payment_day_counts(NEW.club_id);
      -- A moment before the day began, as of an entry that was moved, does not tell when it was saved.
      if (saved_at > public.payment_day_start(NEW.club_id, NEW.date) and saved_at <= clock_timestamp()) is not true then
        saved_at := clock_timestamp();
      end if;
      select ranges.counted_from, ranges.counted_until into day_from, day_until
      from public.qr_payment_range(NEW.club_id, NEW.date, date_trunc('milliseconds', saved_at), left_date) as ranges;
      services := public.qr_payment_totals(NEW.club_id, day_from, day_until);
      if services = '[]'::jsonb then
        raise exception 'The club has no payment source.';
      end if;
      select round(sum((service ->> 'total')::numeric)) into strict amount from jsonb_array_elements(services) as service;
    exception when others then
      -- The day is saved all the same, and says that its QR is not counted: never 0.
      raise warning 'qr income not counted: % %', sqlstate, sqlerrm;
      amount := null;
    end;
  end if;

  if NEW.qr_kind = 'manual' then
    if typed is null then
      raise exception 'The QR amount is missing; without QR payments it is 0.' using errcode = '23502', hint = 'qr_income_required';
    end if;
    amount := typed;
  elsif typed is not null then
    -- A typed amount is refused, also one that is only moved: it is never dropped silently.
    if NEW.qr_kind is null then
      raise exception 'This day has no QR field.' using errcode = '42501', hint = 'qr_income_off';
    end if;
    raise exception 'The QR amount of this day is counted by the app and cannot be typed.' using errcode = '42501', hint = 'qr_income_automatic';
  end if;

  NEW.qr_income := amount;
  if NEW.qr_kind is distinct from 'auto' or amount is null then
    day_from := null;
    day_until := null;
    services := null;
  end if;
  NEW.qr_counted_from := day_from;
  NEW.qr_counted_until := day_until;
  NEW.qr_services := services;
  return NEW;
end;
$$;
revoke all on function public.set_qr_income() from public, anon, authenticated, service_role;

-- Its name puts it after the triggers that refuse a collected or future day.
drop trigger if exists set_qr_income on public.daily_cash_entries;
create trigger set_qr_income before insert or update on public.daily_cash_entries
  for each row execute function public.set_qr_income();

create or replace function public.queue_payment_day_message()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    if tg_table_name = 'payment_day_counts' then
      insert into public.payment_day_messages (club_id, date, kind, services, counted_from, counted_until)
      values (NEW.club_id, NEW.date, 'count', NEW.services, NEW.counted_from, NEW.counted_until);
    elsif NEW.qr_kind = 'manual' then
      -- Typed: the online payments have no part in it.
      null;
    elsif NEW.qr_kind = 'auto' then
      -- With what its QR amount was made of when this very save counted it.
      insert into public.payment_day_messages (club_id, date, kind, terminal, qr_income, qr_kind, services, counted_from, counted_until)
      select NEW.club_id, NEW.date, case tg_op when 'INSERT' then 'save' else 'edit' end, coalesce(NEW.terminal_income, 0),
        NEW.qr_income, NEW.qr_kind,
        case when fixed.now then NEW.qr_services end, case when fixed.now then NEW.qr_counted_from end, case when fixed.now then NEW.qr_counted_until end
      from (select tg_op = 'INSERT' or NEW.date is distinct from OLD.date or NEW.qr_income is distinct from OLD.qr_income as now) as fixed;
    elsif exists (select 1 from public.payment_groups groups where groups.club_id = NEW.club_id) then
      insert into public.payment_day_messages (club_id, date, kind, terminal, services, counted_from, counted_until)
      select NEW.club_id, NEW.date, case tg_op when 'INSERT' then 'save' else 'edit' end, coalesce(NEW.terminal_income, 0),
        counts.services, counts.counted_from, counts.counted_until
      from (select 1) as entry
      -- The count this very save names, if any.
      left join public.payment_day_counts counts
        on counts.id = NEW.payment_count_id and (tg_op = 'INSERT' or NEW.payment_count_id is distinct from OLD.payment_count_id);
    end if;
  exception when others then
    raise warning 'payment day message not queued: % %', sqlstate, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.queue_payment_day_message() from public, anon, authenticated, service_role;

drop trigger if exists queue_payment_day_message_update on public.daily_cash_entries;
create trigger queue_payment_day_message_update after update on public.daily_cash_entries
  for each row when (
    NEW.terminal_income is distinct from OLD.terminal_income
    or NEW.date is distinct from OLD.date
    or NEW.qr_income is distinct from OLD.qr_income
    or (NEW.payment_count_id is not null and NEW.payment_count_id is distinct from OLD.payment_count_id)
  )
  execute function public.queue_payment_day_message();

-- 107's bootstrap with the club's QR start date added.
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
