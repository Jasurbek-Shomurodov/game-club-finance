-- Pixel Gaming (Square, Matbuotchilar 17): file the second PS5 bought on
-- 18 Nov 2026 (6 720 000 UZS by terminal, "Playstation olishga sarflandi
-- (560$, 12000)") as Investments, like the first PS5 on 11 Nov, instead of
-- Equipment. Owner's request, 6 Dec 2026. Only the category changes: amount,
-- date, side and payment method stay, so money balances do not move; the
-- month's "Инвестировано" line gains it and salary KPI profit (net of every
-- expense except investments) no longer subtracts it.
--
-- 18 Nov is a collected day, so the collected-day lock is lifted for this one
-- row only. The entry audit trigger stays on and records the change.
-- Re-runnable: a second run matches no row.

alter table public.expenses disable trigger lock_collected_day;

update public.expenses
set category = 'investments',
    updated_at = now()
where id = 'cc2c80cd-a28f-4928-b675-95742bfdf7e0'
  and club_id = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'
  and date = '2026-11-18'
  and amount = 6720000
  and payment_method = 'terminal'
  and category = 'equipment';

alter table public.expenses enable trigger lock_collected_day;
