-- Only the owner spends Terminal money (docs/plans/terminal-owner-only.md).
--
-- Owner, 1 Jan 2027: "make sure only the owner can spend from the terminal not
-- admins." Until now any member with the feature could pay an expense, a salary
-- (its linked expense) or a bar purchase by Terminal, from the till or from
-- collected money, or exchange Terminal money into cash, card or dollars.
--
-- From now on a signed-in user who is not an owner of the club cannot record a
-- payment whose method is Terminal, nor an exchange out of Terminal: 42501, hint
-- terminal_owner_only. QR money is held inside Terminal (244), so it is covered.
-- Not refused: an exchange into Terminal, collecting (it moves the money, it
-- does not spend it), a write without a user, and an update that leaves the
-- method as it was (the Telegram message of an expense saved earlier).
--
-- Additive: one function and three triggers. No row is read or written, and past
-- records stay as they are.

-- Give up rather than wait on (or deadlock with) a member's save.
set local lock_timeout = '5s';

create or replace function public.guard_terminal_spending()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- The column that names the method the money leaves by.
  spent_from constant text := tg_argv[0];
begin
  if to_jsonb(new) ->> spent_from is distinct from 'terminal' or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(old) ->> spent_from is not distinct from 'terminal' then return new; end if;
  end if;
  -- A null role is someone who is not a member of the club.
  if public.current_user_club_role(new.club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can spend Terminal money.' using errcode = '42501', hint = 'terminal_owner_only';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_terminal_spending() from public, anon, authenticated;

-- Named to run before the balance checks and their per-club locks (BEFORE
-- triggers fire in name order).
drop trigger if exists a_terminal_owner_only on public.expenses;
create trigger a_terminal_owner_only before insert or update of payment_method on public.expenses
  for each row execute function public.guard_terminal_spending('payment_method');

drop trigger if exists a_terminal_owner_only on public.stock_purchases;
create trigger a_terminal_owner_only before insert or update of payment_method on public.stock_purchases
  for each row execute function public.guard_terminal_spending('payment_method');

drop trigger if exists a_terminal_owner_only on public.money_exchanges;
create trigger a_terminal_owner_only before insert on public.money_exchanges
  for each row execute function public.guard_terminal_spending('from_method');

notify pgrst, 'reload schema';
