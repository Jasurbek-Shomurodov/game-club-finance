-- Pixel Gaming (Algoritm): the 14 bar purchases of 28 and 29 Dec 2026 were paid
-- from collected bar money, not from the bar till. Owner's answer, 30 Dec 2026,
-- with "do it quietly without sending notifications".
--
-- CHANGES EXISTING ROWS: paid_from_collected becomes true on those 14 purchases
-- (2 206 820 so'm), so the sum leaves collected bar money instead of the till,
-- which showed itself short by it. Till + collected, stock, costs and profit
-- stay as they are.
--
-- KOFE (29 Dec, 10 x 1 890) was saved as terminal and becomes cash as well:
-- collected bar money is the bar's cash, and stock_purchases_collected_guard
-- (203) allows nothing else. The till counts a purchase whatever its method, so
-- this row was part of the shortage too.
--
-- That guard also refuses switching a saved purchase, so it alone is off for the
-- update. Every other trigger stays on and the audit log records the changes.
--
-- NO NOTICE IS SENT: stock purchase edits are marked notice_pending (183) and
-- the app posts those to the club's Telegram group. The mark is taken off the 14
-- audit rows written here, before they are committed, and off no other row.
--
-- All or nothing: a purchase that no longer reads as below, or collected bar
-- money left below zero on a day from 28 Dec on, stops the migration. The
-- database's own check (255) looks only at a signed-in user's write, so it is
-- made here. Re-runnable: with none of the purchases left to change (a second
-- run, an empty database) it does nothing.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

do $$
declare
  v_club constant uuid := '8390a015-5f28-4f78-a5a2-302dd61852a7';
  v_ids uuid[];
  v_last_audit bigint;
  v_rows integer;
  v_lowest numeric;
begin
  -- The lock the trigger switch below needs, taken first: no purchase is saved
  -- meanwhile, and the balance lock (146) comes after it, as in a purchase.
  lock table public.stock_purchases in share row exclusive mode;
  perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || v_club::text, 0));

  -- Fractional cost prices are compared to a millionth.
  select coalesce(array_agg(p.id), '{}') into v_ids
  from public.stock_purchases p
  join (values
    ('0f475425-5bc5-4e72-8277-7b2f65db5c61'::uuid, date '2026-12-28', 35::numeric, 5000::numeric, 'cash'),
    ('ecaba18c-41a5-47a9-a49c-c18e6e1b14de', '2026-12-28', 24, 5833, 'cash'),
    ('64d1edaf-bc37-4182-90d0-f6b762a7219e', '2026-12-28', 24, 5833.977204228036, 'cash'),
    ('73778070-52b4-4a9c-a11e-8c1a57a262e5', '2026-12-28', 24, 5833.826890907379, 'cash'),
    ('8843326a-f4cb-41c7-858a-10afbe735333', '2026-12-28', 36, 2500, 'cash'),
    ('fb30a95b-7fca-487a-a045-99adf0759840', '2026-12-28', 48, 3125, 'cash'),
    ('a31252a7-c39d-45b0-aa98-472785b9f825', '2026-12-28', 12, 9333, 'cash'),
    ('418fda7b-ae83-45ed-989b-65af6a04fcb0', '2026-12-28', 24, 10000, 'cash'),
    ('86ce5fbe-2167-4815-b6c7-e08280decc5e', '2026-12-28', 24, 13541, 'cash'),
    ('41afe49d-4434-44ea-9baa-847d629c1400', '2026-12-28', 12, 10209.080831000449, 'cash'),
    ('9946c723-1c8b-411f-8ff3-89061b0535cd', '2026-12-28', 12, 10000, 'cash'),
    ('a1be6d48-54da-4cc9-aeae-bf0b33a74330', '2026-12-28', 96, 3125, 'cash'),
    ('aed52257-12c5-4ad4-9b9c-361a2cbd0746', '2026-12-29', 10, 1890, 'terminal'),
    ('3ea27492-1880-44af-9166-a49940d902f0', '2026-12-29', 20, 6670.599395317736, 'cash')
  ) as t(id, date, quantity, cost_price, payment_method)
    on p.id = t.id
    and p.date = t.date
    and p.quantity = t.quantity
    and abs(p.cost_price - t.cost_price) < 0.000001
    and p.payment_method = t.payment_method
  where p.club_id = v_club
    and not p.paid_from_collected;

  if cardinality(v_ids) = 0 then
    return;
  end if;
  if cardinality(v_ids) <> 14 then
    raise exception 'Expected 14 Algoritm purchases to correct, found %.', cardinality(v_ids);
  end if;

  select coalesce(max(id), 0) into v_last_audit from public.entry_audit_logs;

  alter table public.stock_purchases disable trigger stock_purchases_collected_guard;
  update public.stock_purchases
  set paid_from_collected = true,
      payment_method = 'cash'
  where id = any(v_ids) and club_id = v_club;
  alter table public.stock_purchases enable trigger stock_purchases_collected_guard;

  -- Nobody else can write these purchases now, so their newer audit rows are this update's.
  update public.entry_audit_logs
  set notice_pending = false
  where id > v_last_audit
    and club_id = v_club
    and table_name = 'stock_purchases'
    and action = 'update'
    and row_id = any(v_ids::text[]);
  get diagnostics v_rows = row_count;
  if v_rows <> 14 then
    raise exception 'Expected 14 audit rows for the corrected purchases, found %.', v_rows;
  end if;

  -- Fractional cost prices leave tails far below a tiyin.
  v_lowest := public.collected_daily_lowest_balance(v_club, 'bar', date '2026-12-28');
  if v_lowest < -0.01 then
    raise exception 'The corrected purchases would leave collected bar money below zero by %.', -v_lowest
      using errcode = 'P0001', hint = 'COLLECTED_INSUFFICIENT';
  end if;
end;
$$;
