-- Bar money cannot be overspent (docs/plans/bar-spending-limit.md).
--
-- Owner, 29 Dec 2026, on Reports' "Bar money now" showing the till 1 579 320
-- short: "do not allow anyone to spend more than what is actually have".
-- Game Club money, collected money and the reserve already refuse it (125, 146,
-- 155, 169, 203); the bar till never did. From now on, for everyone, owners
-- included:
--
--   1. BAR TILL. A stock purchase not paid from collected money, and an expense
--      (salary payments included) of the bar not paid from collected money, the
--      reserve or dollars, is refused when it would leave the bar till below
--      zero on its date or any later day: 146's refusal (INSUFFICIENT_BALANCE)
--      under 146's per-club lock. Not checked, as for Game Club: a cash
--      shortage's expense (the money is already gone), a write without a user,
--      and a change that spends no more, from the same source, no earlier. Nor
--      is what the till never counts: a date before 2026-12-01 (230), or a
--      purchase that cost nothing.
--   2. COLLECTED BAR MONEY. While the till is below zero, what it is short by
--      was really taken from collected bar money, so spending collected bar
--      money leaves at least that much there: collected + least(0, till now),
--      Reports' "Bar money now". Giving a collection back (delete_money_collection)
--      moves both sides equally and is checked against collected money alone, as
--      before.
--   3. THE RESERVE. Bar money put into the reserve from the till, and a bar
--      return that is deleted again, are refused the same way (rule 1's checks
--      and exceptions). The owner's bar deposit takes what the till holds, then
--      collected bar money up to rule 2; more than both hold is refused.
--   4. COLLECTING. 205 added stock bought after the last counted day back to
--      what a collection may take, because such stock was taken to be paid from
--      sales not counted yet. With rule 1 it was paid from counted money, so
--      nothing is added back any more: 'till' equals 'shown_till'.
--
-- Lowering a saved stock count is a correction, not spending: never refused.
--
-- REPLACES FINANCIAL FUNCTIONS (signature, security definer, search_path, revokes
-- and grants kept; every Game Club and dollar result unchanged):
--   expenses_never_negative (201)          rule 1
--   stock_purchases_never_negative (203)   rule 1
--   assert_collected_never_negative (169)  rule 2, for 'bar'
--   money_collections_never_negative (169) rule 2's exception for a collection given back
--   bar_till_cap_balances (230)            rule 4: the till's own balances
--   get_collection_balances (225)          one more key, bar.collected_spendable:
--                                          rule 2 in whole sums, 0 at least
--   owner_reserve_never_negative (201)     rule 3
--   deposit_bar_profit_to_reserve (201)    rule 3: its part from collected bar money
--                                          is at most collected_spendable, and what
--                                          neither holds is refused
--                                          (INSUFFICIENT_BALANCE), no longer taken
--                                          out of the till unchecked
--   owner_bot_amount_limit (193)           the bot offers for the bar's reserve no
--                                          more than the till and collected hold
--   owner_bot_confirm_any (193)            the bar's reserve goes through
--                                          deposit_bar_profit_to_reserve, so it works
--                                          once the bar's cash was collected; same
--                                          request id, one mark for the whole sum
--   owner_bot_undo_any (193)               undoes both parts of such a deposit
--
-- NEW FUNCTIONS (internal, no API role may call them):
--   bar_till_shortage(club)                how far the till is below zero now, else 0
--   assert_collected_covered(club, method, from, less_till_shortage)
--                                          169's check, with or without rule 2
--
-- FOLLOW UNCHANGED: method_daily_lowest_balance, method_spendable_from (205),
-- assert_method_never_negative (146), collect_money (251), delete_owner_profit_carryover
-- (234) and the owner's withdrawals from collected money (218), through the
-- functions above. get_day_close_ledger (250) reads the till's own balances
-- already, so a day's close collects what it did.
--
-- No row is inserted, changed or removed: a till that is short today stays short,
-- and takes no more spending until its sales or a collection given back cover it.
-- No table, constraint, policy or trigger is added or dropped. Re-runnable.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- How far the bar till's running balance is below zero now; 0 while it is not.
create or replace function public.bar_till_shortage(p_club_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select greatest(0, -coalesce((
    select d.balance from public.method_daily_balances(p_club_id, 'bar', date '2026-12-01', 'till') d
    order by d.day desc limit 1), 0))
$$;
revoke all on function public.bar_till_shortage(uuid) from public, anon, authenticated;

-- 169's check of collected money, less what the bar till is short by when asked.
create or replace function public.assert_collected_covered(p_club_id uuid, p_method text, p_from date, p_less_till_shortage boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  lowest numeric;
begin
  if auth.uid() is null or p_club_id is null or p_method is null or p_from is null then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || p_club_id::text, 0));
  lowest := public.collected_daily_lowest_balance(p_club_id, p_method, p_from);
  if p_less_till_shortage and p_method = 'bar' then
    lowest := lowest - public.bar_till_shortage(p_club_id);
  end if;
  if lowest < 0 then
    raise exception 'Insufficient collected money: % would be negative by %', p_method, -lowest
      using errcode = 'P0001', hint = 'COLLECTED_INSUFFICIENT';
  end if;
