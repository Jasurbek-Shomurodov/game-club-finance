-- Pixel Gaming (Square): the 14 bar purchases of 29 Dec 2026 were paid in cash,
-- not by Terminal. Owner's request, 1 Jan 2027: "29 december only changed from
-- terminal to cash it is in square".
--
-- CHANGES EXISTING ROWS: payment_method becomes cash on those 14 purchases
-- (2 610 248 so'm). Dates, quantities, costs, stock and profit stay as they are,
-- and so does every balance: the bar till counts a purchase whatever its method,
-- and Terminal never counts one.
--
-- NO NOTICE PER ROW: stock purchase edits are marked notice_pending (183) and
-- the app would post 14 messages to the club's Telegram group, which is told once
-- by hand instead. The mark is taken off the 14 audit rows written here, before
-- they are committed, and off no other row. The audit log keeps the changes.
--
-- All or nothing: a purchase that no longer reads as below stops the migration.
-- Re-runnable: with none of the purchases left to change (a second run, an empty
-- database) it does nothing.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

do $$
declare
  v_club constant uuid := '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
  v_ids uuid[];
  v_last_audit bigint;
  v_rows integer;
begin
  -- No purchase is saved, changed or deleted meanwhile.
  lock table public.stock_purchases in share row exclusive mode;

  -- Fractional cost prices are compared to a millionth.
  select coalesce(array_agg(p.id), '{}') into v_ids
  from public.stock_purchases p
  join (values
    ('916c159f-611c-40b3-8022-ea39ce5d7ba3'::uuid, 24::numeric, 9000::numeric),
    ('2f85793f-7b3b-4087-a43a-e031e077696d', 15, 6000),
    ('4a0274b7-4635-4bd0-b4e8-5838915195dc', 10, 11043.060361399463),
    ('7e6bb93d-3a98-49bb-ae52-e3db88c99ecf', 3, 28000),
    ('48d3125e-35a2-472e-a345-e56438c15423', 5, 12907.692307692309),
    ('2a818826-ed96-467f-8fe9-ee90a8d38e21', 6, 20500),
    ('9b07080f-3be5-4129-8d8b-e84692e101be', 48, 6500),
    ('e071995d-cf3e-4890-b43e-8968a4684f08', 11, 7100),
    ('f1f5f483-4008-4b18-9670-88524a99d2e1', 24, 10000),
    ('164276dd-2508-4c06-b167-b02a3505b981', 24, 10047.306451612903),
    ('3a32d75d-4eda-462f-9de3-e224813a6143', 24, 13625),
    ('c2f4fbb8-4954-44e6-af73-ee56bf859468', 24, 22392.48),
    ('77fa6925-d8b8-4d0c-b4d8-f0bcfa6e672a', 1, 6624.541542319752),
    ('92744576-9aa1-4784-9e6c-f5dc6f1e78e0', 100, 1800)
  ) as t(id, quantity, cost_price)
    on p.id = t.id
    and p.quantity = t.quantity
    and abs(p.cost_price - t.cost_price) < 0.000001
  where p.club_id = v_club
    and p.date = date '2026-12-29'
    and p.payment_method = 'terminal'
    and not p.paid_from_collected;

  if cardinality(v_ids) = 0 then
    return;
  end if;
  if cardinality(v_ids) <> 14 then
    raise exception 'Expected 14 Square purchases to correct, found %.', cardinality(v_ids);
  end if;

  select coalesce(max(id), 0) into v_last_audit from public.entry_audit_logs;

  update public.stock_purchases
  set payment_method = 'cash'
  where id = any(v_ids) and club_id = v_club;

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
end;
$$;
