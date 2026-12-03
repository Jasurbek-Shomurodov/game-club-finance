-- Pay a stock purchase from collected bar money (docs/plans/bar-money-collection.md, slice 2).
--
-- Since 201 the bar's cash can be collected: it leaves the bar till and sits
-- in collected bar money. When a delivery is paid with that cash, the purchase
-- must come out of collected bar money, not the till:
--
--   bar till      = ... - stock purchases not paid from collected - ...   (201, otherwise unchanged)
--   bar collected = bar collections - bar expenses paid from collected
--                   - stock purchases paid from collected                  (new)
--                   - bar deposits from collected
--   bar till + bar collected = bar money left (calculateBarMoneyLeft), unchanged.
--
-- Bar sales, bar cost, profit, bar money left, owner profit and every Game
-- Club figure read none of this: only where the purchase's cash came from.
--
-- NEW COLUMN stock_purchases.paid_from_collected boolean not null default
-- false. Every existing purchase reads false, so the bar till is unchanged
-- for all of them. Fixed once saved (stock_purchases_collected_guard).
--
-- NEW TRIGGERS on stock_purchases:
--   stock_purchases_collected_guard (before insert or update): paid from
--     collected bar money means cash, dated 2026-07-02 or later (the date the
--     bar till starts counting purchases, so till + collected stays bar money
--     left), saved by someone who collects (feature 'collection') or an owner,
--     and never switched afterwards.
--   stock_purchases_never_negative (after insert or update): a purchase paid
--     from collected bar money may not leave collected bar money below zero on
--     its day or any later day of the month
--     (assert_collected_never_negative(club, 'bar', date)). Other purchases stay
--     unchecked by the bar till, as before. Deleting a purchase gives its money
--     back and needs no check.
--
-- NEW OVERLOAD record_stock_purchase(..., p_paid_from_collected boolean): 120's
-- request-id overload plus where the money came from. The new argument has no
-- default, so a call without it still resolves to the 9-argument overload, and
-- the 034 signature (no request id) is untouched.
--
-- REPLACES (each keeps its signature and grants):
--   record_stock_purchase(uuid, uuid, date, uuid, numeric, numeric, numeric, text, text)
--                                 (120) now the new overload with false; same
--                                 checks, same result, and a retry of a request
--                                 stored from collected is refused as a
--                                 different purchase
--   method_daily_balances    (201) the bar till leaves out purchases paid from
--                                 collected; collected bar money subtracts them
--   get_collected_money_moves (201) lists them as 'expense' moves on the 'bar'
--                                 line, the product name in the comment
--
-- No existing row is changed or removed. Re-runnable.

alter table public.stock_purchases
  add column if not exists paid_from_collected boolean not null default false;

-- A purchase paid from collected bar money: cash, from the date the bar till
-- counts purchases, by someone who collects (or an owner), and it stays paid
-- that way.
create or replace function public.stock_purchases_collected_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.paid_from_collected is distinct from old.paid_from_collected then
    raise exception 'Where a purchase was paid from cannot be changed.' using errcode = '23514';
  end if;
  if not new.paid_from_collected then
    return new;
  end if;
  if new.payment_method is distinct from 'cash' or new.date < date '2026-07-02' then
    raise exception 'Only a cash purchase can be paid from collected bar money.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null
    and not public.current_user_can_access_club_feature(new.club_id, 'collection')
    and public.current_user_club_role(new.club_id) is distinct from 'owner' then
    raise exception 'Collection access is required to pay from collected money.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.stock_purchases_collected_guard() from public, anon, authenticated;
drop trigger if exists stock_purchases_collected_guard on public.stock_purchases;
create trigger stock_purchases_collected_guard before insert or update on public.stock_purchases
  for each row execute function public.stock_purchases_collected_guard();

-- Collected bar money never goes below zero because of a purchase it paid.
create or replace function public.stock_purchases_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not new.paid_from_collected then
    return null;
  end if;
  -- A change that spends no more, later in the same month, is always fine.
  if tg_op = 'UPDATE'
    and new.date >= old.date
    and date_trunc('month', new.date) = date_trunc('month', old.date)
    and coalesce(new.quantity, 0) * coalesce(new.cost_price, 0) <= coalesce(old.quantity, 0) * coalesce(old.cost_price, 0) then
    return null;
  end if;
  perform public.assert_collected_never_negative(new.club_id, 'bar', new.date);
  return null;