end;
$$;
revoke all on function public.assert_collected_covered(uuid, text, date, boolean) from public, anon, authenticated;

-- 169, where collected bar money also covers what the bar till is short by.
create or replace function public.assert_collected_never_negative(p_club_id uuid, p_method text, p_from date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.assert_collected_covered(p_club_id, p_method, p_from, true);
end;
$$;
revoke all on function public.assert_collected_never_negative(uuid, text, date) from public, anon, authenticated;

-- 169: giving a collection back is never refused for the till's shortage, which it makes smaller.
create or replace function public.money_collections_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform public.assert_method_never_negative(new.club_id, new.payment_method, new.date);
  else
    perform public.assert_collected_covered(old.club_id, old.payment_method, old.date, false);
  end if;
  return null;
end;
$$;
revoke all on function public.money_collections_never_negative() from public, anon, authenticated;

-- 201, with bar money still in the till checked against the bar till.
create or replace function public.expenses_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  spent numeric := case when new.payment_method = 'usd' then new.usd_amount else new.amount end;
  spent_before numeric;
  -- Collected money's line: the bar has one of its own, Game Club one per method.
  collected_line text := case when coalesce(new.payment_source, 'game_club') = 'bar' then 'bar' else new.payment_method end;
begin
  if tg_op = 'UPDATE' then
    spent_before := case when old.payment_method = 'usd' then old.usd_amount else old.amount end;
  end if;
  if new.paid_from_collected then
    if tg_op = 'UPDATE' and old.payment_method = new.payment_method
      and coalesce(old.payment_source, 'game_club') = coalesce(new.payment_source, 'game_club')
      and new.date >= old.date and spent <= spent_before then
      return null;
    end if;
    perform public.assert_collected_never_negative(new.club_id, collected_line, new.date);
    return null;
  end if;
  -- Paid by the reserve, or a shortage already gone.
  if new.cash_shortage_id is not null or new.paid_from_reserve then
    return null;
  end if;
  -- The bar till: one pot whatever the method, counted from 2026-12-01 (230).
  if coalesce(new.payment_source, 'game_club') = 'bar' and new.payment_method is distinct from 'usd' then
    if new.date < date '2026-12-01' then
      return null;
    end if;
    -- A change that spends no more of the till's money, no earlier, is always fine.
    if tg_op = 'UPDATE'
      and old.club_id = new.club_id
      and old.payment_source = 'bar' and old.payment_method is distinct from 'usd'
      and not old.paid_from_reserve
      and old.cash_shortage_id is null
      and old.date >= date '2026-12-01' and new.date >= old.date
      and spent <= spent_before then
      return null;
    end if;
    perform public.assert_method_never_negative(new.club_id, 'bar', new.date);
    return null;
  end if;
  -- A change that spends no more, from the same method, no earlier, is always fine.
  if tg_op = 'UPDATE'
    and public.expense_method_bucket(old.payment_method) = public.expense_method_bucket(new.payment_method)
    and coalesce(old.payment_source, 'game_club') = coalesce(new.payment_source, 'game_club')
    and not old.paid_from_reserve
    and old.cash_shortage_id is null
    and new.date >= old.date
    and spent <= spent_before then
    return null;
  end if;
  perform public.assert_method_never_negative(new.club_id, public.expense_method_bucket(new.payment_method), new.date);
  return null;
end;
$$;
revoke all on function public.expenses_never_negative() from public, anon, authenticated;

-- 203, with a purchase paid from the bar till checked against it.
create or replace function public.stock_purchases_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  spent numeric := coalesce(new.quantity, 0) * coalesce(new.cost_price, 0);
  spent_before numeric;
begin
  -- Stock that cost nothing takes no money, also while the till is short.
  if spent <= 0 then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    spent_before := coalesce(old.quantity, 0) * coalesce(old.cost_price, 0);
  end if;
  if new.paid_from_collected then
    -- A change that spends no more, later in the same month, is always fine.
    if tg_op = 'UPDATE'
      and new.date >= old.date
      and date_trunc('month', new.date) = date_trunc('month', old.date)
      and spent <= spent_before then
      return null;
    end if;
    perform public.assert_collected_never_negative(new.club_id, 'bar', new.date);
    return null;
  end if;
  -- The bar till is counted from 2026-12-01 (230).
  if new.date < date '2026-12-01' then
    return null;
  end if;
  -- A change that spends no more of the till's money, no earlier, is always fine.
  if tg_op = 'UPDATE'
    and old.club_id = new.club_id
    and not old.paid_from_collected
    and old.date >= date '2026-12-01' and new.date >= old.date
    and spent <= spent_before then
    return null;
  end if;
  perform public.assert_method_never_negative(new.club_id, 'bar', new.date);
  return null;
end;
$$;
revoke all on function public.stock_purchases_never_negative() from public, anon, authenticated;

-- 230 without the stock added back: what a collection may take is what the till holds.
create or replace function public.bar_till_cap_balances(p_club_id uuid, p_from date)
returns table(day date, balance numeric) language sql stable security definer set search_path = public as $$
  select b.day, b.balance from public.method_daily_balances(p_club_id, 'bar', p_from, 'till') b
$$;
revoke all on function public.bar_till_cap_balances(uuid, date) from public, anon, authenticated;

-- 225, with what collected bar money can still pay.
create or replace function public.get_collection_balances(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  result jsonb := '{}'::jsonb;
  method text;
  bar_collected numeric;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;
  foreach method in array array['cash', 'terminal', 'card', 'playstation'] loop
    result := result || jsonb_build_object(method, jsonb_build_object(
      'till', public.method_spendable_from(p_club_id, method, p_date, 'till'),
      'collected', public.method_spendable_from(p_club_id, method, p_date, 'collected')));
  end loop;
  bar_collected := public.method_spendable_from(p_club_id, 'bar', p_date, 'collected');
  -- The bar till can hold a fraction (stock bought at a fractional cost
  -- price) and collect_money takes whole sums: offer whole sums, as 198 does.
  -- 'till' is what a collection may take and 'shown_till' what the till holds,
  -- the same since 255. 'collected' is what the collector holds;
  -- 'collected_spendable' what it can still pay while the till is short (255).
  return result || jsonb_build_object('bar', jsonb_build_object(
    'till', floor(public.method_spendable_from(p_club_id, 'bar', p_date, 'till')),
    'shown_till', floor(public.bar_till_shown_from(p_club_id, p_date)),
    'collected', floor(bar_collected),
    'collected_spendable', greatest(0, floor(bar_collected - public.bar_till_shortage(p_club_id))),
    'month_sales', (
      select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date >= date_trunc('month', p_date)::date and s.date <= p_date)));
end;
$$;
revoke all on function public.get_collection_balances(uuid, date) from public, anon;
grant execute on function public.get_collection_balances(uuid, date) to authenticated;

-- 201, with bar money still in the till checked against the bar till too: a
-- deposit takes it out, deleting a return takes it back.
create or replace function public.owner_reserve_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  entry public.owner_reserve_entries := case when tg_op = 'INSERT' then new else old end;
begin
  if (tg_op = 'INSERT') <> (entry.kind = 'deposit') then
    return null;
  end if;
  if entry.source = 'bar' then
    if entry.from_collected then
      perform public.assert_collected_never_negative(entry.club_id, 'bar', entry.entry_date);
    elsif entry.entry_date >= date '2026-12-01' then
      -- The bar till is counted from 2026-12-01 (230).
      perform public.assert_method_never_negative(entry.club_id, 'bar', entry.entry_date);
    end if;
    return null;
  end if;
  if entry.source <> 'game_club' or entry.payment_method not in ('cash', 'terminal', 'card', 'playstation') then
    return null;
  end if;
  if entry.from_collected then
    perform public.assert_collected_never_negative(entry.club_id, entry.payment_method, entry.entry_date);
  else
    perform public.assert_method_never_negative(entry.club_id, entry.payment_method, entry.entry_date);
  end if;
  return null;
end;
$$;
revoke all on function public.owner_reserve_never_negative() from public, anon, authenticated;

-- 201: the till first, then collected bar money up to what it can still pay
-- (rule 2). What both cannot cover is refused.
create or replace function public.deposit_bar_profit_to_reserve(
  p_club_id uuid, p_id uuid, p_period_month date, p_amount numeric,
  p_comment text default null, p_date date default null
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  collected_id uuid;
  on_day date;
  till numeric;
  collected numeric;
  till_room numeric;
  collected_part numeric;
  stored_count int;
  stored_amount numeric;
  stored_matches boolean;
  available numeric;
begin
  if auth.uid() is null or p_club_id is null or p_id is null or p_period_month is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount) or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_period_month <> date_trunc('month', p_period_month)::date then
    -- Not an owner's well-formed bar deposit: the original RPC decides (and refuses what it must).
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount, p_comment, p_date);
  end if;

  on_day := coalesce(p_date, greatest(p_period_month,
    least(public.club_business_date(p_club_id), (p_period_month + interval '1 month - 1 day')::date)));
  if date_trunc('month', on_day)::date <> p_period_month or on_day > public.club_business_date(p_club_id) then
    raise exception 'The reserve date must be in the chosen month and not in the future.' using errcode = '22008';
  end if;
  if p_period_month > date_trunc('month', public.club_business_date(p_club_id))::date then
    raise exception 'Owner profit cannot be reserved from a future month.' using errcode = '22008';
  end if;
  collected_id := md5(p_id::text || ':collected')::uuid;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':bar:' || p_period_month::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || p_club_id::text, 0));

  select count(*), coalesce(sum(amount), 0),
      coalesce(bool_and(kind = 'deposit' and source = 'bar' and payment_method is null
        and period_month = p_period_month and (p_date is null or entry_date = p_date)), true)
    into stored_count, stored_amount, stored_matches
    from public.owner_reserve_entries where club_id = p_club_id and id in (p_id, collected_id);
  if stored_count > 0 then
    if not stored_matches or stored_amount <> p_amount then
      raise exception 'This request has already been used for a different reserve entry.'
        using hint = 'reserve_request_reused';
    end if;
    return false;
  end if;

  available := public.owner_profit_bucket_available(p_club_id, 'bar', null, p_period_month);
  if p_amount > available then
    raise exception 'The reserve deposit (%) exceeds the available bar balance (%) for %',
      p_amount, greatest(available, 0), p_period_month
      using errcode = '23514', hint = 'reserve_exceeds_available';
  end if;

  till := floor(public.method_spendable_from(p_club_id, 'bar', on_day, 'till'));
  till_room := greatest(till, 0);
  collected := greatest(floor(coalesce(public.method_spendable_from(p_club_id, 'bar', on_day, 'collected'), 0)
    - public.bar_till_shortage(p_club_id)), 0);
  -- Before 2026-12-01 neither counts the bar's money (230): an ordinary deposit, as before.
  if on_day >= date '2026-12-01' and p_amount > till_room + collected then
    raise exception 'Insufficient payment method balance: the bar till and collected bar money hold % on %, less than the deposit (%)',
      till_room + collected, on_day, p_amount
      using errcode = 'P0001', hint = 'INSUFFICIENT_BALANCE';
  end if;
  collected_part := case when p_amount <= till_room then 0 else least(p_amount - till_room, collected) end;
  if collected_part <= 0 then
    return public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount, p_comment, on_day);
  end if;

  if p_amount - collected_part > 0 then
    perform public.move_owner_profit_to_reserve(p_club_id, p_id, p_period_month, 'bar', null, p_amount - collected_part, p_comment, on_day);
  else
    collected_id := p_id;
  end if;
  perform public.move_collected_to_reserve(p_club_id, collected_id, on_day, 'bar', collected_part, p_comment);
  return true;
