-- Tech cards for made-to-order bar products (docs/plans/product-tech-cards.md).
--
-- Owner, 29 Dec 2026: two coffees, both made to order, "both should have tech cards like
-- sugar 80 grams + 50 gram maccoffee + reusable cup, or 3v1 + reusable".
--
-- An INGREDIENT is a tracked product that is never sold: it is bought, counted and written
-- off like any other, in pieces, grams or millilitres. A TECH CARD lists what one unit of a
-- made-to-order product takes of each ingredient. Saving the day's sales takes the
-- ingredients out of stock and gives the product its cost:
--
--   used(ingredient, day) = sum over products of amount per unit x (sold + giveaway)
--   closing(ingredient)   = previous + added + adjustment - used         (sold 0, income 0)
--   cost price(product)   = sum(amount per unit x the ingredient's average cost)
--
-- so what was used is charged once, on the product; an ingredient's own bar_cost is only
-- what was written off of it. The amounts of a saved day are kept (daily_recipe_usage): the
-- open day takes the current card and costs on every save of the product, a saved past day
-- keeps its own, and a past day saved before the card existed used nothing.
--
-- NEW
--   products.is_ingredient, products.unit     set when the product is created, then fixed
--   product_recipe_items                      the cards; read like products, written only by
--   set_product_recipe(club, product, items)  the owner's atomic replace
--   daily_recipe_usage                        a saved day's amounts per unit; read like
--                                             daily_stock_counts, written only by the save
--   daily_stock_counts.recipe_used_quantity   what the day's sales used of an ingredient
--   guards: an ingredient in a card, or used by today's saved counts, cannot be archived or
--   made inactive, and no promotion may give an ingredient away
--
-- REPLACED FUNCTIONS (need the owner's yes before the push; signature, security,
-- search_path and grants kept; each is its newest earlier body plus the parts marked 263)
--   validate_daily_stock_count_integrity()    228's
--   save_closing_stock_counts(...)            223's
--   record_stock_write_off(...)               188's
--   charge_stock_shortage(...)                215's: an ingredient has no sale price, so its
--                                             shortage is charged at cost on either basis
-- For a club with no ingredient and no card every one of them does what it did.
--
-- No existing row is updated or deleted, and nothing is dropped. It can run again.

-- Give up rather than wait on a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- 1. Ingredients ----------------------------------------------------------------

alter table public.products
  add column if not exists is_ingredient boolean not null default false,
  add column if not exists unit text not null default 'pcs';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_unit_check' and conrelid = 'public.products'::regclass) then
    alter table public.products add constraint products_unit_check check (unit in ('pcs', 'g', 'ml'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_ingredient_tracked' and conrelid = 'public.products'::regclass) then
    alter table public.products add constraint products_ingredient_tracked check (not is_ingredient or tracks_inventory);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_ingredient_no_sale_price' and conrelid = 'public.products'::regclass) then
    alter table public.products add constraint products_ingredient_no_sale_price check (not is_ingredient or sale_price = 0);
  end if;
end;
$$;

comment on column public.products.is_ingredient is
  'Bought and counted, never sold: used up by the tech cards of made-to-order products (263). Fixed once the product exists.';
comment on column public.products.unit is
  'What its stock, purchases and tech card amounts are counted in: pcs, g or ml (263). Fixed once the product exists.';

-- UPDATE on products is granted by column (034) and neither new column is granted, so a
-- browser can only set them on insert, which is the owner's (232). The trigger says the same
-- to every other path, and keeps the ingredients of live cards in the catalog.
create or replace function public.guard_product_ingredient()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if TG_OP = 'INSERT' then
    if NEW.is_ingredient and auth.uid() is not null
      and public.current_user_club_role(NEW.club_id) is distinct from 'owner' then
      raise exception 'Only a club owner can add an ingredient.' using errcode = '42501';
    end if;
    return NEW;
  end if;

  if NEW.is_ingredient is distinct from OLD.is_ingredient or NEW.unit is distinct from OLD.unit then
    raise exception 'Whether a product is an ingredient, and its unit, cannot be changed.'
      using errcode = '23514', hint = 'ingredient_fixed';
  end if;

  if OLD.is_ingredient
    and ((NEW.is_deleted and not OLD.is_deleted) or (OLD.is_active and not NEW.is_active)) then
    if exists (
      select 1
      from public.product_recipe_items items
      join public.products products
        on products.id = items.product_id
       and products.club_id = items.club_id
      where items.club_id = NEW.club_id
        and items.ingredient_id = NEW.id
        and not products.is_deleted
    ) then
      raise exception 'This ingredient is in a tech card. Take it out of the card first.'
        using errcode = '23514', hint = 'ingredient_in_recipe';
    end if;
    -- A save of the open day may still give back what today's counts used of it, and an
    -- archived product takes no stock operation (055): it would block the day's saves. With
    -- nothing used there is nothing to give back.
    if exists (
      select 1
      from public.daily_stock_counts counts
      where counts.club_id = NEW.club_id
        and counts.date = public.club_business_date(NEW.club_id)
        and counts.product_id = NEW.id
        and counts.recipe_used_quantity > 0
    ) then
      raise exception 'Today''s saved sales used this ingredient. It can be retired from the next business day.'
        using errcode = '23514', hint = 'ingredient_used_today';
    end if;
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_product_ingredient() from public, anon, authenticated;

-- 2. Tech cards -----------------------------------------------------------------

create table if not exists public.product_recipe_items (
  club_id uuid not null references public.clubs(id) on delete cascade,
  product_id uuid not null references public.products(id),
  ingredient_id uuid not null references public.products(id),
  quantity numeric not null,
  created_at timestamptz not null default now(),
  primary key (product_id, ingredient_id),
  constraint product_recipe_items_quantity_whole check (quantity > 0 and quantity = trunc(quantity))
);

comment on table public.product_recipe_items is
  'Tech cards (263): what one unit of a made-to-order product takes of each ingredient, in the ingredient''s unit.';

create index if not exists idx_product_recipe_items_ingredient on public.product_recipe_items (ingredient_id);
create index if not exists idx_product_recipe_items_club on public.product_recipe_items (club_id);

create or replace function public.validate_product_recipe_item()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.products products
    where products.id = NEW.product_id and products.club_id = NEW.club_id and not products.tracks_inventory
  ) then
    raise exception 'Only a made-to-order product of this club has a tech card.'
      using errcode = '23514', hint = 'recipe_product_invalid';
  end if;
  if not exists (
    select 1 from public.products products
    where products.id = NEW.ingredient_id and products.club_id = NEW.club_id and products.is_ingredient
  ) then
    raise exception 'A tech card takes only ingredients of this club.'
      using errcode = '23514', hint = 'recipe_ingredient_invalid';
  end if;
  return NEW;
end;
$$;
revoke all on function public.validate_product_recipe_item() from public, anon, authenticated;

create or replace trigger trg_validate_product_recipe_item
  before insert or update on public.product_recipe_items
  for each row execute function public.validate_product_recipe_item();

alter table public.product_recipe_items enable row level security;
revoke all on table public.product_recipe_items from public, anon, authenticated;
grant select on table public.product_recipe_items to authenticated;

drop policy if exists "club_read_product_recipe_items" on public.product_recipe_items;
create policy "club_read_product_recipe_items" on public.product_recipe_items
  for select to authenticated
  using (club_id in (select public.current_user_readable_clubs(
    array['dashboard', 'closing_stock', 'stock_purchase', 'reports', 'owner_profit', 'inventory']::text[])));

create or replace trigger trg_guard_product_ingredient
  before insert or update on public.products
  for each row execute function public.guard_product_ingredient();

-- The owner's save of one card: p_items is [{ "ingredient_id", "quantity" }, ...], the whole
-- card; an empty list clears it. Saved days keep the amounts they were saved with.
create or replace function public.set_product_recipe(p_club_id uuid, p_product_id uuid, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_ingredient_id uuid;
  v_quantity numeric;
  v_ids uuid[] := array[]::uuid[];
  v_quantities numeric[] := array[]::numeric[];
  v_found integer;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can change a tech card.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'A tech card is a list of ingredients.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'A tech card has at most 50 ingredients.' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    begin
      v_ingredient_id := nullif(v_item ->> 'ingredient_id', '')::uuid;
      v_quantity := nullif(v_item ->> 'quantity', '')::numeric;
    exception when invalid_text_representation then
      raise exception 'A tech card has an invalid ingredient or amount.' using errcode = '22023';
    end;
    if v_ingredient_id is null or v_ingredient_id = any(v_ids) then
      raise exception 'Each ingredient appears once in a tech card.' using errcode = '22023';
    end if;
    -- NaN and Infinity compare above any number, so the upper bound refuses them too.
    if v_quantity is null or v_quantity <= 0 or v_quantity > 1000000 or v_quantity <> trunc(v_quantity) then
      raise exception 'Tech card amounts are whole numbers above zero.' using errcode = '23514', hint = 'recipe_quantity_invalid';
    end if;
    v_ids := array_append(v_ids, v_ingredient_id);
    v_quantities := array_append(v_quantities, v_quantity);
  end loop;

  -- The lock every stock save of the club takes first, so no day is saved from half a card.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));

  perform 1 from public.products products
  where products.id = p_product_id
    and products.club_id = p_club_id
    and not products.tracks_inventory
    and not products.is_deleted
  for update;
  if not found then
    raise exception 'Only a made-to-order product of this club has a tech card.'
      using errcode = '23514', hint = 'recipe_product_invalid';
  end if;

  select count(*) into v_found
  from (
    select products.id from public.products products
    where products.id = any(v_ids)
      and products.club_id = p_club_id
      and products.is_ingredient
      and products.is_active
      and not products.is_deleted
    order by products.id
    for update
  ) locked;
  if v_found <> cardinality(v_ids) then
    raise exception 'A tech card takes only active ingredients of this club.'
      using errcode = '23514', hint = 'recipe_ingredient_invalid';
  end if;

  delete from public.product_recipe_items items
  where items.club_id = p_club_id and items.product_id = p_product_id;

  insert into public.product_recipe_items (club_id, product_id, ingredient_id, quantity)
  select p_club_id, p_product_id, card.ingredient_id, card.quantity
  from unnest(v_ids, v_quantities) as card(ingredient_id, quantity);

  return cardinality(v_ids);
end;
$$;

comment on function public.set_product_recipe(uuid, uuid, jsonb) is
  'Replaces a made-to-order product''s tech card (263); owner only, an empty list clears it.';
revoke all on function public.set_product_recipe(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_product_recipe(uuid, uuid, jsonb) to authenticated;

-- A promotion gives a product away; an ingredient never is.
create or replace function public.reject_ingredient_promotion()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.products products where products.id = NEW.product_id and products.is_ingredient) then
    raise exception 'An ingredient cannot be in a promotion.' using errcode = '23514', hint = 'ingredient_not_sold';
  end if;
  return NEW;
end;
$$;
revoke all on function public.reject_ingredient_promotion() from public, anon, authenticated;
create or replace trigger trg_reject_ingredient_promotion
  before insert or update of product_id on public.promotions
  for each row execute function public.reject_ingredient_promotion();

-- 3. A saved day's amounts and use ------------------------------------------------

create table if not exists public.daily_recipe_usage (
  club_id uuid not null references public.clubs(id) on delete cascade,
  date date not null,
  product_id uuid not null references public.products(id),
  ingredient_id uuid not null references public.products(id),
  quantity_per_unit numeric not null,
  primary key (club_id, date, product_id, ingredient_id),
  constraint daily_recipe_usage_quantity_whole check (quantity_per_unit > 0 and quantity_per_unit = trunc(quantity_per_unit))
);

comment on table public.daily_recipe_usage is
  'The tech card amounts per unit a saved stock count was worked out with (263). Written by save_closing_stock_counts only.';

alter table public.daily_recipe_usage enable row level security;
revoke all on table public.daily_recipe_usage from public, anon, authenticated;
grant select on table public.daily_recipe_usage to authenticated;

drop policy if exists "club_read_daily_recipe_usage" on public.daily_recipe_usage;
create policy "club_read_daily_recipe_usage" on public.daily_recipe_usage
  for select to authenticated
  using (club_id in (select public.current_user_readable_clubs(
    array['dashboard', 'closing_stock', 'reports', 'owner_profit']::text[])));

alter table public.daily_stock_counts
  add column if not exists recipe_used_quantity numeric not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'daily_stock_counts_recipe_used_whole' and conrelid = 'public.daily_stock_counts'::regclass) then
    alter table public.daily_stock_counts add constraint daily_stock_counts_recipe_used_whole
      check (recipe_used_quantity >= 0 and recipe_used_quantity = trunc(recipe_used_quantity));
  end if;