end;
$$;
revoke all on function public.stock_purchases_never_negative() from public, anon, authenticated;
drop trigger if exists stock_purchases_never_negative on public.stock_purchases;
create trigger stock_purchases_never_negative after insert or update on public.stock_purchases
  for each row execute function public.stock_purchases_never_negative();

-- 120's request-id overload, plus where the money came from. Paying from
-- collected bar money needs the collection feature or the owner role, and cash.
create or replace function public.record_stock_purchase(
  p_request_id uuid,
  p_club_id uuid,
  p_date date,
  p_product_id uuid,
  p_quantity numeric,
  p_cost_price numeric,
  p_sale_price numeric,
  p_payment_method text,
  p_comment text,
  p_paid_from_collected boolean
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_business_date date;
  v_product_found boolean;
  v_existing public.stock_purchases%rowtype;
  v_from_collected boolean := coalesce(p_paid_from_collected, false);
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is null
    or public.current_user_club_role(p_club_id) not in ('admin', 'owner') then
    raise exception 'Not authorized to record purchases for this club.'
      using errcode = '42501';
  end if;

  if v_from_collected
    and not public.current_user_can_access_club_feature(p_club_id, 'collection')
    and public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Collection access is required to pay from collected money.'
      using errcode = '42501';
  end if;

  if p_request_id is null then
    raise exception 'A purchase request id is required.'
      using errcode = '22023';
  end if;

  if p_quantity is null or p_quantity <= 0 or p_quantity <> trunc(p_quantity) then
    raise exception 'Purchase quantity must be a positive whole number.'
      using errcode = '23514';
  end if;

  if p_cost_price is null or p_cost_price < 0 then
    raise exception 'Purchase cost price cannot be negative.'
      using errcode = '23514';
  end if;

  -- The purchase trigger copies this onto the catalog; zero would record free sales.
  if p_sale_price is not null and p_sale_price <= 0 then
    raise exception 'Purchase sale price must be positive.'
      using errcode = '23514';
  end if;

  if p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card') then
    raise exception 'Unsupported purchase payment method.'
      using errcode = '23514';
  end if;

  -- Collected bar money is the bar's cash.
  if v_from_collected and p_payment_method <> 'cash' then
    raise exception 'Only a cash purchase can be paid from collected bar money.'
      using errcode = '23514';
  end if;

  v_business_date := public.club_business_date(p_club_id);
  if p_date is null or p_date > v_business_date then
    raise exception 'Purchase date cannot be in the future.'
      using errcode = '22008';
  end if;

  perform 1
  from public.products
  where id = p_product_id
    and club_id = p_club_id
    and is_active
    and tracks_inventory
  for update;
  v_product_found := found;

  -- Under the product lock, so two copies of one request cannot both insert. It
  -- comes before the closing check: a closing saved since the first attempt
  -- must not turn a recorded purchase into a failure.
  select * into v_existing
  from public.stock_purchases
  where id = p_request_id;

  if found then
    if v_existing.club_id is distinct from p_club_id
      or v_existing.product_id is distinct from p_product_id
      or v_existing.date is distinct from p_date
      or v_existing.quantity is distinct from p_quantity
      or v_existing.cost_price is distinct from p_cost_price
      or v_existing.paid_from_collected is distinct from v_from_collected then
      raise exception 'This purchase request was already used for a different purchase.'
        using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if not v_product_found then
    raise exception 'Active inventory product does not exist for this club.'
      using errcode = '23503';
  end if;

  if exists (
    select 1
    from public.daily_stock_counts
    where club_id = p_club_id
      and product_id = p_product_id
      and (date > p_date or (date = p_date and p_date <> v_business_date))
  ) then
    raise exception 'Cannot add a purchase to a closed stock date.'
      using errcode = '55000';
  end if;

  -- stock_purchases_never_negative checks collected bar money on this insert.
  insert into public.stock_purchases (
    id,
    club_id,
    date,
    product_id,
    quantity,
    cost_price,
    sale_price,
    payment_method,
    comment,
    created_by,
    paid_from_collected
  ) values (
    p_request_id,
    p_club_id,
    p_date,
    p_product_id,
    p_quantity,
    p_cost_price,
    p_sale_price,
    p_payment_method,
    nullif(btrim(p_comment), ''),
    auth.uid(),
    v_from_collected
  );

  -- After the checks above, a row on this date can only be the open day's.
  update public.daily_stock_counts
  set added_today = added_today + p_quantity,
      closing_stock = closing_stock + p_quantity,
      updated_at = now()
  where club_id = p_club_id
    and product_id = p_product_id
    and date = p_date;

  return p_request_id;
end;
$$;

revoke all on function public.record_stock_purchase(uuid, uuid, date, uuid, numeric, numeric, numeric, text, text, boolean)
  from public, anon;
grant execute on function public.record_stock_purchase(uuid, uuid, date, uuid, numeric, numeric, numeric, text, text, boolean)
  to authenticated;

-- 120's signature, kept for clients without the new argument: a purchase paid
-- the usual way (from the bar till), through the overload above.
create or replace function public.record_stock_purchase(
  p_request_id uuid,
  p_club_id uuid,
  p_date date,
  p_product_id uuid,
  p_quantity numeric,
  p_cost_price numeric,
  p_sale_price numeric default null,
  p_payment_method text default 'cash',
  p_comment text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return public.record_stock_purchase(
    p_request_id, p_club_id, p_date, p_product_id, p_quantity, p_cost_price,
    p_sale_price, p_payment_method, p_comment, false);
end;
$$;

revoke all on function public.record_stock_purchase(uuid, uuid, date, uuid, numeric, numeric, numeric, text, text)
  from public, anon;
grant execute on function public.record_stock_purchase(uuid, uuid, date, uuid, numeric, numeric, numeric, text, text)
  to authenticated;

-- 201, with stock purchases paid from collected bar money taken out of
-- collected bar money instead of the bar till. Everything else is unchanged.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity' else date_trunc('month', p_from)::date end as lo,
      case when p_method = 'usd' then date 'infinity' else (date_trunc('month', p_from) + interval '1 month')::date end as hi,
      date_trunc('month', p_from)::date as month_start
  ), till(day, amount) as (
    select e.date, case p_method
        when 'cash' then coalesce(e.cash_income, 0)
        when 'terminal' then coalesce(e.terminal_income, 0)
        when 'card' then coalesce(e.card_income, 0)
        else coalesce(e.playstation_income, 0) end
    from public.daily_cash_entries e, bounds b
    where p_method in ('cash', 'terminal', 'card', 'playstation')
      and e.club_id = p_club_id and e.date >= b.lo and e.date < b.hi
    union all
    select x.date, -case when p_method = 'usd' then coalesce(x.usd_amount, 0) else x.amount end
    from public.expenses x, bounds b
    where p_method <> 'bar'
      and x.club_id = p_club_id and x.date >= b.lo and x.date < b.hi
      and not x.paid_from_collected
      and case when p_method = 'usd' then x.payment_method = 'usd'
        else coalesce(x.payment_source, 'game_club') = 'game_club'
          and x.payment_method is distinct from 'usd'
          and not x.paid_from_reserve
          and case when x.payment_method in ('cash', 'terminal', 'playstation') then x.payment_method else 'card' end = p_method
        end
    union all
    select d.date, d.amount
    from public.debt_payments d, bounds b
    where p_method in ('cash', 'terminal', 'card')
      and d.club_id = p_club_id and d.date >= b.lo and d.date < b.hi
      and case when d.payment_method in ('cash', 'terminal') then d.payment_method else 'card' end = p_method
    union all
    select m.date, case when m.to_method = p_method then m.to_amount else 0 end
      - case when m.from_method = p_method then m.from_amount else 0 end
    from public.money_exchanges m, bounds b
    where p_method <> 'bar'
      and m.club_id = p_club_id and m.date >= b.lo and m.date < b.hi
      and (m.from_method = p_method or m.to_method = p_method)
    union all
    select r.entry_date, case r.kind when 'deposit' then -r.amount else r.amount end
    from public.owner_reserve_entries r, bounds b
    where p_method in ('cash', 'terminal', 'card', 'playstation')
      and r.club_id = p_club_id and r.source = 'game_club' and r.payment_method = p_method
      and r.period_month = b.month_start and not r.from_collected
    -- The bar's till: its sales, less what stock, bar expenses and the reserve took.
    union all
    select s.date, coalesce(s.bar_income, 0)
    from public.daily_stock_counts s, bounds b
    where p_method = 'bar'
      and s.club_id = p_club_id and s.date >= b.lo and s.date < b.hi
    union all
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.date >= greatest(b.lo, date '2026-07-02') and p.date < b.hi
      and not p.paid_from_collected
    union all
    select x.date, -x.amount
    from public.expenses x, bounds b
    where p_method = 'bar'
      and x.club_id = p_club_id and x.date >= b.lo and x.date < b.hi
      and x.payment_source = 'bar'
      and not x.paid_from_reserve and x.payment_method is distinct from 'usd'
      and not x.paid_from_collected
    union all
    select r.entry_date, case r.kind when 'deposit' then -r.amount else r.amount end
    from public.owner_reserve_entries r, bounds b
    where p_method = 'bar'
      and r.club_id = p_club_id and r.source = 'bar'
      and r.period_month = b.month_start and not r.from_collected
    union all
    select c.date, -c.amount
    from public.money_collections c, bounds b
    where c.club_id = p_club_id and c.payment_method = p_method and c.date >= b.lo and c.date < b.hi
  ), collected(day, amount) as (
    select c.date, c.amount
    from public.money_collections c, bounds b
    where c.club_id = p_club_id and c.payment_method = p_method and c.date >= b.lo and c.date < b.hi
    union all
    select x.date, -x.amount
    from public.expenses x, bounds b
    where x.club_id = p_club_id and x.paid_from_collected
      and case when coalesce(x.payment_source, 'game_club') = 'bar' then 'bar'
        when coalesce(x.payment_source, 'game_club') = 'game_club' then x.payment_method end = p_method
      and x.date >= b.lo and x.date < b.hi
    union all
    -- Stock paid with collected bar money (203).
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.paid_from_collected
      and p.date >= b.lo and p.date < b.hi
    union all
    select r.entry_date, -r.amount
    from public.owner_reserve_entries r, bounds b
    where r.club_id = p_club_id and r.from_collected
      and case when r.source = 'bar' then 'bar' when r.source = 'game_club' then r.payment_method end = p_method
      and r.period_month = b.month_start
  ), flows as (
    select * from till where p_holder = 'till'
    union all
    select * from collected where p_holder = 'collected' and p_method <> 'usd'
  )
  select day, sum(sum(amount)) over (order by day) as balance
  from flows group by day
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;

-- 201, with stock purchases paid from collected bar money: an 'expense' move
-- on the bar line, named by its product (and the purchase's own comment).
create or replace function public.get_collected_money_moves(p_club_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(moves) order by moves.date, moves.created_at, moves.id)
    from (
      select 'collect' as kind, c.request_id as id, c.date, c.payment_method as method, c.amount,
        c.comment, c.collected_by as created_by, c.created_at
      from public.money_collections c
      where c.club_id = p_club_id and c.date between p_from and p_to
      union all
      select 'expense', x.id, x.date,
        case when coalesce(x.payment_source, 'game_club') = 'bar' then 'bar' else x.payment_method end,
        -x.amount, x.comment, x.created_by, x.created_at
      from public.expenses x
      where x.club_id = p_club_id and x.paid_from_collected and x.date between p_from and p_to
      union all
      select 'expense', p.id, p.date, 'bar',
        -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)),
        concat_ws(' · ', pr.name, nullif(btrim(p.comment), '')), p.created_by, p.created_at
      from public.stock_purchases p
      left join public.products pr on pr.id = p.product_id and pr.club_id = p.club_id
      where p.club_id = p_club_id and p.paid_from_collected and p.date between p_from and p_to
      union all
      select 'reserve', r.id, r.entry_date,
        case when r.source = 'bar' then 'bar' else r.payment_method end,
        -r.amount, r.comment, r.created_by, r.created_at
      from public.owner_reserve_entries r
      where r.club_id = p_club_id and r.from_collected and r.entry_date between p_from and p_to
    ) moves
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_collected_money_moves(uuid, date, date) from public, anon;
grant execute on function public.get_collected_money_moves(uuid, date, date) to authenticated, service_role;
