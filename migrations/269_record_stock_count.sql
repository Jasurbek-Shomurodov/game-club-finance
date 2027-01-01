-- Count what is on the shelf, not the difference (docs/plans/count-stock-by-shelf.md).
-- Owner's request, 1 Jan 2027: a count of 11 where the app expected 9 was saved as
-- 2 missing, so stock read 7 (corrected by 268). The screen now sends the count
-- itself; the direction is worked out here and the result is checked.
--
-- NEW FUNCTION record_stock_count(club, date, product, counted, expected, note, sheet):
--   expected is the stock the screen showed, the row's own shortage or correction
--   included. The difference joins what the row already carries: +2 recorded, 8
--   shown and 7 counted make +1. Below 0 the day's total is a shortage, above it a
--   correction, at 0 the record is removed.
--   * A count that matches writes nothing (returns 0), except a changed note of what
--     is recorded. The row is saved as it stands to see the stock there is, and that
--     save is undone.
--   * It saves through record_stock_write_off (263), which keeps the rules on who,
--     which day, costs, later days and shortages charged to staff, then reads the
--     row back: closing stock must be exactly what was counted, else all is undone
--     and refused (23514, hint stock_changed_since_count). It comes to the real stock
--     + counted - expected, so an expected that is not the real stock, from a screen
--     that was out of date, never saves.
--   * A row that carries an expired or a free-text adjustment that day is refused
--     (23514, hint count_has_write_off): one row holds one adjustment.
--   * sheet: the whole day's counts, for a day that has none saved (its first save
--     covers every product, as on Closing Stock). It is saved through
--     save_closing_stock_counts (263) with the count put in, under the same checks;
--     a day saved meanwhile is refused (stock_changed_since_count).
--
-- NEW CHECK products_current_stock_nonnegative: current_stock >= 0. Production had
-- 0 negative rows of 241 on 1 Jan 2027. Every writer already keeps it: a purchase
-- adds, deleting one is refused below 0 (224), a saved count sets its closing stock,
-- which 034 keeps at 0 or more, and the catalog form sends 0 or more.
--
-- Not destructive: no row, policy or existing function changes. Re-runnable.

set local lock_timeout = '5s';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.products'::regclass
      and conname = 'products_current_stock_nonnegative'
  ) then
    alter table public.products
      add constraint products_current_stock_nonnegative check (current_stock >= 0);
  end if;
end;
$$;

create or replace function public.record_stock_count(
  p_club_id uuid,
  p_date date,
  p_product_id uuid,
  p_counted numeric,
  p_expected numeric,
  p_note text default null,
  p_sheet jsonb default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_adjustment numeric;
  v_reason text;
  v_kind text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_closing numeric;
  v_note_changed boolean;
  v_saved integer;
  v_hint text;
begin
  -- record_stock_write_off checks the same again; asked here first so that nobody
  -- else can take the club's lock or learn what the row carries.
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
    or p_counted < 0
    or p_expected < 0
    or p_counted <> trunc(p_counted)
    or p_expected <> trunc(p_expected)
    or (p_sheet is not null and jsonb_typeof(p_sheet) <> 'array') then
    raise exception 'A stock count needs a product and whole, non-negative quantities.'
      using errcode = '22023';
  end if;

  -- The lock every stock save takes. The rows are locked by the save itself, product
  -- first, in the order deleting a purchase takes them.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));

  if p_sheet is not null and exists (
    select 1 from public.daily_stock_counts counts
    where counts.club_id = p_club_id and counts.date = p_date
  ) then
    raise exception 'This day has been saved since it was opened; nothing was saved.'
      using errcode = '23514', hint = 'stock_changed_since_count';
  end if;

  select counts.adjustment_quantity, btrim(coalesce(counts.adjustment_reason, ''))
  into v_adjustment, v_reason
  from public.daily_stock_counts counts
  where counts.club_id = p_club_id
    and counts.product_id = p_product_id
    and counts.date = p_date;
  v_adjustment := coalesce(v_adjustment, 0);

  if (v_adjustment < 0 and v_reason !~ '^shortage(:|$)')
    or (v_adjustment > 0 and v_reason !~ '^correction(:|$)') then
    raise exception 'This product already carries another write-off on this day; a count cannot be saved with it.'
      using errcode = '23514', hint = 'count_has_write_off';
  end if;

  if p_counted = p_expected then
    -- Nothing to add. Saved as it stands to see the stock there is, by the save's own
    -- rules, and undone unless the note of what is recorded was changed.
    begin
      v_saved := public.record_stock_write_off(
        p_club_id,
        p_date,
        p_product_id,
        case when v_adjustment < 0 then 'shortage' else 'correction' end,
        abs(v_adjustment),
        p_note
      );
      select counts.closing_stock, v_adjustment <> 0 and counts.adjustment_reason is distinct from v_reason
      into v_closing, v_note_changed
      from public.daily_stock_counts counts
      where counts.club_id = p_club_id
        and counts.product_id = p_product_id
        and counts.date = p_date;
      if v_closing is distinct from p_expected or not v_note_changed then
        raise exception 'Only looked at.' using errcode = 'GC269';
      end if;
    exception when sqlstate 'GC269' then
      v_saved := 0;
    end;
  else
    -- Closing stock comes to the real stock + counted - expected, so the check below
    -- refuses any expected other than the real stock.
    v_adjustment := v_adjustment + p_counted - p_expected;
    v_kind := case when v_adjustment < 0 then 'shortage' else 'correction' end;
    if p_sheet is null then
      begin
        v_saved := public.record_stock_write_off(
          p_club_id, p_date, p_product_id, v_kind, abs(v_adjustment), p_note
        );
      exception when check_violation then
        get stacked diagnostics v_hint = pg_exception_hint;
        -- It would close below 0: fewer units are left than the screen showed.
        if v_hint = 'write_off_exceeds_stock' then
          raise exception 'The stock of this product has changed since it was counted; nothing was saved.'
            using errcode = '23514', hint = 'stock_changed_since_count';
        end if;
        raise;
      end;
    else
      v_saved := public.save_closing_stock_counts(p_club_id, p_date, (
        select jsonb_agg(
          case when item ->> 'product_id' = p_product_id::text then item || jsonb_build_object(
            'closing_stock', p_counted,
            'adjustment_quantity', v_adjustment,
            'adjustment_reason', v_kind || coalesce(': ' || v_note, '')
          ) else item end
          order by position
        )
        from jsonb_array_elements(p_sheet) with ordinality as sheet(item, position)
      ));
    end if;

    select counts.closing_stock
    into v_closing
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = p_product_id
      and counts.date = p_date;
  end if;

  -- v_closing is null when the sheet did not have the product.
  if v_closing is distinct from p_counted then
    raise exception 'The stock of this product has changed since it was counted; nothing was saved.'
      using errcode = '23514', hint = 'stock_changed_since_count';
  end if;

  return v_saved;
end;
$$;

comment on function public.record_stock_count(uuid, date, uuid, numeric, numeric, text, jsonb) is
  'Saves how many units of a product were counted: the day''s shortage or correction is worked out here, saved through record_stock_write_off (or with the whole sheet of a day not saved yet), and refused unless the screen''s stock was current and closing stock then equals the count (269).';

revoke all on function public.record_stock_count(uuid, date, uuid, numeric, numeric, text, jsonb)
  from public, anon;
grant execute on function public.record_stock_count(uuid, date, uuid, numeric, numeric, text, jsonb)
  to authenticated;
