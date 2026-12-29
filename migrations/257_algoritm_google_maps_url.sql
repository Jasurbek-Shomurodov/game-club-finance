-- The Google Maps place of Pixel Gaming (Algoritm) at Zargarlik 30A on its
-- public page, as 256 did for the Matbuotchilar 17 club. The owner agreed to
-- it on 29 December 2026.
--
-- The cid is the listing's own Google id, so the link keeps opening the place
-- when its name or address text changes. Fills the empty field only: a second
-- run, a link the owner has saved meanwhile, and a database without this club
-- change nothing. Re-runnable.

update public.club_showcases
set google_maps_url = 'https://www.google.com/maps?cid=5222873157592648674'
where club_id = '8390a015-5f28-4f78-a5a2-302dd61852a7'
  and google_maps_url is null;
