-- The owner, 26 December 2026, 16:22: "Qr code field should start from today right away".
-- Both clubs start on business date 26 December instead of the 28th (246). A club that
-- has saved the 26th in the meantime keeps the 28th: that entry's Terminal may hold the
-- QR money already.
set local lock_timeout = '5s';

update public.clubs
set qr_income_from = date '2026-12-26'
where id in (
    '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305', -- Square
    '8390a015-5f28-4f78-a5a2-302dd61852a7'  -- Algoritm
  )
  and qr_income_from = date '2026-12-28'
  and not exists (
    select 1 from public.daily_cash_entries entries
    where entries.club_id = clubs.id and entries.date >= date '2026-12-26'
  );

-- A day is automatic only when the club's groups were linked before it began (243).
-- Square's three were linked on the 26th at 11:50, hours after the bot began to hear
-- them (25 December, 22:10) and with everything before that imported from Telegram. Its
-- 26th is therefore complete, so the links count from a day earlier, still in their order.
update public.payment_groups
set linked_at = linked_at - interval '1 day'
where club_id = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'
  and linked_at >= timestamptz '2026-12-26 08:00+05'
  and linked_at < timestamptz '2026-12-26 12:00+05'
  and exists (
    select 1 from public.clubs
    where clubs.id = payment_groups.club_id and clubs.qr_income_from = date '2026-12-26'
  );