end;
$$;
revoke all on function public.deposit_bar_profit_to_reserve(uuid, uuid, date, numeric, text, date) from public, anon;
grant execute on function public.deposit_bar_profit_to_reserve(uuid, uuid, date, numeric, text, date) to authenticated, service_role;

-- 193, where the bar's reserve offer is also capped by what the bar holds.
create or replace function public.owner_bot_amount_limit(p_club_id uuid, p_date date, p_side text, p_method text, p_action text)
returns numeric
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  in_till numeric;
  sales numeric;
  reservable numeric;
  held jsonb;
  in_bar numeric;
begin
  if exists (
    select 1 from public.owner_money_handovers handovers
    where handovers.club_id = p_club_id and handovers.business_date = p_date and handovers.undone_at is null
      and handovers.side = p_side and handovers.payment_method is not distinct from p_method
  ) then
    raise exception 'This money has already been marked.' using errcode = 'P0001', hint = 'owner_bot_already_marked';
  end if;

  if p_side = 'game_club' then
    in_till := floor(coalesce((public.get_collection_balances(p_club_id, p_date) -> p_method ->> 'till')::numeric, 0));
    if in_till <= 0 then
      raise exception 'Nothing of this method is left in the till.' using errcode = 'P0001', hint = 'owner_bot_nothing_in_till';
    end if;
    return in_till;
  end if;

  sales := public.owner_bot_bar_sales(p_club_id, p_date);
  if sales <= 0 then
    raise exception 'The bar sold nothing that day.' using errcode = 'P0001', hint = 'owner_bot_nothing_in_bar';
  end if;
  if p_action = 'left' then
    return sales;
  end if;
  reservable := floor(coalesce(public.owner_profit_bucket_available(p_club_id, 'bar', null, date_trunc('month', p_date)::date), 0));
  if reservable <= 0 then
    raise exception 'The month''s bar profit allows no reserve deposit.' using errcode = 'P0001', hint = 'owner_bot_bar_reserve_unavailable';
  end if;
  if p_date >= date '2026-12-01' then
    -- What deposit_bar_profit_to_reserve can take: the bar till, then collected bar money.
    held := public.get_collection_balances(p_club_id, p_date) -> 'bar';
    in_bar := (held ->> 'till')::numeric + (held ->> 'collected_spendable')::numeric;
    if in_bar <= 0 then
      raise exception 'Insufficient payment method balance: the bar till and collected bar money hold nothing' using errcode = 'P0001', hint = 'INSUFFICIENT_BALANCE';
    end if;
    reservable := least(reservable, in_bar);
  end if;
  return least(sales, reservable);