end;
$$;

comment on column public.daily_stock_counts.recipe_used_quantity is
  'What the day''s sales and giveaways used of an ingredient by tech card (263). Sold = previous + added + adjustment - giveaway - recipe used - closing.';

-- What there was of an ingredient at the start of a past day before its first count. Its stock
-- may come from the catalog (the opening stock it was added with), which no receipt tells: the
-- opening is worked back from the first later count, or from live stock with no count at all.
-- Starting such a day from its receipts alone, as other products do, would lose that stock in
-- every later day.
create or replace function public.ingredient_opening_before_counts(p_club_id uuid, p_product_id uuid, p_date date)
returns numeric
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select greatest(coalesce(
    (
      select counts.previous_stock - coalesce((
        select sum(purchases.quantity)
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id
          and purchases.product_id = p_product_id
          and purchases.date >= p_date
          and purchases.date < counts.date
      ), 0)
      from public.daily_stock_counts counts
      where counts.club_id = p_club_id
        and counts.product_id = p_product_id
        and counts.date > p_date
      order by counts.date
      limit 1
    ),
    (
      select products.current_stock - coalesce((
        select sum(purchases.quantity)
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id
          and purchases.product_id = p_product_id
          and purchases.date >= p_date
      ), 0)
      from public.products products
      where products.club_id = p_club_id
        and products.id = p_product_id
    ),
    0
  ), 0);
$$;
revoke all on function public.ingredient_opening_before_counts(uuid, uuid, date) from public, anon, authenticated;

-- 4. The stock row's integrity (228's, plus 263) -----------------------------------

create or replace function public.validate_daily_stock_count_integrity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tracks_inventory boolean;
  v_is_ingredient boolean;
  v_expected_sold numeric;
  v_base_cost numeric;
  v_credit numeric;
begin
  select products.tracks_inventory, products.is_ingredient
  into v_tracks_inventory, v_is_ingredient
  from public.products products
  where products.id = NEW.product_id
    and products.club_id = NEW.club_id;

  if not found then
    raise exception 'Product does not exist in this club.'
      using errcode = '23503';
  end if;

  -- 263: only an ingredient is used by tech cards, and it is never sold or given away.
  if v_is_ingredient and (NEW.sold_quantity <> 0 or NEW.giveaway_quantity <> 0) then
    raise exception 'Ingredients cannot be sold or given away.'
      using errcode = '23514', hint = 'ingredient_not_sold';
  end if;
  if not v_is_ingredient and NEW.recipe_used_quantity <> 0 then
    raise exception 'Only an ingredient can be used by a tech card.'
      using errcode = '23514';
  end if;

  if v_tracks_inventory then
    v_expected_sold := NEW.previous_stock
      + NEW.added_today
      + NEW.adjustment_quantity
      - NEW.giveaway_quantity
      - NEW.recipe_used_quantity
      - NEW.closing_stock;

    if v_expected_sold < 0 then
      raise exception 'Closing stock exceeds available stock. Record an explicit inventory adjustment with a reason.'
        using errcode = '23514';
    end if;

    if NEW.sold_quantity <> v_expected_sold then
      raise exception 'Sold quantity does not match opening stock, purchases, adjustment, giveaways, and closing stock.'
        using errcode = '23514';
    end if;
  elsif NEW.previous_stock <> 0
    or NEW.added_today <> 0
    or NEW.adjustment_quantity <> 0
    or NEW.closing_stock <> 0 then
    raise exception 'Made-to-order products cannot carry inventory quantities or adjustments.'
      using errcode = '23514';
  end if;

  if NEW.writeoff_cost <> public.stock_write_off_quantity(NEW.adjustment_quantity, NEW.adjustment_reason) * NEW.cost_price then
    raise exception 'Write-off cost does not match the write-off quantity and cost price.'
      using errcode = '23514';
  end if;

  -- 228: what live charges to staff brought back of the write-off, capped at
  -- it; a row with nothing written off has nothing to bring back.
  if NEW.writeoff_cost = 0 then
    v_credit := 0;
  else
    v_credit := greatest(0, least(
      round(least(public.stock_shortage_charged_money(NEW.club_id, NEW.date, NEW.product_id), NEW.writeoff_cost), 2),
      NEW.writeoff_cost
    ));
  end if;
  v_base_cost := (NEW.sold_quantity + NEW.giveaway_quantity) * NEW.cost_price + NEW.writeoff_cost;

  -- Writers send the cost before the credit; a row an update leaves alone
  -- keeps the net cost it had (its old credit), or already has the new one.
  if NEW.bar_income <> NEW.sold_quantity * NEW.sale_price
    or not (
      NEW.bar_cost = v_base_cost
      or NEW.bar_cost = v_base_cost - v_credit
      or (TG_OP = 'UPDATE' and NEW.bar_cost = v_base_cost - OLD.charge_credit)
    )
    or NEW.bar_profit <> (NEW.sold_quantity * NEW.sale_price) - NEW.bar_cost then
    raise exception 'Saved bar amounts do not match sold quantity, giveaways, write-offs and prices.'
      using errcode = '23514';
  end if;

  NEW.charge_credit := v_credit;
  NEW.bar_cost := v_base_cost - v_credit;
  NEW.bar_profit := NEW.bar_income - NEW.bar_cost;
  return NEW;
