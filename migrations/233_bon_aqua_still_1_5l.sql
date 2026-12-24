-- Bon Aqua still water, 1.5 L, in both clubs' bar lists. Owner, 24 Dec 2026.
--
-- The sale price is each club's own and is entered by its admin, so the product
-- starts inactive with no price: an active product needs a price above zero
-- (PROD-R17). The admin sets the price and makes it active on Products. The cost
-- starts at zero and becomes the club's weighted average with its purchases.
--
-- One new row per club, at the end of its list. No existing product changes, and a
-- rerun adds nothing.
insert into public.products (club_id, name, category, sale_price, cost_price, current_stock, is_active, sort_order)
select
  c.id, 'Bez gaz 1.5L Bon Aqua', 'Вода', 0, 0, 0, false,
  (select coalesce(max(p.sort_order), 0) + 1 from public.products p where p.club_id = c.id)
from public.clubs c
where c.id in (
    '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305', -- Pixel Gaming (Square)
    '8390a015-5f28-4f78-a5a2-302dd61852a7'  -- Pixel Gaming (Algoritm)
  )
  and not exists (
    select 1 from public.products p
    where p.club_id = c.id and p.name = 'Bez gaz 1.5L Bon Aqua'
  );

-- The automatic "new bar product" Telegram notice would announce a zero price
-- beside the message written for both groups, so it is not sent
-- for these two rows. changed_at = now() is this transaction only: no log row
-- from before the migration is touched, and the log entries themselves stay.
update public.entry_audit_logs
set notice_pending = false
where table_name = 'products'
  and action = 'insert'
  and notice_pending
  and changed_at = now()
  and new_row ->> 'name' = 'Bez gaz 1.5L Bon Aqua'
  and club_id in ('7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305', '8390a015-5f28-4f78-a5a2-302dd61852a7');
