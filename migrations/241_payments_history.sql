-- Online payments over any period, and the import of old messages
-- (docs/plans/click-payments-history.md). For checking only, as in 238.
--
--   monitored_payments.imported_at: when the import saved the row; null for
--     every payment the webhook saved. A payment is not late news for the club's
--     group because it was imported (queueLatePaymentDays, 240): this is how the
--     two are told apart.
--   get_online_payment_totals: a club's payments in any number of ranges, summed
--     here and read in one moment, so a long period is never cut at the API's
--     1000 rows and no payment saved meanwhile is in one range only.
--   payments_bot_import: saves past payments of a group (npm run
--     payments-bot:import). The sibling of payments_bot_save: the same lock, the
--     same key, the club and source of the group's link. It only ever adds
--     payments. A row that is already there, counted or held, is not touched; no
--     service, group, flag or message for the group or the admin is written.
--
-- Non-destructive: one nullable column and two new functions. It can run again.

alter table public.monitored_payments add column if not exists imported_at timestamptz;

-- One value, not a set of rows, which the API would cut at 1000. Each element is
-- the payments of one range (its place, from 0), source, group and service
-- number, in the order of their first payment; a range without payments has
-- none. p_imported_before, per range: leaves out what was imported at that
-- moment or later; null leaves nothing out.
create or replace function public.get_online_payment_totals(
  p_club_id uuid, p_from timestamptz[], p_to timestamptz[], p_imported_before timestamptz[] default null
)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'range', totals.place - 1, 'source', totals.source, 'telegram_chat_id', totals.telegram_chat_id,
    'service_number', totals.service_number, 'payment_count', totals.payment_count, 'total', totals.total
  ) order by totals.first_paid_at, totals.source, totals.place), '[]'::jsonb)
  from (
    select ranges.place, payments.source, payments.telegram_chat_id, payments.service_number,
      count(*) as payment_count, sum(payments.amount) as total, min(payments.paid_at) as first_paid_at
    from unnest(p_from, p_to, p_imported_before) with ordinality as ranges(starts, ends, imported_before, place)
    join public.monitored_payments payments
      on payments.club_id = p_club_id and payments.paid_at >= ranges.starts and payments.paid_at < ranges.ends
    where payments.imported_at is null or ranges.imported_before is null or payments.imported_at < ranges.imported_before
    group by ranges.place, payments.source, payments.telegram_chat_id, payments.service_number
  ) as totals
$$;
revoke all on function public.get_online_payment_totals(uuid, timestamptz[], timestamptz[], timestamptz[]) from public, anon, authenticated;
grant execute on function public.get_online_payment_totals(uuid, timestamptz[], timestamptz[], timestamptz[]) to service_role;

-- p_payments: [{payment_id, amount, paid_at, service_number, message_id}], all
-- of the bot p_service_id. status:
--   imported    saved: new ones. already_saved: were there with the same facts,
--               or, held or counted, in another group of the club.
--               conflicting: there with another amount or time, or counted for
--               another club; the first one stays, as in payments_bot_save.
--   not_linked  the group has no club, or its source is not this bot (it waits
--               for its bot too): nothing is saved. Without a link there is no
--               telling a payment bot from a person who copied its message.
create or replace function public.payments_bot_import(p_chat_id bigint, p_service_id bigint, p_payments jsonb)
returns table(status text, saved integer, already_saved integer, conflicting integer)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  linked public.payment_groups%rowtype;
  given_count integer;
  saved_count integer;
  conflict_count integer;
begin
  perform public.payments_bot_lock_group(p_chat_id);
  select * into linked from public.payment_groups groups where groups.telegram_chat_id = p_chat_id;
  if (linked.service_id = p_service_id) is not true then
    return query select 'not_linked', 0, 0, 0;
    return;
  end if;

  with given as (
    select * from jsonb_to_recordset(p_payments)
      as item(payment_id text, amount numeric, paid_at timestamptz, service_number integer, message_id bigint)
  ), added as (
    insert into public.monitored_payments
      (service_id, payment_id, amount, paid_at, service_number, club_id, source, telegram_chat_id, telegram_message_id, imported_at)
    select p_service_id, given.payment_id, given.amount, given.paid_at, given.service_number,
      linked.club_id, linked.source, p_chat_id, given.message_id, now()
    from given
    on conflict on constraint monitored_payments_once do nothing
    returning 1
  ), conflicts as (
    -- The rows as they were before this statement: what it adds is not among them.
    select 1 from given
    join public.monitored_payments payments on payments.service_id = p_service_id and payments.payment_id = given.payment_id
    where payments.amount <> given.amount or payments.paid_at <> given.paid_at
      or (payments.club_id <> linked.club_id and payments.telegram_chat_id <> p_chat_id)
  )
  select (select count(*) from given), (select count(*) from added), (select count(*) from conflicts)
  into given_count, saved_count, conflict_count;
  return query select 'imported', saved_count, given_count - saved_count - conflict_count, conflict_count;
end;
$$;
revoke all on function public.payments_bot_import(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.payments_bot_import(bigint, bigint, jsonb) to service_role;
