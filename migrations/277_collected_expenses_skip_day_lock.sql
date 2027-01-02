-- An expense paid from collected money is not locked by a collected day.
--
-- 097 closes a business date once its money is collected, and 199 lets an expense
-- paid from the reserve through, because the reserve is not the day's money.
-- Collected money (expenses.paid_from_collected, 169; the bar's, 201) is not either:
-- it left the till when it was collected, and no till figure of the day counts an
-- expense it paid (method_daily_balances, get_day_close_ledger). So the owner can
-- enter a forgotten expense of a past, closed day from it (the owner, 2 January
-- 2027; docs/plans/close-month.md, slice 1).
--
-- REPLACED, each with the same signature, security, search_path and grants:
--   prevent_collected_day_expense_changes (199): a row paid from the reserve or from
--     collected money, before and after the write, skips the collected-day check.
--     A till expense stays locked, and so does moving an expense between the till and
--     another source. Salary payments, advances and loans from collected money write
--     the same rows (212; expenses_b_salary_paid_from marks them before this trigger),
--     so recording, deleting and correcting them follow.
--   expenses_never_negative (255): moving an expense paid from Game Club collected
--     money to a later month checks what that month's collected money holds. Before, a
--     later date was taken as always fine, but that money is counted month by month, so
--     the move could leave the new month's below zero. Stock purchases check this
--     already (255). Nothing else of the function changes.
--
-- STILL HOLDS: collected money never below zero on that day or later
-- (COLLECTED_INSUFFICIENT), who may pay from it (169), Terminal for the owner only
-- (262), bar money rules (276), no collected bar money before 1 December 2026 (230),
-- where an expense was paid from never changes, the note, no future date. Daily cash,
-- debts, debt payments and exchanges keep their own locks.
--
-- Not destructive: two functions replaced, nothing dropped, no row changed. Re-runnable.

create or replace function public.expense_outside_day_till(p_paid_from_reserve boolean, p_payment_method text, p_paid_from_collected boolean)
returns boolean language sql immutable set search_path = public as $$
  select public.expense_paid_from_reserve(p_paid_from_reserve, p_payment_method) or coalesce(p_paid_from_collected, false)
$$;
revoke all on function public.expense_outside_day_till(boolean, text, boolean) from public, anon, authenticated;

create or replace function public.prevent_collected_day_expense_changes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' or public.expense_outside_day_till(OLD.paid_from_reserve, OLD.payment_method, OLD.paid_from_collected))
    and (tg_op = 'DELETE' or public.expense_outside_day_till(NEW.paid_from_reserve, NEW.payment_method, NEW.paid_from_collected)) then
    if tg_op = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    if tg_op = 'DELETE' and not exists (select 1 from public.clubs where id = OLD.club_id) then
      return OLD;
    end if;
    -- Saving or clearing the club group's Telegram message is bookkeeping, not money.
    if tg_op = 'UPDATE' and (to_jsonb(NEW) - array['telegram_chat_id', 'telegram_message_id', 'updated_at'])
      = (to_jsonb(OLD) - array['telegram_chat_id', 'telegram_message_id', 'updated_at']) then
      return NEW;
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
revoke all on function public.prevent_collected_day_expense_changes() from public, anon, authenticated;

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
    -- A change that spends no more, no earlier, is always fine. Game Club collected
    -- money is counted month by month, so only inside the month; the bar's is one balance.
    if tg_op = 'UPDATE' and old.payment_method = new.payment_method
      and coalesce(old.payment_source, 'game_club') = coalesce(new.payment_source, 'game_club')
      and new.date >= old.date
      and (collected_line = 'bar' or date_trunc('month', new.date) = date_trunc('month', old.date))
      and spent <= spent_before then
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
