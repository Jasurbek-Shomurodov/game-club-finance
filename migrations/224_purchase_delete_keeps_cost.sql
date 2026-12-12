-- Deleting a purchase gives back the cost price the product had before it
-- (docs/plans/qa-2026-12-12-fixes.md, slice 5, QA 12 Dec 2026; reviewed 13 Dec).
--
-- update_stock_on_purchase (025, after insert) averages each purchase into
-- products.cost_price against current_stock at that moment; sales never
-- change the average. delete_stock_purchase (220) worked the cost back by
-- taking the whole purchase out of the stock value at its own cost:
--   (current_stock x cost_price - quantity x purchase cost) / stock left.
-- Once units have left since the purchase that is wrong, and it reached 0:
--   * purchase before the count: 10 at 1 000, +10 at 2 000 = 1 500; 5 sold;
--     delete: (15 x 1 500 - 20 000) / 5 = 500, but the 5 left are the
--     original stock at 1 000;
--   * purchase after the count (120's open-day flow): 10 at 1 000, count
--     saved with 5 sold, +10 at 2 000 = 1 666.67; delete must give 1 000;
--   * every unit sold: (10 x 1 500 - 20 000) / 0 -> 0.
-- In every case the right answer is the cost the product had just before the
-- purchase was averaged in, as long as no later purchase was averaged on top.
--
-- NEW COLUMNS stock_purchases.cost_before numeric and stock_before numeric,
-- nullable, no default: the product's cost_price and current_stock just
-- before this purchase was averaged in. Adding them writes no row; existing
-- purchases stay null (no backfill: their earlier state is not known).
--
-- NEW TRIGGER trg_stock_purchase_snapshot_cost (before insert on
-- stock_purchases) with its function stock_purchase_cost_snapshot(): fills
-- the two columns from the product row, under the product lock, for every
-- insert path (both record_stock_purchase signatures and any trusted insert).
-- The averaging trigger (trg_stock_purchase, 025's update_stock_on_purchase)
-- fires after insert and cannot set the new row's columns, so it is not
-- replaced; the snapshot is taken in the same statement just before it runs.
-- BEFORE triggers fire by name; this one sorts after the club-match trigger
-- (trg_stock_purchase_product_club), so club_id is already filled.
--
-- NEW COLUMN products.purchase_deleted_at timestamptz, nullable, no default:
-- when a purchase of the product was last deleted without giving back its own
-- snapshot (rule 2 below). Adding it writes no row; existing products stay
-- null. Only delete_stock_purchase sets it, in the UPDATE of products it
-- already makes, with clock_timestamp() taken under the product lock (so it
-- is later than the created_at of any purchase whose insert committed before
-- the delete got the lock; now() would be the delete's transaction start).
-- It is not one of 183's watched product columns, so a delete that leaves the
-- cost unchanged logs no product row and sends no notice; History and the
-- Telegram notices list only named product fields (WATCHED_FIELDS,
-- PRODUCT_FIELDS); the admin cost guard (058) looks only at cost_price and
-- current_stock. Client roles have no UPDATE on products (034).
--
-- REPLACES delete_stock_purchase(uuid, uuid), same signature, return type,
-- security definer, search_path and grants. The body is 220's (the newest
-- earlier definition; the Stock Purchase feature check is kept) with only the
-- new cost_price and purchase_deleted_at changed; current_stock and the saved
-- count move as before:
--   1. the purchase has cost_before, is the product's latest purchase (no
--      other live purchase of the product created at or after it), no
--      purchase of the product was deleted under rule 2 since it was recorded
--      (purchase_deleted_at null or earlier than its created_at), and
--      products.cost_price is still the average that purchase produced: the
--      cost goes back to cost_before (exact in all three cases above). The
--      average is worked out again from the snapshot with 025's
--      update_stock_on_purchase branches (stock_before + quantity <= 0: the
--      purchase cost unless 0, else cost_before; stock_before <= 0: the
--      purchase cost; quantity <= 0: cost_before; otherwise
--      (stock_before x cost_before + quantity x purchase cost) /
--      (stock_before + quantity)). That trigger does not round and
--      cost_price is plain numeric, so an unchanged cost matches it exactly;
--      the comparison allows 0.000001 for safety. When the owner has set the
--      cost in the catalog since (or edited the purchase's own cost), the
--      cost no longer matches and the edit is not thrown away: rule 2 runs;
--   2. otherwise (an older row, a later purchase was averaged on top, an
--      earlier purchase was deleted since, or the cost was changed after the
--      purchase):
--      220's value subtraction, but when it gives 0 or less, or no stock is
--      left, the current cost_price is kept instead of writing 0; and
--      products.purchase_deleted_at is set.
-- A later purchase's snapshot includes the earlier purchases it was averaged
-- on top of. Deleting an earlier one leaves the later rows as they are (no
-- write to them, so no "edited purchase" row in entry_audit_logs through
-- 111's record_entry_audit) and always takes rule 2 (it is not the latest),
-- which sets purchase_deleted_at, so the later rows' stale snapshots are never
-- restored, even when the delete left the cost unchanged: 10 at 1 000, +10 at
-- 2 000 (1 500), +10 at 3 000 (2 000); delete the first: (30 x 2 000 -
-- 20 000) / 20 = 2 000, still the average the second produced; delete the
-- second: rule 2, (20 x 2 000 - 30 000) / 10 = 1 000, not its snapshot 1 500.
-- A rule 1 delete does not set it: it removes the latest purchase and puts
-- the cost back exactly, so every purchase left was recorded before it and
-- its snapshot still holds (delete the newest, then the one before it: both
-- take rule 1, however many units were sold).
--
-- Why a column and not entry_audit_logs (111 logs every stock_purchases
-- delete with the old row): the product id is only inside old_row jsonb with
-- no index on it, so each delete would scan the club's whole purchase-delete
-- history, which only grows; changed_at is now(), the deleting transaction's
-- start, which can fall before a purchase that committed while the delete
-- waited for the product lock; and the log is a History and notice feature
-- written by a trigger that a one-off fix could disable, as 166, 208 and 213
-- disabled other triggers on these tables. The column is written atomically
-- with the cost under the product lock and read from the row already locked.
--
-- Accepted limit: "latest purchase" is decided by created_at. Two purchases of
-- one product saved at the same instant (one transaction, a multi-row insert)
-- count as later for each other and take rule 2; in a rare interleaving of
-- two concurrent saves, the one that took the earlier snapshot can be the
-- later by created_at and take rule 1 with that earlier snapshot.
--
-- Not destructive: three nullable columns, one trigger and its function are
-- added, one function body is replaced; the migration updates or deletes no
-- existing row, drops nothing and changes no type. Re-runnable.

alter table public.stock_purchases
  add column if not exists cost_before numeric,
  add column if not exists stock_before numeric;

comment on column public.stock_purchases.cost_before is
  'products.cost_price just before this purchase was averaged in (224); null for purchases recorded before 224. delete_stock_purchase restores it.';
comment on column public.stock_purchases.stock_before is
  'products.current_stock just before this purchase was added (224); null for purchases recorded before 224.';

alter table public.products
  add column if not exists purchase_deleted_at timestamptz;

comment on column public.products.purchase_deleted_at is
  'When a purchase of this product was last deleted without restoring its own cost_before (224, set only by delete_stock_purchase). Purchases recorded before it never have their cost_before restored.';

create or replace function public.stock_purchase_cost_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current_stock numeric;
  v_current_cost numeric;
begin
  select current_stock, cost_price
  into v_current_stock, v_current_cost
  from public.products
  where id = NEW.product_id
  for update;

  -- A missing product is refused by the club-match and averaging triggers.
  if found then
    NEW.cost_before := coalesce(v_current_cost, 0);
    NEW.stock_before := coalesce(v_current_stock, 0);
  else
    NEW.cost_before := null;
    NEW.stock_before := null;
  end if;
  return NEW;
end;
$$;

revoke all on function public.stock_purchase_cost_snapshot() from public, anon, authenticated;

create or replace trigger trg_stock_purchase_snapshot_cost
  before insert on public.stock_purchases
  for each row execute function public.stock_purchase_cost_snapshot();

-- 220's delete, plus the cost from before the purchase.
create or replace function public.delete_stock_purchase(
  p_club_id uuid,
  p_purchase_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_purchase public.stock_purchases%rowtype;
  v_business_date date;
  v_current_stock numeric;
  v_current_cost numeric;
  v_purchase_deleted_at timestamptz;
  v_restores boolean;
  v_remaining_stock numeric;
  v_remaining_value numeric;
  v_count_added numeric;
  v_count_closing numeric;
  v_has_count boolean;
  v_has_later boolean;
  v_stock_before numeric;
  v_cost_before numeric;
  v_purchase_cost numeric;
  v_quantity numeric;
  v_produced_cost numeric;
  v_new_cost numeric;
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) not in ('admin', 'owner') then
    raise exception 'Not authorized to delete purchases for this club.'
      using errcode = '42501';
  end if;

  -- 220: the Stock Purchase feature, as the page requires (owners always have it).
  -- A non-member has no feature, so this also refuses the caller the role check
  -- above let through (a null role is not "not in").
  if not public.current_user_can_access_club_feature(p_club_id, 'stock_purchase') then
    raise exception 'Stock purchase access is required to delete purchases.'
      using errcode = '42501';
  end if;

  select *
  into v_purchase
  from public.stock_purchases
  where id = p_purchase_id
    and club_id = p_club_id
  for update;

  if not found then
    raise exception 'Stock purchase does not exist in this club.'
      using errcode = 'P0002';
  end if;

  select current_stock, cost_price, purchase_deleted_at
  into v_current_stock, v_current_cost, v_purchase_deleted_at
  from public.products
  where id = v_purchase.product_id
    and club_id = p_club_id
  for update;

  if not found then
    raise exception 'Product does not exist for this club.'
      using errcode = '23503';
  end if;

  v_business_date := public.club_business_date(p_club_id);
  if exists (
    select 1
    from public.daily_stock_counts
    where club_id = p_club_id
      and product_id = v_purchase.product_id
      and (date > v_purchase.date or (date = v_purchase.date and v_purchase.date <> v_business_date))
  ) then
    raise exception 'Cannot delete a purchase included in a closed stock date.'
      using errcode = '55000';
  end if;

  select added_today, closing_stock
  into v_count_added, v_count_closing
  from public.daily_stock_counts
  where club_id = p_club_id
    and product_id = v_purchase.product_id
    and date = v_purchase.date
  for update;
  v_has_count := found;

  -- The saved count already sold these units: removing them would need a negative
  -- closing or a change to recorded sales, which only a new count can decide.
  if v_has_count and (v_count_added < v_purchase.quantity or v_count_closing < v_purchase.quantity) then
    raise exception 'Cannot delete a purchase the saved closing has already counted as sold.'
      using errcode = '55000';
  end if;

  v_remaining_stock := coalesce(v_current_stock, 0) - v_purchase.quantity;
  if v_remaining_stock < 0 then
    raise exception 'Cannot delete purchase because current stock is lower than its quantity.'
      using errcode = '23514';
  end if;

  v_remaining_value := (coalesce(v_current_stock, 0) * coalesce(v_current_cost, 0))
    - (v_purchase.quantity * v_purchase.cost_price);

  -- 224: the cost the product had just before this purchase was averaged in,
  -- while no later purchase was averaged on top of it and the cost is still
  -- the average it produced; otherwise 220's value subtraction, never written
  -- as 0 or less.
  v_has_later := exists (
    select 1
    from public.stock_purchases later
    where later.club_id = p_club_id
      and later.product_id = v_purchase.product_id
      and later.id <> v_purchase.id
      and later.created_at >= v_purchase.created_at
  );

  -- The cost this purchase produced, by 025's update_stock_on_purchase
  -- (same branches, no rounding), from the snapshot taken just before it.
  if v_purchase.cost_before is not null and v_purchase.stock_before is not null then
    v_stock_before := v_purchase.stock_before;
    v_cost_before := v_purchase.cost_before;
    v_quantity := coalesce(v_purchase.quantity, 0);
    v_purchase_cost := v_purchase.cost_price;
    if v_stock_before + v_quantity <= 0 then
      v_produced_cost := coalesce(nullif(v_purchase_cost, 0), v_cost_before, 0);
    elsif v_stock_before <= 0 then
      v_produced_cost := coalesce(v_purchase_cost, 0);
    elsif v_quantity <= 0 then
      v_produced_cost := v_cost_before;
    else
      v_produced_cost := (
        (v_stock_before * v_cost_before) +
        (v_quantity * coalesce(v_purchase_cost, 0))
      ) / (v_stock_before + v_quantity);
    end if;
  end if;

  -- Rule 1 only while the snapshot still holds (no purchase of the product
  -- was deleted under rule 2 since this one was recorded) and the cost is
  -- still what this purchase made it: a cost the owner set in the catalog
  -- since is kept by rule 2 instead.
  v_restores := v_produced_cost is not null
    and not v_has_later
    and (v_purchase_deleted_at is null or v_purchase_deleted_at < v_purchase.created_at)
    and abs(coalesce(v_current_cost, 0) - v_produced_cost) <= 0.000001;

  if v_restores then
    v_new_cost := v_purchase.cost_before;
  elsif v_remaining_stock > 0 and v_remaining_value / v_remaining_stock > 0 then
    v_new_cost := v_remaining_value / v_remaining_stock;
  else
    v_new_cost := coalesce(v_current_cost, 0);
  end if;

  delete from public.stock_purchases
  where id = v_purchase.id;

  if v_has_count then
    update public.daily_stock_counts
    set added_today = added_today - v_purchase.quantity,
        closing_stock = closing_stock - v_purchase.quantity,
        updated_at = now()
    where club_id = p_club_id
      and product_id = v_purchase.product_id
      and date = v_purchase.date;
  end if;

  update public.products
  set current_stock = v_remaining_stock,
      cost_price = v_new_cost,
      -- Rule 2: every purchase recorded before now holds a snapshot that may
      -- include the deleted one, so none of them is restored from it again.
      purchase_deleted_at = case when v_restores then purchase_deleted_at else clock_timestamp() end,
      updated_at = now()
  where id = v_purchase.product_id
    and club_id = p_club_id;
end;
$$;

revoke all on function public.delete_stock_purchase(uuid, uuid)
  from public, anon;
grant execute on function public.delete_stock_purchase(uuid, uuid)
  to authenticated;
