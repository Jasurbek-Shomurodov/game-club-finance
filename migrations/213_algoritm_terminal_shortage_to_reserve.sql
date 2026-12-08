-- Pixel Gaming (Algoritm, Zargarlik 30A): the Game Club terminal shortage of
-- 30 Nov 2026 ("kamomad chiqdi pul yoq", 4 680 000 UZS) was really 2 080 000;
-- the other 2 600 000 was set aside in the owner reserve. Owner's request,
-- 8 Dec 2026.
--
-- 1. The shortage and its linked expense drop to 2 080 000. A shortage expense
--    cannot be edited on its own (expenses_cash_shortage_guard), so the guard is
--    lifted for this one row; the expense still matches its shortage afterwards.
-- 2. The 2 600 000 goes into the reserve the way move_owner_profit_to_reserve
--    records it: a Game Club terminal deposit for November dated 30 Nov. The
--    till's terminal balance for the day is unchanged (shortage -2 600 000,
--    deposit +2 600 000); the reserve grows by 2 600 000.
--
-- 30 Nov is not a collected day. The audit triggers stay on and record both
-- changes. Re-runnable: a second run matches no row and inserts nothing.

alter table public.expenses disable trigger expenses_cash_shortage_guard;

update public.cash_shortages
set amount = 2080000
where id = 'ab39bd5d-fb96-48fc-9053-d2d8dff8d716'
  and club_id = '8390a015-5f28-4f78-a5a2-302dd61852a7'
  and date = '2026-11-30'
  and payment_source = 'game_club'
  and payment_method = 'terminal'
  and amount = 4680000;

update public.expenses
set amount = 2080000,
    updated_at = now()
where id = '4b0ab7ed-5b81-4003-a283-f79551a4d6a0'
  and club_id = '8390a015-5f28-4f78-a5a2-302dd61852a7'
  and cash_shortage_id = 'ab39bd5d-fb96-48fc-9053-d2d8dff8d716'
  and date = '2026-11-30'
  and category = 'shortage'
  and payment_method = 'terminal'
  and amount = 4680000;

alter table public.expenses enable trigger expenses_cash_shortage_guard;

insert into public.owner_reserve_entries
  (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
select '534f66f3-9853-4c61-afc4-10368c04e17f', '8390a015-5f28-4f78-a5a2-302dd61852a7', 'deposit',
  '2026-11-01', 'game_club', 'terminal', 2600000,
  'Kamomaddan qaytdi: 4 680 000 emas, 2 080 000 edi', '2026-11-30',
  '5afdf2ee-f2e1-4315-a430-0108ad507e20'
-- Only where the corrected shortage exists (not on an empty or test database).
where exists (
  select 1 from public.cash_shortages
  where id = 'ab39bd5d-fb96-48fc-9053-d2d8dff8d716'
    and club_id = '8390a015-5f28-4f78-a5a2-302dd61852a7'
    and amount = 2080000
)
on conflict (id) do nothing;