end;
$$;

revoke all on function public.validate_daily_stock_count_integrity()
  from public, anon, authenticated;

-- 5. Saving the day's counts (223's, plus 263) --------------------------------------

create or replace function public.save_closing_stock_counts(
  p_club_id uuid,
  p_date date,
  p_counts jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_business_date date;
  v_item jsonb;
  v_product public.products%rowtype;
  v_existing public.daily_stock_counts%rowtype;
  v_has_existing boolean;
  v_product_id uuid;
  v_product_ids uuid[] := array[]::uuid[];
  v_previous numeric;
  v_previous_date date;
  v_carried_purchases numeric;
  v_added numeric;
  v_purchase_added numeric;
  v_adjustment numeric;
  v_adjustment_reason text;
  v_giveaway numeric;
  v_writeoff_cost numeric;
  v_promotion_id uuid;
  v_closing numeric;
  v_requested_sold numeric;
  v_sold numeric;
  v_sale_price numeric;
  v_cost_price numeric;
  v_adjustment_recorded_by uuid;
  v_adjustment_recorded_at timestamptz;
  v_future_date date;
  v_future_product_id uuid;
  v_updated_count integer := 0;
  v_sold_entry boolean;
  -- 263: tech cards.
  v_snapshot_ids uuid[];
  v_recipe_cost numeric;
  v_ingredient_items jsonb := '{}'::jsonb;
  v_ingredient_ids uuid[] := array[]::uuid[];
  v_recipe_used numeric;
  v_ingredient_updates integer := 0;
begin
  if v_actor is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;

  v_role := public.current_user_club_role(p_club_id);
  if v_role not in ('admin', 'owner')
    or not public.current_user_can_access_club_feature(p_club_id, 'closing_stock') then
    raise exception 'Not authorized to save stock counts for this club.'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));

  -- 223: how this club records the bar (sold entered, or closing counted).
  -- An unset mode falls back to the name rule usesSoldQuantityEntry uses.
  select coalesce(
    clubs.stock_entry_mode = 'sold',
    strpos(lower(coalesce(clubs.name, '')), 'pixel') > 0
  )
  into v_sold_entry
  from public.clubs clubs
  where clubs.id = p_club_id;
  v_sold_entry := coalesce(v_sold_entry, false);

  v_business_date := public.club_business_date(p_club_id);
  if p_date is null or p_date > v_business_date then
    raise exception 'Stock count date cannot be in the future.'
      using errcode = '22008';
  end if;

  if v_role = 'admin' and p_date <> v_business_date then
    raise exception 'Admins can only save the current business day.'
      using errcode = '42501';
  end if;

  if p_counts is null
    or jsonb_typeof(p_counts) <> 'array'
    or jsonb_array_length(p_counts) = 0 then
    raise exception 'At least one stock count is required.'
      using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_counts)
  loop
    begin
      v_product_id := nullif(v_item ->> 'product_id', '')::uuid;
      v_closing := nullif(v_item ->> 'closing_stock', '')::numeric;
      v_requested_sold := nullif(v_item ->> 'sold_quantity', '')::numeric;
      v_adjustment := coalesce(nullif(v_item ->> 'adjustment_quantity', '')::numeric, 0);
      v_giveaway := coalesce(nullif(v_item ->> 'giveaway_quantity', '')::numeric, 0);
      v_promotion_id := nullif(v_item ->> 'promotion_id', '')::uuid;
    exception when invalid_text_representation then
      raise exception 'Stock count contains an invalid product or numeric value.'
        using errcode = '22023';
    end;

    if v_product_id is null or v_product_id = any(v_product_ids) then
      raise exception 'Each product must appear exactly once in the stock count.'
        using errcode = '22023';
    end if;
    v_product_ids := array_append(v_product_ids, v_product_id);

    select products.*
    into v_product
    from public.products products
    where products.id = v_product_id
      and products.club_id = p_club_id
      and products.is_active
      and not products.is_deleted
    for update;

    if not found then
      raise exception 'Active product does not exist in this club.'
        using errcode = '23503';
    end if;

    -- 263: an ingredient is worked out after every sale of the payload is saved.
    if v_product.is_ingredient then
      if coalesce(v_requested_sold, 0) <> 0 or v_giveaway <> 0 then
        raise exception 'Ingredients cannot be sold or given away.'
          using errcode = '23514', hint = 'ingredient_not_sold';
      end if;
      v_ingredient_items := v_ingredient_items || jsonb_build_object(v_product_id::text, v_item);
      v_ingredient_ids := array_append(v_ingredient_ids, v_product_id);
      continue;
    end if;

    select counts.*
    into v_existing
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = v_product_id
      and counts.date = p_date
    for update;
    v_has_existing := found;

    select counts.closing_stock, counts.date
    into v_previous, v_previous_date
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = v_product_id
      and counts.date < p_date
    order by counts.date desc
    limit 1;

    select sum(purchases.quantity)
    into v_purchase_added
    from public.stock_purchases purchases
    where purchases.club_id = p_club_id
      and purchases.product_id = v_product_id
      and purchases.date = p_date;

    -- Same-day purchases stay in added_today. Receipts on skipped dates
    -- belong to the opening balance and must not disappear between closings.
    select coalesce(sum(purchases.quantity), 0)
    into v_carried_purchases
    from public.stock_purchases purchases
    where purchases.club_id = p_club_id
      and purchases.product_id = v_product_id
      and (v_previous_date is null or purchases.date > v_previous_date)
      and purchases.date < p_date;

    if v_previous is not null then
      v_previous := v_previous + v_carried_purchases;
    end if;

    v_adjustment_reason := nullif(btrim(v_item ->> 'adjustment_reason'), '');

    if not v_product.tracks_inventory then
      if v_adjustment <> 0
        or coalesce(v_closing, 0) <> 0
        or v_adjustment_reason is not null then
        raise exception 'Made-to-order products cannot carry inventory quantities or adjustments.'
          using errcode = '23514';
      end if;
      v_previous := 0;
      v_added := 0;
      v_adjustment := 0;
      v_closing := 0;
    else
      if v_previous is null then
        v_previous := case
          when v_has_existing then v_existing.previous_stock
          when p_date = v_business_date then greatest(v_product.current_stock - coalesce(v_purchase_added, 0), 0)
          else v_carried_purchases
        end;
      end if;

      if v_has_existing and p_date < v_business_date then
        -- Keep an existing historical row editable using its displayed
        -- snapshot. An explicit edit to an earlier closing still recalculates
        -- the forward chain below; deployment alone must not alter history.
        v_previous := v_existing.previous_stock;
        v_added := v_existing.added_today;
      elsif v_purchase_added is not null and v_purchase_added <> trunc(v_purchase_added) then
        if v_has_existing then
          v_added := v_existing.added_today;
        else
          raise exception 'Legacy fractional purchases require an existing reconciled stock count.'
            using errcode = '23514';
        end if;
      else
        v_added := coalesce(
          v_purchase_added,
          case when v_has_existing then v_existing.added_today else 0 end
        );
      end if;
    end if;

    if v_adjustment = 0 then
      v_adjustment_reason := null;
    end if;
    v_sale_price := case when v_has_existing then v_existing.sale_price else v_product.sale_price end;
    v_cost_price := case when v_has_existing then v_existing.cost_price else v_product.cost_price end;

    -- 263: the open day, and a day's first count, take the current tech card
    -- and the ingredients' current average cost; a saved past count keeps the
    -- amounts and the cost it was saved with.
    if not v_product.tracks_inventory then
      select array_agg(usage.ingredient_id)
      into v_snapshot_ids
      from public.daily_recipe_usage usage
      where usage.club_id = p_club_id
        and usage.date = p_date
        and usage.product_id = v_product_id;
      v_ingredient_ids := v_ingredient_ids || coalesce(v_snapshot_ids, array[]::uuid[]);

      if not v_has_existing or p_date = v_business_date then
        delete from public.daily_recipe_usage usage
        where usage.club_id = p_club_id
          and usage.date = p_date
          and usage.product_id = v_product_id;

        insert into public.daily_recipe_usage (club_id, date, product_id, ingredient_id, quantity_per_unit)
        select items.club_id, p_date, items.product_id, items.ingredient_id, items.quantity
        from public.product_recipe_items items
        where items.club_id = p_club_id
          and items.product_id = v_product_id;

        select sum(usage.quantity_per_unit * coalesce(ingredients.cost_price, 0)),
          v_ingredient_ids || coalesce(array_agg(usage.ingredient_id), array[]::uuid[])
        into v_recipe_cost, v_ingredient_ids
        from public.daily_recipe_usage usage
        join public.products ingredients
          on ingredients.id = usage.ingredient_id
         and ingredients.club_id = usage.club_id
        where usage.club_id = p_club_id
          and usage.date = p_date
          and usage.product_id = v_product_id;

        if v_recipe_cost is not null then
          v_cost_price := v_recipe_cost;
        elsif v_snapshot_ids is not null then
          -- The card was cleared since this count was saved: the catalog cost.
          v_cost_price := v_product.cost_price;
        end if;
      end if;
    end if;

    if v_previous < 0
      or v_added < 0
      or v_closing is null
      or v_closing < 0
      or v_requested_sold is null
      or v_requested_sold < 0
      or v_giveaway < 0
      or v_previous <> trunc(v_previous)
      or v_added <> trunc(v_added)
      or v_adjustment <> trunc(v_adjustment)
      or v_giveaway <> trunc(v_giveaway)
      or v_closing <> trunc(v_closing)
      or v_requested_sold <> trunc(v_requested_sold) then
      raise exception 'Stock quantities must be non-negative whole numbers; only adjustments may be signed.'
        using errcode = '23514';
    end if;

    if v_adjustment <> 0 and v_adjustment_reason is null then
      raise exception 'A non-zero inventory adjustment requires a reason.'
        using errcode = '23514';
    end if;

    -- A promotion link is informational; the giveaway quantity is the ledger
    -- fact. Any linked promotion must belong to this club and product.
    if v_giveaway = 0 then
      v_promotion_id := null;
    elsif v_promotion_id is not null and not exists (
      select 1 from public.promotions promotions
      where promotions.id = v_promotion_id
        and promotions.club_id = p_club_id
        and promotions.product_id = v_product_id
    ) then
      raise exception 'Promotion does not exist for this product in this club.'
        using errcode = '23503';
    end if;

    if v_product.tracks_inventory then
      if v_previous + v_added + v_adjustment < 0 then
        raise exception 'Inventory adjustment makes available stock negative.'
          using errcode = '23514';
      end if;

      v_sold := v_previous + v_added + v_adjustment - v_giveaway - v_closing;
      if v_sold < 0 then
        raise exception 'Closing stock exceeds available stock. Record an explicit inventory adjustment with a reason.'
          using errcode = '23514';
      end if;

      if v_requested_sold <> v_sold then
        raise exception 'Sold quantity does not match the stock movement.'
          using errcode = '23514';
      end if;
    else
      v_sold := v_requested_sold;
      v_adjustment_reason := null;
    end if;

    v_writeoff_cost := public.stock_write_off_quantity(v_adjustment, v_adjustment_reason) * v_cost_price;

    -- Admins may record a write-off or add to one (same reason, note free);
    -- every other adjustment change, including reducing or removing a
    -- write-off, stays with the owner.
    if v_role = 'admin' and (
      v_adjustment is distinct from case when v_has_existing then v_existing.adjustment_quantity else 0 end
      or v_adjustment_reason is distinct from case when v_has_existing then v_existing.adjustment_reason else null end
    ) and not public.stock_write_off_is_addition(
      case when v_has_existing then v_existing.adjustment_quantity else 0 end,
      case when v_has_existing then v_existing.adjustment_reason else null end,
      v_adjustment,
      v_adjustment_reason
    ) then
      raise exception 'Only a club owner can reduce, remove or change an inventory adjustment; admins can only add write-offs.'
        using errcode = '42501';
    end if;

    if v_has_existing
      and v_adjustment is not distinct from v_existing.adjustment_quantity
      and v_adjustment_reason is not distinct from v_existing.adjustment_reason then
      v_adjustment_recorded_by := v_existing.adjustment_recorded_by;
      v_adjustment_recorded_at := v_existing.adjustment_recorded_at;
    elsif v_adjustment = 0 then
      v_adjustment_recorded_by := null;
      v_adjustment_recorded_at := null;
    else
      v_adjustment_recorded_by := v_actor;
      v_adjustment_recorded_at := now();
    end if;

    insert into public.daily_stock_counts (
      club_id,
      date,
      product_id,
      previous_stock,
      added_today,
      adjustment_quantity,
      adjustment_reason,
      adjustment_recorded_by,
      adjustment_recorded_at,
      giveaway_quantity,
      giveaway_cost,
      writeoff_cost,
      promotion_id,
      closing_stock,
      sold_quantity,
      sale_price,
      cost_price,
      bar_income,
      bar_cost,
      bar_profit,
      created_by,
      updated_at
    ) values (
      p_club_id,
      p_date,
      v_product_id,
      v_previous,
      v_added,
      v_adjustment,
      v_adjustment_reason,
      v_adjustment_recorded_by,
      v_adjustment_recorded_at,
      v_giveaway,
      v_giveaway * v_cost_price,
      v_writeoff_cost,
      v_promotion_id,
      v_closing,
      v_sold,
      v_sale_price,
      v_cost_price,
      v_sold * v_sale_price,
      (v_sold + v_giveaway) * v_cost_price + v_writeoff_cost,
      (v_sold * v_sale_price) - ((v_sold + v_giveaway) * v_cost_price + v_writeoff_cost),
      v_actor,
      now()
    )
    on conflict on constraint daily_stock_counts_club_date_product_key do update
    set
      previous_stock = excluded.previous_stock,
      added_today = excluded.added_today,
      adjustment_quantity = excluded.adjustment_quantity,
      adjustment_reason = excluded.adjustment_reason,
      adjustment_recorded_by = excluded.adjustment_recorded_by,
      adjustment_recorded_at = excluded.adjustment_recorded_at,
      giveaway_quantity = excluded.giveaway_quantity,
      giveaway_cost = excluded.giveaway_cost,
      writeoff_cost = excluded.writeoff_cost,
      promotion_id = excluded.promotion_id,
      closing_stock = excluded.closing_stock,
      sold_quantity = excluded.sold_quantity,
      sale_price = excluded.sale_price,
      cost_price = excluded.cost_price,
      bar_income = excluded.bar_income,
      bar_cost = excluded.bar_cost,
      bar_profit = excluded.bar_profit,
      updated_at = excluded.updated_at;
  end loop;

  -- 263: the ingredients: those of the payload and those of every made-to-order
  -- product just saved. Only the adjustment and its reason come from the
  -- payload; what the day's sales and giveaways used is worked out from the
  -- saved counts and their saved amounts, and closing stock follows from it.
  for v_product_id in
    select distinct ids.id from unnest(v_ingredient_ids) as ids(id) order by ids.id
  loop
    v_item := v_ingredient_items -> v_product_id::text;

    select products.*
    into v_product
    from public.products products
    where products.id = v_product_id
      and products.club_id = p_club_id
    for update;

    select counts.*
    into v_existing
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = v_product_id
      and counts.date = p_date
    for update;
    v_has_existing := found;

    select coalesce(sum(usage.quantity_per_unit * (counts.sold_quantity + counts.giveaway_quantity)), 0)
    into v_recipe_used
    from public.daily_recipe_usage usage
    join public.daily_stock_counts counts
      on counts.club_id = usage.club_id
     and counts.date = usage.date
     and counts.product_id = usage.product_id
    where usage.club_id = p_club_id
      and usage.date = p_date
      and usage.ingredient_id = v_product_id;

    -- An archived ingredient takes no new stock operation (055). A save that
    -- leaves what it used as it was does not need one.
    if v_product.is_deleted then
      if v_recipe_used = (case when v_has_existing then v_existing.recipe_used_quantity else 0 end) then
        continue;
      end if;
      raise exception 'Archived products cannot receive new stock operations.'
        using errcode = '23514',
          detail = jsonb_build_object('date', p_date, 'ingredient_id', v_product_id)::text,
          hint = 'ingredient_archived';
    end if;

    if not v_product_id = any(v_product_ids) then
      v_product_ids := array_append(v_product_ids, v_product_id);
    end if;

    -- Opening stock and purchases by the same rules as any tracked product above.
    select counts.closing_stock, counts.date
    into v_previous, v_previous_date
    from public.daily_stock_counts counts
    where counts.club_id = p_club_id
      and counts.product_id = v_product_id
      and counts.date < p_date
    order by counts.date desc
    limit 1;

    select sum(purchases.quantity)
    into v_purchase_added
    from public.stock_purchases purchases
    where purchases.club_id = p_club_id
      and purchases.product_id = v_product_id
      and purchases.date = p_date;

    select coalesce(sum(purchases.quantity), 0)
    into v_carried_purchases
    from public.stock_purchases purchases
    where purchases.club_id = p_club_id
      and purchases.product_id = v_product_id
      and (v_previous_date is null or purchases.date > v_previous_date)
      and purchases.date < p_date;

    if v_has_existing and p_date < v_business_date then
      v_previous := v_existing.previous_stock;
      v_added := v_existing.added_today;
    else
      v_previous := case
        when v_previous is not null then v_previous + v_carried_purchases
        when v_has_existing then v_existing.previous_stock
        when p_date = v_business_date then greatest(v_product.current_stock - coalesce(v_purchase_added, 0), 0)
        else public.ingredient_opening_before_counts(p_club_id, v_product_id, p_date)
      end;
      v_added := coalesce(
        v_purchase_added,
        case when v_has_existing then v_existing.added_today else 0 end
      );
    end if;

    if v_item ? 'adjustment_quantity' then
      v_adjustment := coalesce(nullif(v_item ->> 'adjustment_quantity', '')::numeric, 0);
      v_adjustment_reason := nullif(btrim(v_item ->> 'adjustment_reason'), '');
    else
      v_adjustment := case when v_has_existing then v_existing.adjustment_quantity else 0 end;
      v_adjustment_reason := case when v_has_existing then v_existing.adjustment_reason else null end;
    end if;
    if v_adjustment = 0 then
      v_adjustment_reason := null;
    end if;
    v_sale_price := case when v_has_existing then v_existing.sale_price else coalesce(v_product.sale_price, 0) end;
    -- One first counted today before its first purchase has no cost yet: it takes the one it has now.
    v_cost_price := case
      when v_has_existing and (v_existing.cost_price > 0 or p_date < v_business_date) then v_existing.cost_price
      else v_product.cost_price
    end;

    if v_previous < 0
      or v_added < 0
      or v_previous <> trunc(v_previous)
      or v_added <> trunc(v_added)
      or v_adjustment <> trunc(v_adjustment) then
      raise exception 'Stock quantities must be non-negative whole numbers; only adjustments may be signed.'
        using errcode = '23514';
    end if;

    if v_adjustment <> 0 and v_adjustment_reason is null then
      raise exception 'A non-zero inventory adjustment requires a reason.'
        using errcode = '23514';
    end if;

    if v_previous + v_added + v_adjustment < 0 then
      raise exception 'Inventory adjustment makes available stock negative.'
        using errcode = '23514';
    end if;

    v_closing := v_previous + v_added + v_adjustment - v_recipe_used;
    if v_closing < 0 then
      raise exception 'The sales of % need more of ingredient % than is left: % of %.',
        p_date, v_product_id, v_recipe_used, v_previous + v_added + v_adjustment
        using errcode = '23514',
          detail = jsonb_build_object(
            'date', p_date,
            'ingredient_id', v_product_id,
            'needed', v_recipe_used,
            'available', v_previous + v_added + v_adjustment
          )::text,
          hint = 'ingredient_below_zero';
    end if;

    v_writeoff_cost := public.stock_write_off_quantity(v_adjustment, v_adjustment_reason) * v_cost_price;

    -- The rule of every other product: admins only add write-offs.
    if v_role = 'admin' and (
      v_adjustment is distinct from case when v_has_existing then v_existing.adjustment_quantity else 0 end
      or v_adjustment_reason is distinct from case when v_has_existing then v_existing.adjustment_reason else null end
    ) and not public.stock_write_off_is_addition(
      case when v_has_existing then v_existing.adjustment_quantity else 0 end,
      case when v_has_existing then v_existing.adjustment_reason else null end,
      v_adjustment,
      v_adjustment_reason
    ) then
      raise exception 'Only a club owner can reduce, remove or change an inventory adjustment; admins can only add write-offs.'
        using errcode = '42501';
    end if;

    if v_has_existing
      and v_adjustment is not distinct from v_existing.adjustment_quantity
      and v_adjustment_reason is not distinct from v_existing.adjustment_reason then
      v_adjustment_recorded_by := v_existing.adjustment_recorded_by;
      v_adjustment_recorded_at := v_existing.adjustment_recorded_at;
    elsif v_adjustment = 0 then
      v_adjustment_recorded_by := null;
      v_adjustment_recorded_at := null;
    else
      v_adjustment_recorded_by := v_actor;
      v_adjustment_recorded_at := now();
    end if;

    insert into public.daily_stock_counts (
      club_id,
      date,
      product_id,
      previous_stock,
      added_today,
      adjustment_quantity,
      adjustment_reason,
      adjustment_recorded_by,
      adjustment_recorded_at,
      recipe_used_quantity,
      writeoff_cost,
      closing_stock,
      sold_quantity,
      sale_price,
      cost_price,
      bar_income,
      bar_cost,
      bar_profit,
      created_by,
      updated_at
    ) values (
      p_club_id,
      p_date,
      v_product_id,
      v_previous,
      v_added,
      v_adjustment,
      v_adjustment_reason,
      v_adjustment_recorded_by,
      v_adjustment_recorded_at,
      v_recipe_used,
      v_writeoff_cost,
      v_closing,
      0,
      v_sale_price,
      v_cost_price,
      0,
      v_writeoff_cost,
      -v_writeoff_cost,
      v_actor,
      now()
    )
    on conflict on constraint daily_stock_counts_club_date_product_key do update
    set
      previous_stock = excluded.previous_stock,
      added_today = excluded.added_today,
      adjustment_quantity = excluded.adjustment_quantity,
      adjustment_reason = excluded.adjustment_reason,
      adjustment_recorded_by = excluded.adjustment_recorded_by,
      adjustment_recorded_at = excluded.adjustment_recorded_at,
      recipe_used_quantity = excluded.recipe_used_quantity,
      writeoff_cost = excluded.writeoff_cost,
      closing_stock = excluded.closing_stock,
      sold_quantity = excluded.sold_quantity,
      cost_price = excluded.cost_price,
      bar_income = excluded.bar_income,
      bar_cost = excluded.bar_cost,
      bar_profit = excluded.bar_profit,
      updated_at = excluded.updated_at;
  end loop;

  -- 223: a sold-entry club keeps every later day's sales as entered. Later
  -- rows get the opening and closing the new chain gives them; the save is
  -- refused when one would go below zero. 263: ingredients follow this rule in
  -- every club, since what they used is worked out and never counted.
  if v_sold_entry or cardinality(v_ingredient_ids) > 0 then
    with chain as (
      select
        counts.id,
        counts.product_id,
        counts.date,
        counts.added_today + counts.adjustment_quantity - counts.giveaway_quantity - counts.sold_quantity - counts.recipe_used_quantity as day_movement,
        first_value(counts.closing_stock) over (
          partition by counts.product_id
          order by counts.date, counts.id
        ) as base_closing,
        lag(counts.date) over (
          partition by counts.product_id
          order by counts.date, counts.id
        ) as previous_date
      from public.daily_stock_counts counts
      join public.products products
        on products.id = counts.product_id
       and products.club_id = counts.club_id
      where counts.club_id = p_club_id
        and counts.product_id = any(v_product_ids)
        and counts.date >= p_date
        and products.tracks_inventory
        and (v_sold_entry or products.is_ingredient)
    ), steps as (
      select chain.*,
        case when chain.date > p_date then
          coalesce((
            select sum(purchases.quantity)
            from public.stock_purchases purchases
            where purchases.club_id = p_club_id
              and purchases.product_id = chain.product_id
              and purchases.date > chain.previous_date
              and purchases.date < chain.date
          ), 0) + chain.day_movement
        else 0 end as step
      from chain
    ), recalculated as (
      select steps.date, steps.product_id,
        steps.base_closing + sum(steps.step) over (
          partition by steps.product_id
          order by steps.date, steps.id
        ) as canonical_closing
      from steps
    )
    select recalculated.date, recalculated.product_id
    into v_future_date, v_future_product_id
    from recalculated
    where recalculated.date > p_date
      and recalculated.canonical_closing < 0
    order by recalculated.date, recalculated.product_id
    limit 1;

    if found then
      raise exception 'This change takes stock below zero on % for product %, a later day whose sales are already saved. Correct that day first.',
        v_future_date, v_future_product_id
        using errcode = '23514',
          detail = jsonb_build_object('date', v_future_date, 'product_id', v_future_product_id)::text,
          hint = 'later_stock_below_zero';
    end if;

    with chain as (
      select
        counts.id,
        counts.product_id,
        counts.date,
        counts.added_today + counts.adjustment_quantity - counts.giveaway_quantity - counts.sold_quantity - counts.recipe_used_quantity as day_movement,
        first_value(counts.closing_stock) over (
          partition by counts.product_id
          order by counts.date, counts.id
        ) as base_closing,
        lag(counts.date) over (
          partition by counts.product_id
          order by counts.date, counts.id
        ) as previous_date
      from public.daily_stock_counts counts
      join public.products products
        on products.id = counts.product_id
       and products.club_id = counts.club_id
      where counts.club_id = p_club_id
        and counts.product_id = any(v_product_ids)
        and counts.date >= p_date
        and products.tracks_inventory
        and (v_sold_entry or products.is_ingredient)
    ), steps as (
      select chain.*,
        case when chain.date > p_date then
          coalesce((
            select sum(purchases.quantity)
            from public.stock_purchases purchases
            where purchases.club_id = p_club_id
              and purchases.product_id = chain.product_id
              and purchases.date > chain.previous_date
              and purchases.date < chain.date
          ), 0) + chain.day_movement
        else 0 end as step
      from chain
    ), recalculated as (
      select steps.id, steps.date, steps.day_movement,
        steps.base_closing + sum(steps.step) over (
          partition by steps.product_id
          order by steps.date, steps.id
        ) as canonical_closing
      from steps
    )
    update public.daily_stock_counts counts
    set
      previous_stock = recalculated.canonical_closing - recalculated.day_movement,
      closing_stock = recalculated.canonical_closing,
      updated_at = now()
    from recalculated
    where counts.id = recalculated.id
      and recalculated.date > p_date
      and (
        counts.previous_stock is distinct from recalculated.canonical_closing - recalculated.day_movement
        or counts.closing_stock is distinct from recalculated.canonical_closing
      );

    get diagnostics v_ingredient_updates = row_count;
    if v_sold_entry then
      return jsonb_array_length(p_counts) + v_ingredient_updates;
    end if;
  end if;

  with closing_timeline as (
    select
      counts.product_id,
      counts.date,
      counts.closing_stock,
      counts.added_today,
      counts.adjustment_quantity,
      counts.giveaway_quantity,
      products.tracks_inventory,
      lag(counts.closing_stock) over (
        partition by counts.product_id
        order by counts.date, counts.id
      ) as previous_closing,
      lag(counts.date) over (
        partition by counts.product_id
        order by counts.date, counts.id
      ) as previous_date
    from public.daily_stock_counts counts
    join public.products products
      on products.id = counts.product_id
     and products.club_id = counts.club_id
    where counts.club_id = p_club_id
      and counts.product_id = any(v_product_ids)
      and counts.date >= p_date
      and not products.is_ingredient
  ), timeline as (
    select closing_timeline.*,
      previous_closing + coalesce((
        select sum(purchases.quantity)
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id
          and purchases.product_id = closing_timeline.product_id
          and purchases.date > closing_timeline.previous_date
          and purchases.date < closing_timeline.date
      ), 0) as canonical_previous
    from closing_timeline
  )
  select timeline.date, timeline.product_id
  into v_future_date, v_future_product_id
  from timeline
  where timeline.date > p_date
    and timeline.tracks_inventory
    and timeline.closing_stock + timeline.giveaway_quantity > timeline.canonical_previous
      + timeline.added_today
      + timeline.adjustment_quantity
  order by timeline.date, timeline.product_id
  limit 1;

  if found then
    raise exception 'Historical change makes the saved stock count on % invalid for product %. Add an explicit adjustment to that later count first.',
      v_future_date, v_future_product_id
      using errcode = '23514';
  end if;

  with closing_timeline as (
    select
      counts.id,
      counts.product_id,
      counts.date,
      counts.closing_stock,
      counts.added_today,
      counts.adjustment_quantity,
      counts.giveaway_quantity,
      counts.writeoff_cost,
      counts.sale_price,
      counts.cost_price,
      products.tracks_inventory,
      lag(counts.closing_stock) over (
        partition by counts.product_id
        order by counts.date, counts.id
      ) as previous_closing,
      lag(counts.date) over (
        partition by counts.product_id
        order by counts.date, counts.id
      ) as previous_date
    from public.daily_stock_counts counts
    join public.products products
      on products.id = counts.product_id
     and products.club_id = counts.club_id
    where counts.club_id = p_club_id
      and counts.product_id = any(v_product_ids)
      and counts.date >= p_date
      and not products.is_ingredient
  ), timeline as (
    select closing_timeline.*,
      previous_closing + coalesce((
        select sum(purchases.quantity)
        from public.stock_purchases purchases
        where purchases.club_id = p_club_id
          and purchases.product_id = closing_timeline.product_id
          and purchases.date > closing_timeline.previous_date
          and purchases.date < closing_timeline.date
      ), 0) as canonical_previous
    from closing_timeline
  ), recalculated as (
    select
      timeline.id,
      timeline.canonical_previous,
      timeline.canonical_previous
        + timeline.added_today
        + timeline.adjustment_quantity
        - timeline.giveaway_quantity
        - timeline.closing_stock as canonical_sold,
      timeline.giveaway_quantity,
      timeline.writeoff_cost,
      timeline.sale_price,
      timeline.cost_price
    from timeline
    where timeline.date > p_date
      and timeline.tracks_inventory
  )
  update public.daily_stock_counts counts
  set
    previous_stock = recalculated.canonical_previous,
    sold_quantity = recalculated.canonical_sold,
    bar_income = recalculated.canonical_sold * recalculated.sale_price,
    bar_cost = ((recalculated.canonical_sold + recalculated.giveaway_quantity) * recalculated.cost_price + recalculated.writeoff_cost),
    bar_profit = (recalculated.canonical_sold * recalculated.sale_price)
      - (((recalculated.canonical_sold + recalculated.giveaway_quantity) * recalculated.cost_price + recalculated.writeoff_cost)),
    updated_at = now()
  from recalculated
  where counts.id = recalculated.id
    and (
      counts.previous_stock is distinct from recalculated.canonical_previous
      or counts.sold_quantity is distinct from recalculated.canonical_sold
      or counts.bar_income is distinct from recalculated.canonical_sold * recalculated.sale_price
      or counts.bar_cost is distinct from
        ((recalculated.canonical_sold + recalculated.giveaway_quantity) * recalculated.cost_price + recalculated.writeoff_cost)
      or counts.bar_profit is distinct from
        (recalculated.canonical_sold * recalculated.sale_price)
        - (((recalculated.canonical_sold + recalculated.giveaway_quantity) * recalculated.cost_price + recalculated.writeoff_cost))
    );

  get diagnostics v_updated_count = row_count;
  return jsonb_array_length(p_counts) + v_updated_count + v_ingredient_updates;
