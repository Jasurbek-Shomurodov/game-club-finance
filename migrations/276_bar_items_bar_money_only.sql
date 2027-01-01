-- Only bar money buys bar items (docs/modules/bar-stock-purchase.md PUR-R57,
-- docs/modules/reports.md REP-R102).
--
-- Owner, 2 Jan 2027: "Do not allow to use game club money for bar buy backs
-- only bar money can buy bar items."
--
-- Bar customers pay in cash only (201), so bar money is cash: what Terminal and
-- Card hold is Game Club money. Until now a bar purchase could still be saved as
-- paid by Terminal or Card, and hot dog ingredients as a Game Club expense.
--
-- From now on a signed-in user, the owner included, cannot record:
--   1. a stock purchase paid by anything but cash;
--   2. an expense of the bar (not a salary or a shortage) paid by anything but cash;
--   3. a hot dog expense paid with Game Club money, in the till or collected.
-- Refused with 23514, hint bar_money_only. Not refused: what the owner reserve or
-- its dollars pay, a write without a user, and an update that leaves these
-- columns as they were (the Telegram message of an expense saved earlier).
--
-- Additive: two functions and two triggers. No row is read or written, and past
-- records stay as they are.

-- Give up rather than wait on (or deadlock with) a member's save.
set local lock_timeout = '5s';

create or replace function public.guard_bar_purchase_money()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.payment_method is not distinct from 'cash' or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.payment_method is not distinct from old.payment_method then return new; end if;
  end if;
  raise exception 'Bar items are bought only with bar money, in cash.' using errcode = '23514', hint = 'bar_money_only';
end;
$$;
revoke all on function public.guard_bar_purchase_money() from public, anon, authenticated;

create or replace function public.guard_bar_expense_money()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- The owner reserve and its dollars are neither side's money.
  if auth.uid() is null or coalesce(new.paid_from_reserve, false) or new.payment_method is not distinct from 'usd' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if (new.category, new.payment_source, new.payment_method, new.paid_from_reserve)
      is not distinct from (old.category, old.payment_source, old.payment_method, old.paid_from_reserve) then
      return new;
    end if;
  end if;
  if coalesce(new.payment_source, 'game_club') = 'bar' then
    if new.category not in ('salary', 'shortage') and new.payment_method is distinct from 'cash' then
      raise exception 'Bar money is cash: a bar expense is paid in cash.' using errcode = '23514', hint = 'bar_money_only';
    end if;
  elsif new.category = 'hotdog' then
    raise exception 'Bar items are bought only with bar money, in cash.' using errcode = '23514', hint = 'bar_money_only';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_bar_expense_money() from public, anon, authenticated;

-- Named to run before 262's check and the balance checks with their per-club
-- locks (BEFORE triggers fire in name order).
drop trigger if exists a_bar_money_only on public.stock_purchases;
create trigger a_bar_money_only before insert or update of payment_method on public.stock_purchases
  for each row execute function public.guard_bar_purchase_money();

drop trigger if exists a_bar_money_only on public.expenses;
create trigger a_bar_money_only before insert or update of category, payment_source, payment_method, paid_from_reserve on public.expenses
  for each row execute function public.guard_bar_expense_money();

notify pgrst, 'reload schema';
