-- An expense paid from the reserve is not locked by a collected day.
--
-- 097 closes a business date once its money is collected: its income and
-- expenses can no longer be added, changed or deleted. The lock protects the
-- day's till (Game Club and Bar money) and collected money. An expense paid
-- from the reserve (jamg'arma: its sums, paid_from_reserve, or its USD
-- account, payment_method 'usd') never touches that money, so the owner may
-- record one on a closed day.
--
-- From now on the expenses table has its own lock trigger function:
--   * a row that is a reserve expense both before and after the write
--     (OLD and NEW for an update, the one row for an insert or delete) skips
--     the collected-day check;
--   * every other write is checked exactly as 097's
--     prevent_collected_day_changes() does, so till and collected-money expenses
--     stay locked, and moving an expense between the till and the reserve on
--     a closed day is still refused.
-- Every other reserve check (the reserve's sums and dollars never negative,
-- 136/143/155) still applies. The other locked ledgers keep 097's trigger.
-- No row changes. Re-runnable.

create or replace function public.expense_paid_from_reserve(p_paid_from_reserve boolean, p_payment_method text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_paid_from_reserve, false) or p_payment_method = 'usd'
$$;
revoke all on function public.expense_paid_from_reserve(boolean, text) from public, anon, authenticated;

create or replace function public.prevent_collected_day_expense_changes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' or public.expense_paid_from_reserve(OLD.paid_from_reserve, OLD.payment_method))
    and (tg_op = 'DELETE' or public.expense_paid_from_reserve(NEW.paid_from_reserve, NEW.payment_method)) then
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

drop trigger if exists lock_collected_day on public.expenses;
create trigger lock_collected_day before insert or update or delete on public.expenses
for each row execute function public.prevent_collected_day_expense_changes();
