-- Only the club's owner adds a bar product (PROD-R38, slice 8 of
-- docs/plans/bar-product-images.md).
--
-- Owner, 24 Dec 2026: "admins should not have ability to add new product they
-- should ask only owner to add". The app already hides the action from admins;
-- this makes the database refuse their direct insert as well.
--
-- Narrows the insert check of one policy from 033, in place: the role goes from
-- admin or owner to owner, and the inventory feature check stays. Admins keep
-- editing, reordering and making products active or inactive
-- (club_admin_update_products is untouched). No rows, grants or other policies
-- change, and a rerun changes nothing.

alter policy "club_admin_insert_products" on public.products
  with check (
    public.current_user_club_role(club_id) = 'owner'
    and public.current_user_can_access_club_feature(club_id, 'inventory')
  );
