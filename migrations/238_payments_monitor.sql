-- Payments monitor bot (docs/plans/click-payments-bot.md): the online payments
-- that payment services' own bots (Click, Payme, Beepul and others) announce in
-- Telegram groups, saved once each so the owner can compare a day's total with
-- what the club recorded. For checking only: nothing here is income, profit, a
-- till or any other ledger.
--
--   payment_groups: which club a Telegram group belongs to and which one
--     service its payments come from. The admin writes /start <club> <source>
--     in the group; no rows are inserted here.
--   payment_services: the bots seen in those groups, by Telegram id (never by
--     name). No rows are inserted here either, as the ids are not known.
--   monitored_payments: one row per successful payment (one posted in two
--     groups counts once). It counts when it has a club and a source, which it
--     gets from its group if that group's service is the bot that sent it;
--     until then it is held and has neither.
--   payment_message_flags: every other message of a payment bot, for a person
--     to look at. A payment bot is the group's source or one it is waiting for,
--     one named like the source, or one that has sent a payment in the group;
--     what other bots write there is not stored. "shape" is the message with every letter and digit masked except
--     currency and status words.
--
-- A group no club is linked to keeps at most 1000 messages (payments and flags
-- together); after them one flag says that there were more. Anyone can add a bot
-- to a group of their own, and must not be able to fill these tables.
--
-- No customer data is stored: no name, phone or card number, not even in part.
--
-- Rows are written only by the functions below, which the payments bot's
-- webhook calls under the service role. Each takes the same lock on the group,
-- so a payment saved while its group is being linked always gets the club:
--   payments_bot_save: a message, once.
--   payments_bot_link_group: links the group to a club and a source, for the
--     linked owner of the club, and counts the service's payments held there.
--     A later change of either applies to new payments.
--   payments_bot_migrate_group: moves the link when Telegram gives the group a
--     new id (a group that becomes a supergroup).
--   payments_bot_claim_service_notices, payments_bot_release_service_notice:
--     telling the admin once about a new service, and about the bot that
--     became the source a group was waiting for.
-- keep_monitored_row enforces that a saved row never changes, except for its
-- club (and source) being set once.
--
-- Read by the owners of the row's club; rows without a club, and the services,
-- by no browser user.
--
-- Non-destructive: new tables, indexes, functions, triggers and policies only.
-- The DROP POLICY / DROP TRIGGER IF EXISTS statements remove only what this
-- file creates, so it can run again. The UPDATEs inside the functions touch
-- only the tables created here.

create table if not exists public.payment_services (
  -- The sending bot's Telegram id.
  service_id bigint primary key,
  -- Its display name in its latest message, for showing only.
  name text not null,
  -- Its display name and, on a second line, its username, both in lower case: where the admin's word is looked for.
  search_name text not null,
  first_seen_at timestamptz not null default now(),
  -- When a group's source first became this bot. Whether it counts in a group is payment_groups.service_id.
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  -- The admin still has to be told about this new service.
  notice_due boolean not null default true,
  constraint payment_services_id check (service_id > 0),
  constraint payment_services_name check (char_length(name) between 1 and 64)
);
create index if not exists payment_services_approved_by on public.payment_services (approved_by);
create index if not exists payment_services_notice_due on public.payment_services (service_id) where notice_due;

create table if not exists public.payment_groups (
  telegram_chat_id bigint primary key,
  club_id uuid not null references public.clubs(id) on delete cascade,
  -- The label of its payments in every total and message.
  source text not null,
  -- The one bot whose payments count here; null until a bot named like awaited_word posts.
  service_id bigint references public.payment_services(service_id),
  awaited_word text,
  -- The admin still has to be told which bot became the awaited source.
  notice_due boolean not null default false,
  linked_by uuid references auth.users(id) on delete set null,
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_groups_is_group check (telegram_chat_id < 0),
  constraint payment_groups_source check (char_length(source) between 1 and 64),
  constraint payment_groups_service_or_word check ((service_id is null) = (awaited_word is not null))
);
create index if not exists payment_groups_club on public.payment_groups (club_id);
create index if not exists payment_groups_service on public.payment_groups (service_id);
create index if not exists payment_groups_linked_by on public.payment_groups (linked_by);
create index if not exists payment_groups_notice_due on public.payment_groups (telegram_chat_id) where notice_due;

