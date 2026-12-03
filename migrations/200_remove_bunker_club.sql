-- Remove the Bunker Game Club and everything it owns (the owner's request,
-- 30 November and 3 December 2026). The club never recorded money, stock or
-- debts: it holds only four zero balances, two owner memberships and the log
-- of its daily Telegram reports. Its Telegram target left the code in 39afc94.
-- Also removes the one login whose only club was Bunker.
-- Destructive and approved by the owner; runs in one transaction.

do $$
declare
  v_club constant uuid := 'db5e2573-c27b-4fdc-b9fe-492b49d0e4b0';
  v_user constant uuid := '67f9631d-f798-44a0-a679-c45ccc0bb651';
begin
  if not exists (select 1 from public.clubs where id = v_club) then
    raise notice 'Bunker club already removed';
    return;
  end if;

  -- Stop if the club has gained any money or stock record since this was checked.
  if exists (select 1 from public.balances where club_id = v_club and amount <> 0)
    or exists (select 1 from public.daily_cash_entries where club_id = v_club)
    or exists (select 1 from public.expenses where club_id = v_club)
    or exists (select 1 from public.products where club_id = v_club)
    or exists (select 1 from public.new_debts where club_id = v_club)
    or exists (select 1 from public.owner_withdrawals where club_id = v_club) then
    raise exception 'Bunker club has financial records; not deleting it';
  end if;

  delete from public.telegram_report_deliveries where club_id = v_club;
  delete from public.balances where club_id = v_club;

  -- The last-owner guard protects live clubs; this club is being removed whole.
  alter table public.club_memberships disable trigger trg_prevent_last_club_owner_removal;
  delete from public.club_memberships where club_id = v_club;
  alter table public.club_memberships enable trigger trg_prevent_last_club_owner_removal;

  delete from public.clubs where id = v_club;

  -- The login that only belonged to Bunker (its profile goes with it).
  delete from auth.users u
  where u.id = v_user
    and u.email = 'azizravshanov4422@gmail.com'
    and not exists (select 1 from public.club_memberships m where m.user_id = u.id);
end
$$;
