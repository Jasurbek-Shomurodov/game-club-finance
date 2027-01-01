-- A shelf count takes the day's sales with it (docs/plans/count-with-sales.md).
-- A count is compared with the stock the app shows, so units sold before it and
-- entered after it came off twice: first as missing, then as sold. At Algoritm on
-- 29 Dec 2026 that could explain up to 39 units of 12 products.
--
-- NEW FUNCTION record_stock_count_with_sales(club, date, product, counted, expected,
--   sold, sold_shown, note): a count of the open day together with what the product sold
--   that day up to the count, giveaways not included.
--   expected   the stock the screen showed, before the sales not saved yet (as in 269)
--   sold       the day's whole sold number, never below
--   sold_shown the saved one the screen showed; another one saved meanwhile is refused
--              (23514, hint stock_changed_since_count), as is another stock
--   * With no new sales it is record_stock_count (269) as it stands.
--   * With new ones, counted + new sales is what the shelf held before them:
--     record_stock_count works the day's shortage or correction out from that by its own
--     rules and refusals, and that save is undone. Sales, adjustment and closing stock
--     then go through save_closing_stock_counts (263) in ONE save of the row, so
--     permissions, prices, costs and the entry modes stay there, and the audit log and the
--     notices made from it see one change, with the real closing stock.
--   * Saved in one step, a row may have sold more than the app had: the correction it
--     needs is in it. Closing stock + sold + giveaways is then what there was, never
--     below 0, so no row constraint refuses it.
--   * Then the row is read back: closing stock must be what was counted and sold what was
--     typed, else everything is undone.
--   Giveaways and the promotion of the row stay. An ingredient has no sales of its own
--   (refused by the save, hint ingredient_not_sold). A past day is refused (22023): its
--   counts stay with record_stock_count.
--
-- Not destructive: no row, policy or existing function changes. Re-runnable.

set local lock_timeout = '5s';

create or replace function public.record_stock_count_with_sales(
  p_club_id uuid,
  p_date date,
  p_product_id uuid,
  p_counted numeric,
  p_expected numeric,
  p_sold numeric,
  p_sold_shown numeric,
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sold numeric;
  v_closing numeric;
  v_adjustment numeric;
  v_reason text;
  v_giveaway numeric;
  v_promotion_id uuid;
  v_saved integer;
begin
  -- The functions below check the same again; asked here first so that nobody else
  -- can take the club's lock or learn what the product sold.
  if auth.uid() is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;
  if coalesce(public.current_user_club_role(p_club_id)::text, '') not in ('admin', 'owner')
    or not public.current_user_can_access_club_feature(p_club_id, 'closing_stock') then
    raise exception 'Not authorized to save stock counts for this club.'
      using errcode = '42501';
  end if;

  if p_product_id is null
    or p_counted is null
    or p_expected is null
    or p_sold is null
    or p_sold_shown is null
    or p_counted < 0
    or p_expected < 0
    or p_sold_shown < 0
    or p_counted <> trunc(p_counted)
    or p_expected <> trunc(p_expected)
    or p_sold <> trunc(p_sold)
    or p_sold_shown <> trunc(p_sold_shown) then
    raise exception 'A stock count needs a product and whole, non-negative quantities.'
      using errcode = '22023';
  end if;
  if p_sold < p_sold_shown then
    raise exception 'The units sold cannot be fewer than the saved ones; correct that sale on Closing Stock.'
      using errcode = '22023';
  end if;
  if p_date is distinct from public.club_business_date(p_club_id) then
    raise exception 'A count with sales is for the open business day only.'
      using errcode = '22023';
  end if;

  -- The lock every stock save takes, so the sold number read here stays the saved one.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));

  select counts.sold_quantity
  into v_sold
  from public.daily_stock_counts counts
  where counts.club_id = p_club_id
    and counts.product_id = p_product_id
    and counts.date = p_date;
  if coalesce(v_sold, 0) <> p_sold_shown then
    raise exception 'The sales of this product have changed since it was counted; nothing was saved.'
      using errcode = '23514', hint = 'stock_changed_since_count';
  end if;

  if p_sold = p_sold_shown then
    v_saved := public.record_stock_count(p_club_id, p_date, p_product_id, p_counted, p_expected, p_note);
  else
    -- What the count makes of the day's shortage or correction, without leaving it saved.
    begin
      perform public.record_stock_count(
        p_club_id, p_date, p_product_id, p_counted + p_sold - p_sold_shown, p_expected, p_note
      );
      select counts.adjustment_quantity, counts.adjustment_reason, counts.giveaway_quantity, counts.promotion_id
      into v_adjustment, v_reason, v_giveaway, v_promotion_id
      from public.daily_stock_counts counts
      where counts.club_id = p_club_id
        and counts.product_id = p_product_id
        and counts.date = p_date;
      raise exception 'Only looked at.' using errcode = 'GC274';
    exception when sqlstate 'GC274' then
      null;
    end;

    -- No row yet when the count matches on a product not saved today: no adjustment, no giveaway.
    v_saved := public.save_closing_stock_counts(
      p_club_id,
      p_date,
      jsonb_build_array(jsonb_build_object(
        'product_id', p_product_id,
        'closing_stock', p_counted,
        'sold_quantity', p_sold,
        'adjustment_quantity', coalesce(v_adjustment, 0),
        'adjustment_reason', v_reason,
        'giveaway_quantity', coalesce(v_giveaway, 0),
        'promotion_id', v_promotion_id
      ))
    );

    select counts.closing_stock, counts.sold_quantity
    into v_closing, v_sold
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = p_product_id
      and counts.date = p_date;
    if v_closing is distinct from p_counted or v_sold is distinct from p_sold then
      raise exception 'The stock of this product has changed since it was counted; nothing was saved.'
        using errcode = '23514', hint = 'stock_changed_since_count';
    end if;
  end if;

  return v_saved;
end;
$$;

comment on function public.record_stock_count_with_sales(uuid, date, uuid, numeric, numeric, numeric, numeric, text) is
  'Saves how many units of a product were counted on the open day together with what it sold that day up to the count, in one save: the shortage or correction is what record_stock_count (269) makes of the count once the sales not saved yet are off the stock. Refused unless the screen''s stock and sold number were current (274).';

revoke all on function public.record_stock_count_with_sales(uuid, date, uuid, numeric, numeric, numeric, numeric, text)
  from public, anon;
grant execute on function public.record_stock_count_with_sales(uuid, date, uuid, numeric, numeric, numeric, numeric, text)
  to authenticated;