end;
$$;

revoke all on function public.save_closing_stock_counts(uuid, date, jsonb)
  from public, anon;
grant execute on function public.save_closing_stock_counts(uuid, date, jsonb)
  to authenticated;

-- 6. Writing off an ingredient (188's, plus 263) --------------------------------------

create or replace function public.record_stock_write_off(
  p_club_id uuid,
  p_date date,
  p_product_id uuid,
  p_kind text,
  p_quantity numeric,
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_business_date date;
  v_product public.products%rowtype;
  v_existing public.daily_stock_counts%rowtype;
  v_has_existing boolean;
  v_previous numeric;
  v_previous_date date;
  v_carried_purchases numeric;
  v_purchase_added numeric;
  v_added numeric;
  v_sold numeric;
  v_giveaway numeric;
  v_promotion_id uuid;
  v_note text;
  v_adjustment numeric;
  v_reason text;
  v_unadjusted numeric;
  v_closing numeric;
begin
  if v_actor is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;

  v_role := public.current_user_club_role(p_club_id);
  if v_role not in ('admin', 'owner')
    or not public.current_user_can_access_club_feature(p_club_id, 'closing_stock') then
    raise exception 'Not authorized to save stock counts for this club.'
      using errcode = '42501';
  end if;

  -- The lock every stock save takes, so the saved row cannot change between
  -- this read and the save below.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));

  v_business_date := public.club_business_date(p_club_id);
  if p_date is null or p_date > v_business_date then
    raise exception 'Stock count date cannot be in the future.'
      using errcode = '22008';
  end if;

  if v_role = 'admin' and p_date <> v_business_date then
    raise exception 'Admins can only save the current business day.'
      using errcode = '42501';
  end if;

  if p_product_id is null
    or p_kind is null
    or p_kind not in ('shortage', 'expired', 'correction')
    or p_quantity is null
    or p_quantity < 0
    or p_quantity <> trunc(p_quantity) then
    raise exception 'A write-off needs a product, a reason and a non-negative whole quantity.'
      using errcode = '22023';
  end if;

  select products.*
  into v_product
  from public.products products
  where products.id = p_product_id
    and products.club_id = p_club_id
    and products.is_active
    and not products.is_deleted
  for update;

  if not found then
    raise exception 'Active product does not exist in this club.'
      using errcode = '23503';
  end if;

  if not v_product.tracks_inventory then
    raise exception 'Made-to-order products cannot carry inventory quantities or adjustments.'
      using errcode = '23514';
  end if;

  select counts.*
  into v_existing
  from public.daily_stock_counts counts
  where counts.club_id = p_club_id
    and counts.product_id = p_product_id
    and counts.date = p_date
  for update;
  v_has_existing := found;

  -- Opening stock and purchases exactly as save_closing_stock_counts (164)
  -- works them out for this row, so the row it re-checks keeps its sales.
  select counts.closing_stock, counts.date
  into v_previous, v_previous_date
  from public.daily_stock_counts counts
  where counts.club_id = p_club_id
    and counts.product_id = p_product_id
    and counts.date < p_date
  order by counts.date desc
  limit 1;

  select sum(purchases.quantity)
  into v_purchase_added
  from public.stock_purchases purchases
  where purchases.club_id = p_club_id
    and purchases.product_id = p_product_id
    and purchases.date = p_date;

  select coalesce(sum(purchases.quantity), 0)
  into v_carried_purchases
  from public.stock_purchases purchases
  where purchases.club_id = p_club_id
    and purchases.product_id = p_product_id
    and (v_previous_date is null or purchases.date > v_previous_date)
    and purchases.date < p_date;

  if v_previous is not null then
    v_previous := v_previous + v_carried_purchases;
  end if;

  if v_previous is null then
    v_previous := case
      when v_has_existing then v_existing.previous_stock
      when p_date = v_business_date then greatest(v_product.current_stock - coalesce(v_purchase_added, 0), 0)
      -- 263: as save_closing_stock_counts opens an ingredient's day before its first count.
      when v_product.is_ingredient then public.ingredient_opening_before_counts(p_club_id, p_product_id, p_date)
      else v_carried_purchases
    end;
  end if;

  if v_has_existing and p_date < v_business_date then
    v_previous := v_existing.previous_stock;
    v_added := v_existing.added_today;
  elsif v_purchase_added is not null and v_purchase_added <> trunc(v_purchase_added) then
    if v_has_existing then
      v_added := v_existing.added_today;
    else
      raise exception 'Legacy fractional purchases require an existing reconciled stock count.'
        using errcode = '23514';
    end if;
  else
    v_added := coalesce(
      v_purchase_added,
      case when v_has_existing then v_existing.added_today else 0 end
    );
  end if;

  if v_has_existing then
    if coalesce(v_existing.adjustment_quantity, 0) > 0
      and btrim(coalesce(v_existing.adjustment_reason, '')) !~ '^correction(:|$)' then
      raise exception 'This product already carries an inventory adjustment; change it on Closing Stock.'
        using errcode = '23514', hint = 'write_off_has_adjustment';
    end if;
    -- What was saved stays: sales, giveaways and the promotion they used.
    v_sold := coalesce(v_existing.sold_quantity, 0);
    v_giveaway := coalesce(v_existing.giveaway_quantity, 0);
    v_promotion_id := v_existing.promotion_id;
  else
    v_sold := 0;
    v_giveaway := 0;
    v_promotion_id := null;
  end if;

  v_note := nullif(btrim(coalesce(p_note, '')), '');
  if p_quantity = 0 then
    v_adjustment := 0;
    v_reason := null;
  else
    v_adjustment := case when p_kind = 'correction' then p_quantity else -p_quantity end;
    v_reason := case when v_note is null then p_kind else p_kind || ': ' || v_note end;
  end if;

  -- Closing stock the row would have without any adjustment. 263: less what the
  -- day's saved sales took of an ingredient.
  v_unadjusted := v_previous + v_added - v_giveaway - v_sold
    - case when v_has_existing then v_existing.recipe_used_quantity else 0 end;
  v_closing := v_unadjusted + v_adjustment;
  if v_closing < 0 then
    raise exception 'Write-off exceeds the stock left for this product.'
      using errcode = '23514',
        detail = greatest(v_unadjusted, 0)::text,
        hint = 'write_off_exceeds_stock';
  end if;

  return public.save_closing_stock_counts(
    p_club_id,
    p_date,
    jsonb_build_array(jsonb_build_object(
      'product_id', p_product_id,
      'closing_stock', v_closing,
      'sold_quantity', v_sold,
      'adjustment_quantity', v_adjustment,
      'adjustment_reason', v_reason,
      'giveaway_quantity', v_giveaway,
      'promotion_id', v_promotion_id
    ))
  );