end;
$$;
revoke all on function public.owner_bot_amount_limit(uuid, date, text, text, text) from public, anon, authenticated, service_role;

-- 193, with the bar's reserve taken from the till and collected bar money.
create or replace function public.owner_bot_confirm_any(
  p_telegram_user_id bigint, p_choice_id uuid, p_chat_id bigint default null, p_message_id bigint default null
) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  confirmed jsonb;
  single public.owner_bot_pending_actions;
  choice public.owner_bot_steps;
  owner_id uuid;
  saved_id uuid := null;
  status text := 'already_saved';
  item record;
  inserted uuid;
begin
  select * into single from public.owner_bot_pending_actions candidate where candidate.id = p_choice_id;
  if single.id is not null then
    -- One Game Club method: 192 as it is, after the reserve bucket lock for a
    -- reserve of this account's unsaved choice (192 itself refuses the rest).
    if single.action = 'reserve' and single.used_at is null and single.telegram_user_id = p_telegram_user_id then
      perform public.owner_bot_act_as(p_telegram_user_id, single.club_id);
      perform public.owner_bot_reserve_bucket_lock(single.club_id, single.business_date);
    end if;
    confirmed := public.owner_bot_confirm(p_telegram_user_id, p_choice_id, p_chat_id, p_message_id);
    owner_id := public.owner_bot_act_as(p_telegram_user_id, (confirmed ->> 'club_id')::uuid);
    return confirmed
      || public.owner_bot_day_extras(p_telegram_user_id, owner_id, (confirmed ->> 'club_id')::uuid, (confirmed ->> 'business_date')::date)
      || jsonb_build_object('result', (confirmed -> 'result') || jsonb_build_object('side', 'game_club', 'group', false));
  end if;

  choice := public.owner_bot_step_row(p_telegram_user_id, p_choice_id, true);
  owner_id := public.owner_bot_act_as(p_telegram_user_id, choice.club_id);
  saved_id := choice.handover_id;

  if choice.used_at is not null then
    if exists (select 1 from public.owner_money_handovers handovers where handovers.id = saved_id and handovers.undone_at is not null) then
      status := 'already_undone';
    end if;
  else
    if choice.expires_at <= now() then
      raise exception 'This confirmation is no longer valid.' using errcode = 'P0002', hint = 'owner_bot_expired';
    end if;

    if choice.kind = 'bar_choice' then
      perform public.owner_bot_mark_lock(choice.club_id, choice.business_date, 'bar');
      if exists (
        select 1 from public.owner_money_handovers handovers
        where handovers.club_id = choice.club_id and handovers.business_date = choice.business_date
          and handovers.side = 'bar' and handovers.undone_at is null and handovers.request_id <> choice.request_id
      ) then
        raise exception 'This money has already been marked.' using errcode = 'P0001', hint = 'owner_bot_already_marked';
      end if;
      if choice.action = 'reserve' then
        -- The till's part takes the choice's request id as its own id, collected bar money's one
        -- derived from it (or the id itself when the till gives nothing): owner_bot_undo_any deletes both.
        perform public.deposit_bar_profit_to_reserve(choice.club_id, choice.request_id,
          date_trunc('month', choice.business_date)::date, choice.amount, 'Telegram', choice.business_date);
      end if;
      insert into public.owner_money_handovers
        (club_id, business_date, side, payment_method, amount, action, request_id, telegram_chat_id, telegram_message_id, created_by)
      values (choice.club_id, choice.business_date, 'bar', null, choice.amount, choice.action,
        choice.request_id, p_chat_id, p_message_id, owner_id)
      on conflict on constraint owner_money_handovers_request do nothing
      returning id into saved_id;
      if saved_id is null then
        select handovers.id into saved_id from public.owner_money_handovers handovers
        where handovers.club_id = choice.club_id and handovers.request_id = choice.request_id;
      end if;
    else
      -- The reserve bucket first (see owner_bot_reserve_bucket_lock), then every
      -- method's mark lock in the same order, then all or nothing.
      if choice.action = 'reserve' then
        perform public.owner_bot_reserve_bucket_lock(choice.club_id, choice.business_date);
      end if;
      for item in
        select listed.value ->> 'payment_method' as method
        from jsonb_array_elements(choice.items) listed
        order by array_position(array['cash', 'terminal', 'card', 'playstation'], listed.value ->> 'payment_method')
      loop
        perform public.owner_bot_mark_lock(choice.club_id, choice.business_date, item.method);
      end loop;
      if exists (
        select 1 from public.owner_money_handovers handovers
        join jsonb_array_elements(choice.items) listed on listed.value ->> 'payment_method' = handovers.payment_method
        where handovers.club_id = choice.club_id and handovers.business_date = choice.business_date
          and handovers.side = 'game_club' and handovers.undone_at is null
          and handovers.group_id is distinct from choice.request_id
      ) then
        raise exception 'This money has already been marked.' using errcode = 'P0001', hint = 'owner_bot_already_marked';
      end if;

      for item in
        select listed.value ->> 'payment_method' as method,
          (listed.value ->> 'amount')::numeric as amount,
          (listed.value ->> 'request_id')::uuid as request_id
        from jsonb_array_elements(choice.items) listed
        order by array_position(array['cash', 'terminal', 'card', 'playstation'], listed.value ->> 'payment_method')
      loop
        perform public.collect_money(choice.club_id, item.request_id, choice.business_date,
          jsonb_build_object(item.method, item.amount), 'Telegram');
        if choice.action = 'reserve' then
          perform public.move_collected_to_reserve(choice.club_id, item.request_id, choice.business_date,
            item.method, item.amount, 'Telegram');
        end if;
        inserted := null;
        insert into public.owner_money_handovers
          (club_id, business_date, side, payment_method, amount, action, request_id, group_id,
            telegram_chat_id, telegram_message_id, created_by)
        values (choice.club_id, choice.business_date, 'game_club', item.method, item.amount, choice.action,
          item.request_id, choice.request_id, p_chat_id, p_message_id, owner_id)
        on conflict on constraint owner_money_handovers_request do nothing
        returning id into inserted;
        if inserted is null then
          select handovers.id into inserted from public.owner_money_handovers handovers
          where handovers.club_id = choice.club_id and handovers.request_id = item.request_id;
        end if;
        saved_id := coalesce(saved_id, inserted);
      end loop;
    end if;

    update public.owner_bot_steps set used_at = now(), handover_id = saved_id where id = choice.id;
    status := 'saved';
  end if;

  return public.owner_bot_full_day(p_telegram_user_id, owner_id, choice.club_id, choice.business_date)
    || jsonb_build_object('result', jsonb_build_object(
      'status', status,
      'handover_id', saved_id,
      'side', choice.side,
      'payment_method', null,
      'action', choice.action,
      'amount', choice.amount,
      'group', choice.kind = 'all_choice'));