create table if not exists public.monitored_payments (
  id uuid primary key default gen_random_uuid(),
  service_id bigint not null references public.payment_services(service_id),
  payment_id text not null,
  amount numeric(14,2) not null,
  paid_at timestamptz not null,
  -- The number in brackets after the place's name, when the service prints one.
  service_number integer,
  -- Both null while the payment is held, both set when it counts.
  club_id uuid references public.clubs(id) on delete cascade,
  source text,
  telegram_chat_id bigint not null,
  telegram_message_id bigint not null,
  received_at timestamptz not null default now(),
  constraint monitored_payments_payment_id check (payment_id ~ '^[A-Za-z0-9]{6,64}$'),
  constraint monitored_payments_amount check (amount > 0),
  constraint monitored_payments_club_and_source check ((club_id is null) = (source is null)),
  constraint monitored_payments_once unique (service_id, payment_id)
);
create index if not exists monitored_payments_club_time on public.monitored_payments (club_id, paid_at);
create index if not exists monitored_payments_chat on public.monitored_payments (telegram_chat_id, service_id);
create index if not exists monitored_payments_held on public.monitored_payments (paid_at) where club_id is null;

create table if not exists public.payment_message_flags (
  id uuid primary key default gen_random_uuid(),
  service_id bigint not null references public.payment_services(service_id),
  reason text not null,
  payment_id text,
  amount numeric(14,2),
  paid_at timestamptz,
  service_number integer,
  shape text,
  club_id uuid references public.clubs(id) on delete cascade,
  telegram_chat_id bigint not null,
  -- 0 for the one 'too_many' flag of a group.
  telegram_message_id bigint not null,
  -- 0 for a new message; the edit's time for an edited one, so each edit is its own row.
  telegram_edit_date bigint not null default 0,
  received_at timestamptz not null default now(),
  constraint payment_message_flags_reason check (reason in ('unparsed', 'not_successful', 'payment_conflict', 'too_many')),
  constraint payment_message_flags_payment_id check (payment_id ~ '^[A-Za-z0-9]{6,64}$'),
  constraint payment_message_flags_shape check (char_length(shape) <= 1000),
  constraint payment_message_flags_once unique (telegram_chat_id, telegram_message_id, telegram_edit_date)
);
create index if not exists payment_message_flags_club_time on public.payment_message_flags (club_id, received_at);
create index if not exists payment_message_flags_service on public.payment_message_flags (service_id);

alter table public.payment_groups enable row level security;
alter table public.payment_services enable row level security;
alter table public.monitored_payments enable row level security;
alter table public.payment_message_flags enable row level security;

-- service_role is revoked too (Supabase grants it everything on a new table):
-- it reads the tables and writes only through the functions.
revoke all on table public.payment_groups from public, anon, authenticated, service_role;
revoke all on table public.payment_services from public, anon, authenticated, service_role;
revoke all on table public.monitored_payments from public, anon, authenticated, service_role;
revoke all on table public.payment_message_flags from public, anon, authenticated, service_role;
grant select on table public.payment_groups to authenticated, service_role;
-- No policy and no grant for browsers: a service is not a club's own row.
grant select on table public.payment_services to service_role;
grant select on table public.monitored_payments to authenticated, service_role;
grant select on table public.payment_message_flags to authenticated, service_role;

drop policy if exists payment_groups_owner_read on public.payment_groups;
create policy payment_groups_owner_read on public.payment_groups for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));
drop policy if exists monitored_payments_owner_read on public.monitored_payments;
create policy monitored_payments_owner_read on public.monitored_payments for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));
drop policy if exists payment_message_flags_owner_read on public.payment_message_flags;
create policy payment_message_flags_owner_read on public.payment_message_flags for select to authenticated
  using (club_id in (select public.current_user_member_clubs(array['owner']::text[])));

-- What may happen to a saved payment or flag: it gets a club (a payment also its
-- source) once. Before that its group's id may follow a group that Telegram
-- moved. Nothing else, ever.
create or replace function public.keep_monitored_row()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if OLD.club_id is not null
    or (to_jsonb(NEW) - 'club_id' - 'source' - 'telegram_chat_id') is distinct from (to_jsonb(OLD) - 'club_id' - 'source' - 'telegram_chat_id')
    or (NEW.club_id is not null and NEW.telegram_chat_id <> OLD.telegram_chat_id) then
    raise exception 'A saved payment message cannot be changed.' using errcode = '42501';
  end if;
  return NEW;
end;
$$;
revoke all on function public.keep_monitored_row() from public, anon, authenticated, service_role;

