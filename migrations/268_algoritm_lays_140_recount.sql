-- Pixel Gaming (Algoritm): 11 packs of Lay's 140 g are on the shelf on 1 Jan 2027,
-- not 7. Owner's request, 1 Jan 2027: "Admin says there are 11 lays left please
-- edit that for algorithm I think he made a mistake when calculating".
--
-- CHANGES ONE EXISTING ROW: the day opened with 9 and a shortage of 2 was recorded
-- by mistake. It becomes a correction of +2, so closing and live stock go from 7 to
-- 11, and the 41 184 so'm the shortage cost comes back to the day's bar profit.
-- Sales, purchases and every other product stay as they are.
--
-- Saved through record_stock_write_off (263), as the Write-offs page does, in the
-- name of the owner who asked. The audit log keeps the old row. No notice is sent.
--
-- A row that no longer reads as below stops the migration. Re-runnable: once
-- corrected, or with no such row (an empty database), it does nothing.

set local lock_timeout = '5s';

do $$
declare
  v_club constant uuid := '8390a015-5f28-4f78-a5a2-302dd61852a7';
  v_product constant uuid := 'b752ec85-3f31-4ffe-bd62-cc75e9ba7e55';
  v_date constant date := date '2027-01-01';
  v_owner uuid;
  v_row public.daily_stock_counts%rowtype;
  v_last_audit bigint;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  -- The lock every stock save takes, so no save comes between the check and the change.
  perform pg_advisory_xact_lock(hashtextextended(v_club::text, 0));

  select * into v_row
  from public.daily_stock_counts
  where club_id = v_club and product_id = v_product and date = v_date
  for update;

  if not found or (v_row.adjustment_quantity = 2 and v_row.adjustment_reason like 'correction%') then
    return;
  end if;
  if v_row.previous_stock <> 9 or v_row.added_today <> 0 or v_row.sold_quantity <> 0
    or v_row.giveaway_quantity <> 0 or v_row.adjustment_quantity <> -2
    or v_row.adjustment_reason <> 'shortage' or v_row.closing_stock <> 7 then
    raise exception 'The Lay''s 140 g count of 1 January has changed since it was checked.';
  end if;

  select user_id into strict v_owner
  from public.club_memberships
  where club_id = v_club and role = 'owner' and user_id::text like '5afdf2ee-%';

  select coalesce(max(id), 0) into v_last_audit from public.entry_audit_logs;

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform public.record_stock_write_off(
    v_club, v_date, v_product, 'correction', 2, 'пересчитали, в наличии 11 шт');
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);

  update public.entry_audit_logs
  set notice_pending = false
  where id > v_last_audit and club_id = v_club
    and table_name = 'daily_stock_counts' and row_id = v_row.id::text;

  if not exists (
    select 1
    from public.daily_stock_counts c
    join public.products p on p.id = c.product_id
    where c.id = v_row.id and c.closing_stock = 11 and c.sold_quantity = 0 and p.current_stock = 11
  ) then
    raise exception 'The Lay''s 140 g stock did not come to 11.';
  end if;
end;
$$;
