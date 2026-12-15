-- Pixel Gaming (Square, Matbuotchilar 17): two bar purchases of 7 Dec 2026
-- were entered twice. Owner's request, 15 Dec 2026 (Bar > Purchases #38, #39):
--   Вико 0,25          60 x 5 833 = 349 980 cash (kept: 60 x 4 667)
--   Сочная долина 0,5  84 x 6 670 = 560 280 cash (kept: 84 x 5 336)
-- Both duplicates are deleted, so their 910 260 comes back to the bar till.
--
-- The app refuses this delete (delete_stock_purchase) because closings were
-- saved from 7 to 14 Dec. Square enters units sold, so the saved sold
-- quantities, sale prices and income stay; for each product, from 7 Dec on:
--   * 7 Dec: added_today and closing_stock drop by the duplicate's quantity;
--   * later days: previous_stock and closing_stock drop by the same amount
--     (Вико closes 14 Dec at 53, Сочная долина at 37);
--   * the unit cost becomes the kept purchase's cost (both products had no
--     stock before 7 Dec, so the duplicates only inflated the average), and
--     bar_cost / bar_profit follow it: bar profit 7–13 Dec rises by 43 933.
-- products.current_stock and cost_price match the result. No shortage is
-- charged on these rows and neither purchase was paid from collected money.
-- Audit triggers stay on and record the changes.
--
-- Re-runnable: once a duplicate is gone its block does nothing.

do $$
declare
  v_club uuid := '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
  r record;
begin
  for r in
    select * from (values
      ('0353a1e9-4cf3-406e-bf2b-c79e25972aaf'::uuid, '34c5731b-0480-4e23-90f5-951e06b1d6cc'::uuid, 60::numeric, 5833::numeric, 4667::numeric),
      ('7ce542ef-38de-4d9d-88ed-0e4680e88324'::uuid, '45faa162-338f-4bd7-a233-a5fc70aae094'::uuid, 84::numeric, 6670::numeric, 5336::numeric)
    ) as t(purchase_id, product_id, quantity, dup_cost, kept_cost)
  loop
    delete from public.stock_purchases
    where id = r.purchase_id
      and club_id = v_club
      and product_id = r.product_id
      and date = '2026-12-07'
      and quantity = r.quantity
      and cost_price = r.dup_cost
      and payment_method = 'cash'
      and not paid_from_collected;

    if not found then
      continue;
    end if;

    update public.daily_stock_counts
    set previous_stock = previous_stock - case when date > '2026-12-07' then r.quantity else 0 end,
        added_today = added_today - case when date = '2026-12-07' then r.quantity else 0 end,
        closing_stock = closing_stock - r.quantity,
        cost_price = r.kept_cost,
        writeoff_cost = public.stock_write_off_quantity(adjustment_quantity, adjustment_reason) * r.kept_cost,
        bar_cost = (sold_quantity + giveaway_quantity) * r.kept_cost
          + public.stock_write_off_quantity(adjustment_quantity, adjustment_reason) * r.kept_cost,
        bar_profit = bar_income - ((sold_quantity + giveaway_quantity) * r.kept_cost
          + public.stock_write_off_quantity(adjustment_quantity, adjustment_reason) * r.kept_cost),
        updated_at = now()
    where club_id = v_club
      and product_id = r.product_id
      and date >= '2026-12-07';

    update public.products
    -- The count update above already reset current_stock through
    -- trg_closing_count; set it from the latest count again to be explicit.
    set current_stock = coalesce((
          select c.closing_stock from public.daily_stock_counts c
          where c.club_id = v_club and c.product_id = r.product_id
          order by c.date desc limit 1), 0)
        + coalesce((
          select sum(sp.quantity) from public.stock_purchases sp
          where sp.club_id = v_club and sp.product_id = r.product_id
            and sp.date > (select max(c.date) from public.daily_stock_counts c
                           where c.club_id = v_club and c.product_id = r.product_id)), 0),
        cost_price = r.kept_cost,
        updated_at = now()
    where id = r.product_id
      and club_id = v_club;
  end loop;
end;
$$;