drop trigger if exists keep_monitored_row on public.monitored_payments;
create trigger keep_monitored_row before update on public.monitored_payments
  for each row execute function public.keep_monitored_row();
drop trigger if exists keep_monitored_row on public.payment_message_flags;
create trigger keep_monitored_row before update on public.payment_message_flags
  for each row execute function public.keep_monitored_row();

-- One writer per group at a time, whether or not the group has a row yet.
-- Internal: only the functions below call it.
create or replace function public.payments_bot_lock_group(p_chat_id bigint)
returns void language sql volatile set search_path = public, pg_temp as $$
  select pg_advisory_xact_lock(hashtextextended('payments_bot_group:' || p_chat_id::text, 0))
$$;
revoke all on function public.payments_bot_lock_group(bigint) from public, anon, authenticated, service_role;

-- Counts a service's held payments of a group; answers how many there were.
-- Internal: the caller holds the group's lock.
create or replace function public.payments_bot_count_held(p_chat_id bigint, p_service_id bigint, p_club_id uuid, p_source text)
returns integer language plpgsql volatile set search_path = public, pg_temp as $$
declare
  counted integer;
begin
  update public.monitored_payments set club_id = p_club_id, source = p_source
  where telegram_chat_id = p_chat_id and service_id = p_service_id and club_id is null;
  get diagnostics counted = row_count;
  return counted;
end;
$$;
revoke all on function public.payments_bot_count_held(bigint, bigint, uuid, text) from public, anon, authenticated, service_role;

-- Saves one message of a bot: a payment when p_reason is null, else a flag with
-- that reason. Answers
--   saved             a new payment
--   duplicate         the payment is already saved with the same facts
--   payment_conflict  it is already saved with another amount or time, or it
--                     counts for another club than this group's: the first row
--                     stays and this message is flagged
--   too_many          the group has no club and as many messages as it may
--                     keep: nothing of this one is stored but the group's one
--                     flag that says so
--   ignored           not a payment, and not from a payment bot of the group:
--                     nothing is stored
--   or p_reason       the message is flagged
-- The same message (or the same edit of it) sent again changes nothing.
-- p_service_search is the bot's name and username in lower case: the first bot
-- that contains the group's awaited word becomes the group's service, with its
-- first readable payment. Any other message proves nothing about a bot.
create or replace function public.payments_bot_save(
  p_service_id bigint, p_service_name text, p_service_search text, p_chat_id bigint, p_message_id bigint, p_edit_date bigint,
  p_reason text, p_payment_id text, p_amount numeric, p_paid_at timestamptz, p_service_number integer, p_shape text
)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  linked public.payment_groups%rowtype;
  first_seen public.monitored_payments%rowtype;
  counts boolean;
  flag_reason text := p_reason;
  message_limit constant integer := 1000;
