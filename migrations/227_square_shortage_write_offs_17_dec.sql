-- Pixel Gaming (Square, Matbuotchilar 17): the owner asked on 17 Dec 2026 to
-- delete three shortage write-offs recorded that morning (Bar > Write-offs),
-- none of them charged to staff:
--   18+        -9 pcs   84 375 at cost
--   Адреналин  -2 pcs   27 250 at cost
--   Барни      -6 pcs  148 858 at cost
-- Each one is the only 17 Dec stock-count row for its product (the 17 Dec
-- closing is not saved yet; no sales, giveaways or purchases on the row), so
-- the rows are deleted, which takes their 260 483 off 17 Dec bar profit.
-- products.current_stock returns to the 16 Dec closing (9, 2 and 6).
--
-- Re-runnable: once a row is gone its block does nothing.

do $$
declare
  v_club uuid := '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
  r record;
  v_product uuid;
begin
  for r in
    select * from (values
      ('cb4aa313-0ef7-40e2-9144-cd854d271911'::uuid, -9::numeric),
      ('2738b8b7-77df-4b08-bdc0-32651bfa8072'::uuid, -2::numeric),
      ('13c42923-4787-4bca-aa33-c31c2172ab0d'::uuid, -6::numeric)
    ) as t(count_id, adjustment)
  loop
    v_product := null;
    delete from public.daily_stock_counts c
    where c.id = r.count_id
      and c.club_id = v_club
      and c.date = '2026-12-17'
      and c.adjustment_quantity = r.adjustment
      and c.adjustment_reason = 'shortage'
      and c.sold_quantity = 0
      and c.giveaway_quantity = 0
      and c.added_today = 0
      and public.stock_shortage_charged_units(c.club_id, c.date, c.product_id) = 0
    returning c.product_id into v_product;

    if v_product is null then
      continue;
    end if;

    -- A separate statement, so the latest count read below no longer sees
    -- the deleted row.
    update public.products p
    set current_stock = coalesce((
          select prev.closing_stock from public.daily_stock_counts prev
          where prev.club_id = v_club and prev.product_id = p.id
          order by prev.date desc limit 1), 0)
        + coalesce((
          select sum(sp.quantity) from public.stock_purchases sp
          where sp.club_id = v_club and sp.product_id = p.id
            and sp.date > coalesce((select max(prev.date) from public.daily_stock_counts prev
                                    where prev.club_id = v_club and prev.product_id = p.id), '1900-01-01')), 0),
        updated_at = now()
    where p.id = v_product
      and p.club_id = v_club;
  end loop;
end;
$$;
