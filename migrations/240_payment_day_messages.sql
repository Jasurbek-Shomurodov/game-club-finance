-- The club group's messages about a day's online payments
-- (docs/plans/click-payments-bot.md, slice 3). Each row is one thing that
-- happened to a day, waiting to be told: a count (239), a saved or edited
-- Terminal amount, or payments that reached a saved day afterwards. The app
-- takes the rows of a club one by one, decides from the rows before them
-- whether there is something new to say and what, and sends it to the club's
-- group (src/lib/telegram/paymentDayDelivery.ts).
--
--   payment_day_messages: the outbox and, once settled, what the group knows.
--   queue_payment_day_message: the trigger that adds the rows, in the
--     transaction of the count or the save. A failure in it is a warning and no
--     message: it never fails a count or a save. A club without a linked
--     payment group gets no rows for its saves.
--   claim_payment_day_message: hands out a club's oldest waiting row, once, and
--     none while another one is being sent, so two senders cannot tell the same
--     thing twice or out of order.
--   settle_payment_day_message: what became of a claimed row, with the totals
--     the group has from it and the time they cover.
--   release_payment_day_message: it was certainly not sent; hand it out again.
--     A row that is neither settled nor released was perhaps sent and is never
--     handed out again; it stops holding the others back after five minutes.
--   queue_late_payment_day: asks for a saved day's payments to be told again.
--   expire_payment_day_messages: drops what waited for three days.
--
-- Non-destructive: a new table, functions, triggers and a policy only. The
-- DROP POLICY / DROP TRIGGER IF EXISTS statements remove only what this file
-- creates, so it can run again. The UPDATEs inside the functions touch only the
-- table created here.

create table if not exists public.payment_day_messages (
  id bigint generated always as identity primary key,
  club_id uuid not null references public.clubs(id) on delete cascade,
  date date not null,
  kind text not null,
  -- The day's totals ([{name, count, total}]): the count's, for a count and a
  -- save that names one; otherwise null until the row is settled.
  services jsonb,
  -- What services cover: payments that come later are looked for in exactly this time.
  counted_from timestamptz,
  counted_until timestamptz,
  -- The saved Terminal amount (save, edit).
  terminal numeric,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  settled_at timestamptz,
  -- sent; failed (refused, or perhaps sent; not sent again); silent (nothing new to tell); expired.
  outcome text,
  -- From this row on, services is what the group is taken to know of the day's payments.
  baseline boolean not null default false,
  constraint payment_day_messages_kind check (kind in ('count', 'save', 'edit', 'late')),
  constraint payment_day_messages_outcome check (outcome in ('sent', 'failed', 'silent', 'expired')),
  constraint payment_day_messages_settled check ((settled_at is null) = (outcome is null))
);
create index if not exists payment_day_messages_club_date on public.payment_day_messages (club_id, date);
create index if not exists payment_day_messages_open on public.payment_day_messages (club_id, id) where settled_at is null;

alter table public.payment_day_messages enable row level security;
-- No browser access. The service role reads the table and writes only through the functions.
revoke all on table public.payment_day_messages from public, anon, authenticated, service_role;
grant select on table public.payment_day_messages to service_role;
drop policy if exists payment_day_messages_service_read on public.payment_day_messages;
create policy payment_day_messages_service_read on public.payment_day_messages for select to service_role using (true);

create or replace function public.queue_payment_day_message()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    if tg_table_name = 'payment_day_counts' then
      insert into public.payment_day_messages (club_id, date, kind, services, counted_from, counted_until)
      values (NEW.club_id, NEW.date, 'count', NEW.services, NEW.counted_from, NEW.counted_until);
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

drop trigger if exists queue_payment_day_message on public.payment_day_counts;
create trigger queue_payment_day_message after insert on public.payment_day_counts
  for each row execute function public.queue_payment_day_message();
drop trigger if exists queue_payment_day_message_insert on public.daily_cash_entries;
create trigger queue_payment_day_message_insert after insert on public.daily_cash_entries
  for each row execute function public.queue_payment_day_message();
drop trigger if exists queue_payment_day_message_update on public.daily_cash_entries;
create trigger queue_payment_day_message_update after update on public.daily_cash_entries
  for each row when (
    NEW.terminal_income is distinct from OLD.terminal_income
    or NEW.date is distinct from OLD.date
    or (NEW.payment_count_id is not null and NEW.payment_count_id is distinct from OLD.payment_count_id)
  )
  execute function public.queue_payment_day_message();

create or replace function public.claim_payment_day_message(p_club_id uuid)
returns setof public.payment_day_messages
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('payment_day_messages:' || p_club_id::text, 0));
  if exists (
    select 1 from public.payment_day_messages sending
    where sending.club_id = p_club_id and sending.settled_at is null and sending.claimed_at > now() - interval '5 minutes'
  ) then
    return;
  end if;
  return query
    update public.payment_day_messages messages set claimed_at = now()
    where messages.id = (
      select waiting.id from public.payment_day_messages waiting
      where waiting.club_id = p_club_id and waiting.settled_at is null and waiting.claimed_at is null
        and waiting.created_at >= now() - interval '3 days'
      order by waiting.id limit 1
    )
    returning messages.*;
end;
$$;
revoke all on function public.claim_payment_day_message(uuid) from public, anon, authenticated;
grant execute on function public.claim_payment_day_message(uuid) to service_role;

create or replace function public.settle_payment_day_message(
  p_id bigint, p_outcome text, p_services jsonb, p_baseline boolean, p_counted_from timestamptz, p_counted_until timestamptz
)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.payment_day_messages messages
  set settled_at = now(), outcome = p_outcome, services = p_services, baseline = p_baseline,
    counted_from = coalesce(p_counted_from, messages.counted_from), counted_until = coalesce(p_counted_until, messages.counted_until)
  where messages.id = p_id and messages.claimed_at is not null and messages.settled_at is null
$$;
revoke all on function public.settle_payment_day_message(bigint, text, jsonb, boolean, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.settle_payment_day_message(bigint, text, jsonb, boolean, timestamptz, timestamptz) to service_role;

create or replace function public.release_payment_day_message(p_id bigint)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.payment_day_messages messages set claimed_at = null where messages.id = p_id and messages.settled_at is null
$$;
revoke all on function public.release_payment_day_message(bigint) from public, anon, authenticated;
grant execute on function public.release_payment_day_message(bigint) to service_role;

create or replace function public.queue_late_payment_day(p_club_id uuid, p_date date)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  insert into public.payment_day_messages (club_id, date, kind)
  select p_club_id, p_date, 'late'
  where not exists (
    select 1 from public.payment_day_messages waiting
    where waiting.club_id = p_club_id and waiting.date = p_date and waiting.settled_at is null and waiting.claimed_at is null
  )
$$;
revoke all on function public.queue_late_payment_day(uuid, date) from public, anon, authenticated;
grant execute on function public.queue_late_payment_day(uuid, date) to service_role;

create or replace function public.expire_payment_day_messages()
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.payment_day_messages messages set settled_at = now(), outcome = 'expired'
  where messages.settled_at is null and messages.claimed_at is null and messages.created_at < now() - interval '3 days'
$$;
revoke all on function public.expire_payment_day_messages() from public, anon, authenticated;
grant execute on function public.expire_payment_day_messages() to service_role;