end;
$$;
revoke all on function public.owner_bot_confirm_any(bigint, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.owner_bot_confirm_any(bigint, uuid, bigint, bigint) to service_role;

-- 193, undoing both parts of a bar deposit.
create or replace function public.owner_bot_undo_any(p_telegram_user_id bigint, p_handover_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  handover public.owner_money_handovers;
  undone jsonb;
  owner_id uuid;
  member public.owner_money_handovers;
  total numeric := 0;
  status text := 'already_undone';
  entry_id uuid;
begin
  select * into handover from public.owner_money_handovers candidate where candidate.id = p_handover_id;
  if handover.id is null then
    raise exception 'This button is no longer valid.' using errcode = 'P0002', hint = 'owner_bot_expired';
  end if;

  if handover.side = 'game_club' and handover.group_id is null then
    -- One Game Club method: 192 as it is.
    undone := public.owner_bot_undo(p_telegram_user_id, p_handover_id);
    owner_id := public.owner_bot_act_as(p_telegram_user_id, handover.club_id);
    return undone
      || public.owner_bot_day_extras(p_telegram_user_id, owner_id, handover.club_id, handover.business_date)
      || jsonb_build_object('result', (undone -> 'result') || jsonb_build_object('side', 'game_club', 'group', false));
  end if;

  owner_id := public.owner_bot_act_as(p_telegram_user_id, handover.club_id);
  if handover.created_by is distinct from owner_id then
    raise exception 'Only the owner who saved this can undo it here.' using errcode = '42501', hint = 'owner_bot_forbidden';
  end if;

  -- The mark, or every mark of its group, locked in id order.
  for member in
    select * from public.owner_money_handovers candidate
    where candidate.club_id = handover.club_id
      and (candidate.id = handover.id or (handover.group_id is not null and candidate.group_id = handover.group_id))
    order by candidate.id
    for update
  loop
    total := total + member.amount;
    if member.undone_at is null then
      status := 'undone';
    end if;
  end loop;

  if status = 'undone' then
    if handover.created_at + interval '10 minutes' <= now() then
      raise exception 'Undo is possible for 10 minutes only.' using errcode = 'P0001', hint = 'owner_bot_undo_expired';
    end if;
    if handover.action not in ('collected', 'reserve', 'left') then
      raise exception 'This mark cannot be undone from the bot.' using errcode = 'P0001', hint = 'owner_bot_cannot_undo';
    end if;
    for member in
      select * from public.owner_money_handovers candidate
      where candidate.club_id = handover.club_id and candidate.undone_at is null
        and (candidate.id = handover.id or (handover.group_id is not null and candidate.group_id = handover.group_id))
      order by candidate.id
    loop
      -- An owner may already have undone a part in the app; then only the mark is left.
      if member.action = 'reserve' then
        -- The bar's deposit may be two entries (deposit_bar_profit_to_reserve): the till's part and
        -- collected bar money's, whose id is derived from the request's.
        for entry_id in
          select entries.id from public.owner_reserve_entries entries
          where entries.club_id = member.club_id
            and (entries.id = member.request_id
              or (member.side = 'bar' and entries.id = md5(member.request_id::text || ':collected')::uuid))
          order by entries.id
        loop
          perform public.delete_owner_reserve_entry(member.club_id, entry_id);
        end loop;
      end if;
      if member.side = 'game_club' then
        perform public.delete_money_collection(member.club_id, member.request_id);
      end if;
      update public.owner_money_handovers set undone_at = now() where id = member.id;
    end loop;
  end if;

  return public.owner_bot_full_day(p_telegram_user_id, owner_id, handover.club_id, handover.business_date)
    || jsonb_build_object('result', jsonb_build_object(
      'status', status,
      'handover_id', handover.id,
      'side', handover.side,
      'payment_method', case when handover.group_id is null then handover.payment_method end,
      'action', handover.action,
      'amount', total,
      'group', handover.group_id is not null));
end;
$$;
revoke all on function public.owner_bot_undo_any(bigint, uuid) from public, anon, authenticated;
grant execute on function public.owner_bot_undo_any(bigint, uuid) to service_role;