begin
  perform public.payments_bot_lock_group(p_chat_id);
  select * into linked from public.payment_groups groups where groups.telegram_chat_id = p_chat_id;
  -- Without a link the comparisons with it are null.
  if p_reason is not null and (
    linked.service_id = p_service_id
    or strpos(p_service_search, linked.awaited_word) > 0
    or strpos(p_service_search, lower(linked.source)) > 0
    or exists (
      select 1 from public.monitored_payments payments
      where payments.telegram_chat_id = p_chat_id and payments.service_id = p_service_id
    )
  ) is not true then
    return 'ignored';
  end if;
  if linked.club_id is null then
    if exists (
      select 1 from public.payment_message_flags flags
      where flags.telegram_chat_id = p_chat_id and flags.telegram_message_id = 0 and flags.telegram_edit_date = 0
    ) then
      return 'too_many';
    end if;
    if message_limit <= (
      select count(*) from (
        (select 1 from public.monitored_payments payments where payments.telegram_chat_id = p_chat_id limit message_limit)
        union all
        (select 1 from public.payment_message_flags flags where flags.telegram_chat_id = p_chat_id limit message_limit)
      ) as kept
    ) then
      flag_reason := 'too_many';
    end if;
  end if;

  insert into public.payment_services (service_id, name, search_name) values (p_service_id, p_service_name, p_service_search)
  on conflict (service_id) do update set name = excluded.name, search_name = excluded.search_name
    where (payment_services.name, payment_services.search_name) is distinct from (excluded.name, excluded.search_name);

  if flag_reason = 'too_many' then
    insert into public.payment_message_flags (service_id, reason, telegram_chat_id, telegram_message_id) values (p_service_id, flag_reason, p_chat_id, 0);
    return flag_reason;
  end if;

  if p_reason is null and strpos(p_service_search, linked.awaited_word) > 0 then
    update public.payment_groups groups set service_id = p_service_id, awaited_word = null, notice_due = true, updated_at = now()
    where groups.telegram_chat_id = p_chat_id
    returning * into linked;
    update public.payment_services services
    set approved_at = coalesce(services.approved_at, now()), approved_by = coalesce(services.approved_by, linked.linked_by), notice_due = false
    where services.service_id = p_service_id;
    perform public.payments_bot_count_held(p_chat_id, p_service_id, linked.club_id, linked.source);
  end if;
  counts := coalesce(linked.service_id = p_service_id, false);

  if flag_reason is null then
    insert into public.monitored_payments
      (service_id, payment_id, amount, paid_at, service_number, club_id, source, telegram_chat_id, telegram_message_id)
    values (p_service_id, p_payment_id, p_amount, p_paid_at, p_service_number,
      case when counts then linked.club_id end, case when counts then linked.source end, p_chat_id, p_message_id)
    on conflict on constraint monitored_payments_once do nothing;
    if found then
      return 'saved';
    end if;
    select * into strict first_seen from public.monitored_payments payments
    where payments.service_id = p_service_id and payments.payment_id = p_payment_id
    for update;
    if first_seen.amount = p_amount and first_seen.paid_at = p_paid_at then
      if first_seen.club_id is null and counts and first_seen.telegram_chat_id <> p_chat_id then
        -- Held in a group where it does not count, and now posted in one where it does.
        update public.monitored_payments payments set club_id = linked.club_id, source = linked.source where payments.id = first_seen.id;
        return 'duplicate';
      end if;
      -- Sent again by the same group (whose club may have changed since), or by one of no other club.
      if first_seen.telegram_chat_id = p_chat_id or first_seen.club_id is null or linked.club_id is null
        or linked.club_id = first_seen.club_id then
        return 'duplicate';
      end if;
    end if;
    flag_reason := 'payment_conflict';
  end if;

  insert into public.payment_message_flags
    (service_id, reason, payment_id, amount, paid_at, service_number, shape, club_id, telegram_chat_id, telegram_message_id, telegram_edit_date)
  values
    (p_service_id, flag_reason, p_payment_id, p_amount, p_paid_at, p_service_number, p_shape, linked.club_id,
      p_chat_id, p_message_id, coalesce(p_edit_date, 0))
  on conflict on constraint payment_message_flags_once do nothing;
  return flag_reason;
end;
$$;
revoke all on function public.payments_bot_save(bigint, text, text, bigint, bigint, bigint, text, text, numeric, timestamptz, integer, text)
  from public, anon, authenticated;
grant execute on function public.payments_bot_save(bigint, text, text, bigint, bigint, bigint, text, text, numeric, timestamptz, integer, text)
  to service_role;

-- Links a group to a club and one source, for the owner whose Telegram account
-- wrote the command (owner_bot_act_as, 192: refuses an account that is not
-- linked to an owner of this active club). p_word is the admin's word in lower
-- case and p_label how it is shown, or both null. status:
--   linked         the first link
--   unchanged      it was already this club and source
--   changed        club or source is another now; payments that count keep theirs
-- and, with nothing changed:
--   ambiguous      several bots seen in the group contain the word
--   contradiction  payments in the group come from bots that do not contain it
--   source_needed  no word, and not exactly one bot has sent payments there
-- Without a word a linked group keeps its source, and a new one takes the name
-- of the one bot that has sent payments there. bot_found: the source's bot is
-- known; otherwise the first one that contains the word will be it.
-- service_names: the bots a status without a change is about; with a link, the
-- name of the source's bot and its username, when it has one.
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
      awaited_word = excluded.awaited_word, linked_by = excluded.linked_by, notice_due = false, updated_at = now()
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

-- Telegram gave the group a new id: its link and its held payments move to it,
-- and payments that reached the new id before the link did count now. Payments
-- that count already keep the id they came with. Answers whether a link was
-- moved. A new id that was linked by hand meanwhile keeps its own link, and the
-- old id's held payments count or stay held by that one.
create or replace function public.payments_bot_migrate_group(p_old_chat_id bigint, p_new_chat_id bigint)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  linked public.payment_groups%rowtype;
  moved boolean := false;
