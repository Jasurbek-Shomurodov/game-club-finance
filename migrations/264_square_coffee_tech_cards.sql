-- Two coffees made to order in the Square club, by tech card (docs/plans/product-tech-cards.md,
-- slice 3). Needs 263.
--
-- Owner, 29 Dec 2026: "3 in 1 8.000 sum for square. Maccoffe I don't know and also name it
-- correctly it might be nestle or something else. Cups add admins will add it when they buy.
-- They are one time use". 30 Dec: "Leave it empty if that particular things are missing for now".
--
-- Pixel Gaming (Square, Matbuotchilar 17) only:
--   NEW INGREDIENTS, with no stock, no cost and no sale price: each gets them from its first
--     purchase in the app. "Кофе растворимый" names no brand, as the owner does not know it.
--   CHANGED (one existing row): the made-to-order product "Coffee", never sold, becomes
--     "Кофе 3 в 1" at 8 000, in the category "Кофе и чай", with a card of 1 sachet.
--     The cup is not on the card yet: with none in stock every sale would be refused. The owner
--     adds it to the card on Products once cups are bought.
--     Whether it is active stays as it is.
--   NEW PRODUCT "Кофе с сахаром", made to order, inactive, with no price and no card: the
--     owner gives the grams and the price on Products and turns it on there.
--
-- No purchase, no stock count and nothing of another club is written. It stops with an error,
-- changing nothing, when "Coffee" is not what it was, or one of the new names is already in the
-- club's list; so it runs once. A database without the club (tests, a new install) is left alone.

do $$
declare
  v_club constant uuid := '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
  v_coffee constant uuid := '233b262c-46c4-4a6b-8e86-7761f625b71b';
  v_category constant text := 'Кофе и чай';
  v_taken text;
  v_order integer;
begin
  if not exists (select 1 from public.clubs where id = v_club) then
    return;
  end if;

  -- The lock every stock save of the club takes first: no day is saved from half of this.
  perform pg_advisory_xact_lock(hashtextextended(v_club::text, 0));

  perform 1 from public.products
  where id = v_coffee
    and club_id = v_club
    and name = 'Coffee'
    and not tracks_inventory
    and not coalesce(is_deleted, false)
  for update;
  if not found then
    raise exception 'Product % is no longer the Square club''s made-to-order "Coffee": check it before running this migration.', v_coffee;
  end if;

  select string_agg(products.name, ', ' order by products.name) into v_taken
  from public.products products
  where products.club_id = v_club
    and not coalesce(products.is_deleted, false)
    and lower(btrim(products.name)) in (
      lower('Кофе 3 в 1'), lower('Кофе с сахаром'), lower('Кофе 3 в 1 (пакетик)'),
      lower('Кофе растворимый'), lower('Сахар'), lower('Стакан одноразовый')
    );
  if v_taken is not null then
    raise exception 'The Square club already has these products: %. Nothing was added.', v_taken;
  end if;

  select coalesce(max(products.sort_order), 0) into v_order
  from public.products products
  where products.club_id = v_club;

  insert into public.products (
    club_id, name, name_uz, name_ru, name_en, category, sale_price, cost_price, current_stock,
    is_active, tracks_inventory, is_ingredient, unit, sort_order
  )
  select v_club, new.name, new.name_uz, new.name_ru, new.name_en, v_category, 0, 0, 0,
    new.is_ingredient, new.is_ingredient, new.is_ingredient, new.unit, v_order + new.position
  from (values
    (1, 'Кофе с сахаром', 'Shakarli kofe', 'Кофе с сахаром', 'Coffee with sugar', false, 'pcs'),
    (2, 'Кофе 3 в 1 (пакетик)', 'Kofe 3 in 1 (paketcha)', 'Кофе 3 в 1 (пакетик)', '3 in 1 coffee (sachet)', true, 'pcs'),
    (3, 'Кофе растворимый', 'Eriydigan kofe', 'Кофе растворимый', 'Instant coffee', true, 'g'),
    (4, 'Сахар', 'Shakar', 'Сахар', 'Sugar', true, 'g'),
    (5, 'Стакан одноразовый', 'Bir martalik stakan', 'Стакан одноразовый', 'Disposable cup', true, 'pcs')
  ) as new(position, name, name_uz, name_ru, name_en, is_ingredient, unit);

  update public.products
  set name = 'Кофе 3 в 1',
      name_uz = 'Kofe 3 in 1',
      name_ru = 'Кофе 3 в 1',
      name_en = '3 in 1 coffee',
      category = v_category,
      sale_price = 8000,
      updated_at = now()
  where id = v_coffee
    and club_id = v_club;

  insert into public.product_recipe_items (club_id, product_id, ingredient_id, quantity)
  select v_club, v_coffee, ingredients.id, 1
  from public.products ingredients
  where ingredients.club_id = v_club
    and ingredients.is_ingredient
    and not coalesce(ingredients.is_deleted, false)
    and ingredients.name = 'Кофе 3 в 1 (пакетик)';

  -- The automatic Telegram notices of these six rows (183) stay unsent, as in 233: a "new bar
  -- product" with no price would only puzzle the group. The entries themselves stay in History.
  -- changed_at = now() is this transaction only.
  update public.entry_audit_logs
  set notice_pending = false
  where club_id = v_club
    and table_name = 'products'
    and notice_pending
    and changed_at = now()
    and new_row ->> 'name' in (
      'Кофе 3 в 1', 'Кофе с сахаром', 'Кофе 3 в 1 (пакетик)', 'Кофе растворимый', 'Сахар', 'Стакан одноразовый'
    );
end;
$$;
