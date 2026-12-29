-- The Google Maps place of Pixel Gaming at Matbuotchilar 17 (Square) on its
-- public page, as 140 did for Yandex Maps. Until now the page's Google Maps
-- links were an address search. The owner asked for it on 29 December 2026.
--
-- The cid is the listing's own Google id, so the link keeps opening the place
-- when its name or address text changes. Fills the empty field only: a second
-- run, a link the owner has saved meanwhile, and a database without this club
-- change nothing. Re-runnable.

update public.club_showcases
set google_maps_url = 'https://www.google.com/maps?cid=8143570035407128622'
where club_id = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305'
  and google_maps_url is null;