begin
  -- Always the same order, so two calls cannot wait for each other.
  perform public.payments_bot_lock_group(least(p_old_chat_id, p_new_chat_id));
  perform public.payments_bot_lock_group(greatest(p_old_chat_id, p_new_chat_id));
  update public.monitored_payments payments set telegram_chat_id = p_new_chat_id
  where payments.telegram_chat_id = p_old_chat_id and payments.club_id is null;
  select * into linked from public.payment_groups groups where groups.telegram_chat_id = p_new_chat_id;
  if linked.club_id is null then
    update public.payment_groups groups set telegram_chat_id = p_new_chat_id, updated_at = now()
    where groups.telegram_chat_id = p_old_chat_id
    returning * into linked;
    moved := linked.club_id is not null;
    if not moved then
      return false;
    end if;
  end if;
  -- Flags keep the id they came with: message ids start again in the new group.
  update public.payment_message_flags flags set club_id = linked.club_id
  where flags.telegram_chat_id in (p_old_chat_id, p_new_chat_id) and flags.club_id is null;
  if linked.service_id is not null then
    perform public.payments_bot_count_held(p_new_chat_id, linked.service_id, linked.club_id, linked.source);
  end if;
  return moved;
end;
$$;
revoke all on function public.payments_bot_migrate_group(bigint, bigint) from public, anon, authenticated;
grant execute on function public.payments_bot_migrate_group(bigint, bigint) to service_role;

-- What the admin has not been told yet, handed out once each: a row is unmarked
-- as it is returned, and marked again only by the release. With a chat id it is
-- the bot that became the source that group was waiting for, otherwise a new
-- service, which counts nowhere yet.
create or replace function public.payments_bot_claim_service_notices()
returns table(service_id bigint, name text, username text, telegram_chat_id bigint, club_id uuid, source text)
language sql volatile security definer set search_path = public, pg_temp as $$
  with found as (
    update public.payment_groups groups set notice_due = false
    where groups.telegram_chat_id in (
      select due.telegram_chat_id from public.payment_groups due where due.notice_due order by due.updated_at limit 5 for update skip locked
    )
    returning groups.service_id, groups.telegram_chat_id, groups.club_id, groups.source
  ), fresh as (
    update public.payment_services services set notice_due = false
    where services.service_id in (
      select due.service_id from public.payment_services due
      where due.notice_due and due.approved_at is null
      order by due.first_seen_at limit 5 for update skip locked
    )
    returning services.service_id
  )
  select services.service_id, services.name, nullif(split_part(services.search_name, E'\n', 2), ''), told.telegram_chat_id, told.club_id, told.source
  from (select * from found union all select fresh.service_id, null, null, null from fresh) as told
  join public.payment_services services on services.service_id = told.service_id
$$;
revoke all on function public.payments_bot_claim_service_notices() from public, anon, authenticated;
grant execute on function public.payments_bot_claim_service_notices() to service_role;

-- The notice certainly was not sent: hand it out again next time.
create or replace function public.payments_bot_release_service_notice(p_service_id bigint, p_chat_id bigint)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.payment_groups set notice_due = true where telegram_chat_id = p_chat_id and service_id = p_service_id;
  update public.payment_services set notice_due = true where p_chat_id is null and service_id = p_service_id and approved_at is null
$$;
revoke all on function public.payments_bot_release_service_notice(bigint, bigint) from public, anon, authenticated;
grant execute on function public.payments_bot_release_service_notice(bigint, bigint) to service_role;

-- The held payments made from p_from up to, not including, p_to, per service:
-- of the groups linked to the club now, or of groups without a club when
-- p_club_id is null.
create or replace function public.get_held_online_payments(p_club_id uuid, p_from timestamptz, p_to timestamptz)
returns table(service_id bigint, name text, payment_count integer, total numeric)
language sql stable set search_path = public, pg_temp as $$
  select payments.service_id, services.name, count(*)::integer, sum(payments.amount)
  from public.monitored_payments payments
  join public.payment_services services on services.service_id = payments.service_id
  left join public.payment_groups groups on groups.telegram_chat_id = payments.telegram_chat_id
  where payments.club_id is null and groups.club_id is not distinct from p_club_id
    and payments.paid_at >= p_from and payments.paid_at < p_to
  group by payments.service_id, services.name
  order by services.name, payments.service_id
$$;
revoke all on function public.get_held_online_payments(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.get_held_online_payments(uuid, timestamptz, timestamptz) to service_role;
