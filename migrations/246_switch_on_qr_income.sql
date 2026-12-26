-- The QR field of Daily Cash starts on 28 December 2026 in both clubs, the owner's
-- decision of 26 December (docs/plans/daily-cash-qr-field.md). Square (linked payment
-- groups): counted by the app. Algoritm (none yet): typed by its admins. Days before it
-- stay as they are.
set local lock_timeout = '5s';

update public.clubs
set qr_income_from = date '2026-12-28'
where id in (
    '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305', -- Square
    '8390a015-5f28-4f78-a5a2-302dd61852a7'  -- Algoritm
  )
  and qr_income_from is null;