end;
$$;

revoke all on function public.record_stock_write_off(uuid, date, uuid, text, numeric, text)
  from public, anon;
grant execute on function public.record_stock_write_off(uuid, date, uuid, text, numeric, text)
  to authenticated;

-- 7. Charging an ingredient's shortage to staff (215's, plus 263) ----------------------

create or replace function public.charge_stock_shortage(
  p_club_id uuid, p_request_id uuid, p_basis text, p_lines jsonb, p_shares jsonb, p_comment text
) returns table(charge_id uuid, employee_id uuid, salary_entry_id uuid, amount numeric, created boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_today date;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_line record;
  v_share record;
  v_stock public.daily_stock_counts;
  v_employee public.salary_employees;
  v_active boolean;
  v_dates date[] := '{}';
  v_products uuid[] := '{}';
  v_units numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_allocated numeric[] := '{}';
  v_value numeric := 0;
  v_total numeric;
  v_shares_sum numeric := 0;
  v_share_count integer;
  v_latest date;
  v_index integer;
  v_position integer := 0;
  v_part numeric;
  v_is_ingredient boolean;
  v_written integer;
  v_left numeric;
  v_entry_id uuid;
  v_charge_id uuid;
  v_entry_date date;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can charge a shortage to an employee.' using errcode = '42501';
  end if;
  if p_request_id is null or p_basis is null or p_basis not in ('sale', 'cost')
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_shares) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 1000
    or jsonb_array_length(p_shares) not between 1 and 50
    or length(v_comment) > 200 then
    raise exception 'Invalid shortage charge.';
  end if;

  -- The lock every stock save of the club takes first (save_closing_stock_counts 034/038,
  -- record_stock_write_off 188), before any count row: a sheet save locking its rows in
  -- another order then waits here instead of deadlocking. Employee rows are locked only
  -- after it, and no path that holds an employee lock goes on to the stock lock.
  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));
  -- One save at a time per request id, so a retry waits for the first and then answers with it.
  perform pg_advisory_xact_lock(hashtextextended('charge_stock_shortage:' || p_request_id::text, 0));
  if exists (select 1 from public.stock_shortage_charges c where c.club_id = p_club_id and c.batch_id = p_request_id) then
    if exists (
        select c.employee_id, c.amount, c.basis, c.comment from public.stock_shortage_charges c
        where c.club_id = p_club_id and c.batch_id = p_request_id
        except
        select s.employee_id, s.amount, p_basis, v_comment from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric))
      or exists (
        select s.employee_id, s.amount, p_basis, v_comment from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
        except
        select c.employee_id, c.amount, c.basis, c.comment from public.stock_shortage_charges c
        where c.club_id = p_club_id and c.batch_id = p_request_id)
      or exists (
        select l.stock_date, l.product_id, sum(l.units) from public.stock_shortage_charge_lines l
        join public.stock_shortage_charges c on c.club_id = l.club_id and c.id = l.charge_id
        where c.club_id = p_club_id and c.batch_id = p_request_id group by l.stock_date, l.product_id
        except
        select r.date, r.product_id, r.units from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric))
      or exists (
        select r.date, r.product_id, r.units from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
        except
        select l.stock_date, l.product_id, sum(l.units) from public.stock_shortage_charge_lines l
        join public.stock_shortage_charges c on c.club_id = l.club_id and c.id = l.charge_id
        where c.club_id = p_club_id and c.batch_id = p_request_id group by l.stock_date, l.product_id) then
      raise exception 'This request has already been used for a different entry.';
    end if;
    return query select c.id, c.employee_id, c.salary_entry_id, c.amount, false
      from public.stock_shortage_charges c
      where c.club_id = p_club_id and c.batch_id = p_request_id
      order by c.amount, c.employee_id;
    return;
  end if;

  v_today := public.club_business_date(p_club_id);

  -- Lines: each stock row once, locked in a fixed order, a shortage with units left.
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
    where r.date is null or r.product_id is null or r.units is null
      or r.units::text in ('NaN', 'Infinity', '-Infinity') or r.units <= 0 or r.units <> round(r.units, 3)
      or r.units >= 1000000000 or r.date > v_today
  ) or (
    select count(*) <> count(distinct (r.date, r.product_id))
    from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
  ) then
    raise exception 'Invalid shortage charge.';
  end if;
  for v_line in
    select r.date, r.product_id, r.units
    from jsonb_to_recordset(p_lines) as r(date date, product_id uuid, units numeric)
    order by r.date, r.product_id
  loop
    select * into v_stock from public.daily_stock_counts counts
      where counts.club_id = p_club_id and counts.date = v_line.date and counts.product_id = v_line.product_id
      for update;
    if not found or public.stock_shortage_units(v_stock.adjustment_quantity, v_stock.adjustment_reason) <= 0 then
      raise exception 'Only a bar shortage can be charged to an employee.' using hint = 'not_a_shortage';
    end if;
    v_left := public.stock_shortage_units(v_stock.adjustment_quantity, v_stock.adjustment_reason)
      - public.stock_shortage_charged_units(p_club_id, v_line.date, v_line.product_id);
    if v_line.units > v_left then
      raise exception 'More units than are left to charge: % of %.', v_line.units, greatest(v_left, 0)
        using hint = 'shortage_overcharged';
    end if;
    -- 263: an ingredient has no sale price; its shortage is charged at cost.
    select products.is_ingredient into v_is_ingredient from public.products products
      where products.id = v_line.product_id and products.club_id = p_club_id;
    v_dates := v_dates || v_line.date;
    v_products := v_products || v_line.product_id;
    v_units := v_units || v_line.units;
    v_prices := v_prices || greatest(coalesce(case when p_basis = 'sale' and v_is_ingredient is not true then v_stock.sale_price else v_stock.cost_price end, 0), 0);
    v_allocated := v_allocated || 0::numeric;
    v_value := v_value + v_line.units * v_prices[array_length(v_prices, 1)];
    v_latest := greatest(v_latest, v_line.date);
  end loop;
  v_total := round(v_value);

  -- Shares: whole UZS, each employee once, together at most the total.
  if exists (
    select 1 from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
    where s.employee_id is null or s.amount is null or s.amount::text in ('NaN', 'Infinity', '-Infinity')
      or s.amount <= 0 or s.amount <> round(s.amount) or s.amount >= 100000000000000
  ) or (
    select count(*) <> count(distinct s.employee_id) from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
  ) then
    raise exception 'Invalid shortage charge.';
  end if;
  select coalesce(sum(s.amount), 0), count(*) into v_shares_sum, v_share_count
    from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric);
  if v_total <= 0 or v_shares_sum > v_total then
    raise exception 'The shares are above the charge total: % of %.', v_shares_sum, v_total using hint = 'shortage_shares_too_large';
  end if;

  -- The employee row is the lock every payroll write of this employee takes; ids in order.
  for v_share in
    select s.employee_id from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric) order by s.employee_id
  loop
    select * into v_employee from public.salary_employees e
      where e.club_id = p_club_id and e.id = v_share.employee_id for update;
    if not found or v_employee.deleted_at is not null or v_employee.joined_on > v_today then
      raise exception 'Employee does not belong to this club.';
    end if;
    select r.active into v_active from public.salary_rates r
      where r.club_id = p_club_id and r.employee_id = v_share.employee_id and r.deleted_at is null and r.effective_date <= v_today
      order by r.effective_date desc limit 1;
    if v_active is distinct from true then
      raise exception 'Only an active employee can be charged.' using hint = 'employee_not_active';
    end if;
  end loop;

  -- Smallest share first: the largest takes what rounding leaves of each line.
  for v_share in
    select s.employee_id, s.amount from jsonb_to_recordset(p_shares) as s(employee_id uuid, amount numeric)
    order by s.amount, s.employee_id
  loop
    v_position := v_position + 1;
    select * into v_employee from public.salary_employees e where e.club_id = p_club_id and e.id = v_share.employee_id;
    v_entry_id := gen_random_uuid();
    v_charge_id := gen_random_uuid();
    -- The latest write-off day of the save, never before joining nor after today.
    v_entry_date := least(v_today, greatest(v_employee.joined_on, v_latest));

    -- Transaction-local: read only by guard_salary_shortage_charge for this entry id.
    perform set_config('app.salary_shortage_charge', v_entry_id::text, true);
    insert into public.salary_entries(id, club_id, employee_id, date, kind, amount, comment, created_by)
      values (v_entry_id, p_club_id, v_share.employee_id, v_entry_date, 'shortage_charge', v_share.amount, v_comment, auth.uid());
    perform set_config('app.salary_shortage_charge', '', true);

    insert into public.stock_shortage_charges(id, club_id, batch_id, employee_id, salary_entry_id, basis, amount, comment, created_by)
      values (v_charge_id, p_club_id, p_request_id, v_share.employee_id, v_entry_id, p_basis, v_share.amount, v_comment, auth.uid());

    v_written := 0;
    for v_index in 1 .. coalesce(array_length(v_units, 1), 0) loop
      v_part := case when v_position = v_share_count then v_units[v_index] - v_allocated[v_index]
        else round(v_units[v_index] * v_share.amount / v_shares_sum, 3) end;
      if v_part < 0 then
        raise exception 'A share is too small to cover any unit.' using hint = 'shortage_share_too_small';
      end if;
      v_allocated[v_index] := v_allocated[v_index] + v_part;
      if v_part > 0 then
        insert into public.stock_shortage_charge_lines(club_id, charge_id, stock_date, product_id, units, unit_price, amount)
          values (p_club_id, v_charge_id, v_dates[v_index], v_products[v_index], v_part, v_prices[v_index], round(v_part * v_prices[v_index], 2));
        v_written := v_written + 1;
      end if;
    end loop;
    -- A share so small it covers no thousandth of a unit (TS mirror: allocateShortageChargeUnits).
    if v_written = 0 then
      raise exception 'A share is too small to cover any unit.' using hint = 'shortage_share_too_small';
    end if;

    charge_id := v_charge_id;
    employee_id := v_share.employee_id;
    salary_entry_id := v_entry_id;
    amount := v_share.amount;
    created := true;
    return next;
  end loop;
end;
$$;

revoke all on function public.charge_stock_shortage(uuid, uuid, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.charge_stock_shortage(uuid, uuid, text, jsonb, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
