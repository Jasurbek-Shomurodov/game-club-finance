-- Give ten bar products the same Uzbek, Russian and English names in both
-- clubs (owner's yes, 28 December 2026).
--
-- Each is one product that the two clubs named differently in migration 237
-- (a can without its size in one club, "Grizzly" without its weight), or that
-- was switched off then and got no language names. Each row takes the names
-- its twin in the other club already shows.
--
-- Only name_uz, name_ru and name_en are written. products.name, the main name
-- every picture, filter, export and Telegram text keys on, is untouched, and so
-- are price, cost, stock and every ledger. A row is changed only while its
-- three names are still the ones 237 left (or still empty), so a name the owner
-- typed in the app since is never overwritten, and a rerun changes nothing.

update public.products as p
set name_uz = v.name_uz,
    name_ru = v.name_ru,
    name_en = v.name_en
from (values
  -- Pixel Gaming (Algoritm)
  ('8390a015-5f28-4f78-a5a2-302dd61852a7'::uuid, 'MR', 'MR', 'MR', 'MR', 'MR banka 0.45 L', 'MR ж/б 0.45 л', 'MR can 0.45 L'),
  ('8390a015-5f28-4f78-a5a2-302dd61852a7'::uuid, 'Montela', 'Montella', 'Монтелла', 'Montella', 'Montella banka 0.45 L', 'Монтелла ж/б 0.45 л', 'Montella can 0.45 L'),
  ('8390a015-5f28-4f78-a5a2-302dd61852a7'::uuid, 'GRIZZY', 'Grizzly', 'Гриззли', 'Grizzly', 'Grizzly 55 g', 'Гриззли 55 г', 'Grizzly 55 g'),
  ('8390a015-5f28-4f78-a5a2-302dd61852a7'::uuid, 'GRIZZLY KOTTA', null, null, null, 'Grizzly 100 g', 'Гриззли 100 г', 'Grizzly 100 g'),
  ('8390a015-5f28-4f78-a5a2-302dd61852a7'::uuid, 'FUSE TEA BANICHNI', null, null, null, 'Fuse Tea banka', 'Фьюз Ти ж/б', 'Fuse Tea can'),
  -- Pixel Gaming (Square)
  ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'::uuid, '18+', '18+ energetik', '18+ энергетик', '18+ energy drink', '18+ energetik katta', '18+ энергетик большой', '18+ energy drink large'),
  ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'::uuid, 'Кола ЖБ', 'Coca-Cola banka', 'Кока-Кола ж/б', 'Coca-Cola can', 'Coca-Cola banka 0.45 L', 'Кока-Кола ж/б 0.45 л', 'Coca-Cola can 0.45 L'),
  ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'::uuid, 'Фанта ЖБ', 'Fanta banka', 'Фанта ж/б', 'Fanta can', 'Fanta banka 0.45 L', 'Фанта ж/б 0.45 л', 'Fanta can 0.45 L'),
  ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'::uuid, 'Пепси ЖБ', 'Pepsi banka', 'Пепси ж/б', 'Pepsi can', 'Pepsi banka 0.45 L', 'Пепси ж/б 0.45 л', 'Pepsi can 0.45 L'),
  ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'::uuid, 'Пепси 0.5', null, null, null, 'Pepsi 0.5 L', 'Пепси 0.5 л', 'Pepsi 0.5 L')
) as v(club_id, name, old_name_uz, old_name_ru, old_name_en, name_uz, name_ru, name_en)
where p.club_id = v.club_id
  and p.name = v.name
  and not coalesce(p.is_deleted, false)
  and p.name_uz is not distinct from v.old_name_uz
  and p.name_ru is not distinct from v.old_name_ru
  and p.name_en is not distinct from v.old_name_en;
