-- How often the payments bot answers /payments in a Telegram group
-- (docs/plans/payments-bot-one-bot.md, slices 4 and 5): the same question once
-- in 30 seconds, and at most 6 answers in a minute per group.
--
-- The webhook runs as serverless functions, so a counter in memory would differ
-- between instances and reset with each cold start; it lives here instead.
--
--   payments_bot_group_replies: one row per group that was answered, with its
--     answers of the last minute, never more than 6, so it does not grow. Of a
--     question it has a four-digit mark, which cannot tell what was written; no
--     person, text or figure. No role reads or writes it but through the function.
--   payments_bot_claim_group_reply(group, question's mark): service role only;
--     true when the bot may answer now, which takes one of the 6 places.
--
-- Non-destructive: a new table and a new function. It can run again.

create table if not exists public.payments_bot_group_replies (
  telegram_chat_id bigint primary key,
  questions text[] not null default '{}',
  replied_at timestamptz[] not null default '{}',
  constraint payments_bot_group_replies_is_group check (telegram_chat_id < 0),
  constraint payments_bot_group_replies_few check (cardinality(questions) <= 6 and cardinality(questions) = cardinality(replied_at))
);

alter table public.payments_bot_group_replies enable row level security;
revoke all on table public.payments_bot_group_replies from public, anon, authenticated, service_role;

create or replace function public.payments_bot_claim_group_reply(p_chat_id bigint, p_question text)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  replies public.payments_bot_group_replies%rowtype;
  asked_at timestamptz;
begin
  if p_chat_id is null or p_chat_id >= 0 or p_question is null or p_question !~ '^[0-9a-f]{4}$' then
    raise exception 'A group and the mark of a question are required.' using errcode = '22023';
  end if;

  insert into public.payments_bot_group_replies (telegram_chat_id) values (p_chat_id) on conflict (telegram_chat_id) do nothing;
  -- One claim at a time per group; the moment is read once the row is ours.
  select * into replies from public.payments_bot_group_replies where telegram_chat_id = p_chat_id for update;
  asked_at := clock_timestamp();

  select coalesce(array_agg(answered.question order by answered.at), '{}'), coalesce(array_agg(answered.at order by answered.at), '{}')
  into replies.questions, replies.replied_at
  from unnest(replies.questions, replies.replied_at) as answered(question, at)
  where answered.at > asked_at - interval '1 minute';

  if cardinality(replies.questions) >= 6 or exists (
    select 1 from unnest(replies.questions, replies.replied_at) as answered(question, at)
    where answered.question = p_question and answered.at > asked_at - interval '30 seconds'
  ) then
    return false;
  end if;

  update public.payments_bot_group_replies
  set questions = replies.questions || p_question, replied_at = replies.replied_at || asked_at
  where telegram_chat_id = p_chat_id;
  return true;
end;
$$;
revoke all on function public.payments_bot_claim_group_reply(bigint, text) from public, anon, authenticated;
grant execute on function public.payments_bot_claim_group_reply(bigint, text) to service_role;
