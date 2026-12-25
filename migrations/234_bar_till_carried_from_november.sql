-- November's carried bar money is in the December bar till
-- (docs/plans/bar-till-carried-from-november.md).
--
-- 230 started every club's bar till at zero on 2026-12-01. Money an owner had
-- moved from November into December (owner_profit_carryovers, 071) then counted
-- in December's owner profit but not in the till. Owner, 25 Dec 2026, on adding
-- it to the till: "yes do it for all branches not only one."
--
-- RULE. The bar till opens on 2026-12-01 with the sum of the club's
-- owner_profit_carryovers rows with source 'bar' and to_month 2026-12-01. The
-- same rule for every club; one that carried nothing opens at zero. A later
-- carryover (December to January and on) moves nothing: the till is one running
-- balance and holds that money already. The carried money is cash in the till:
-- not collected, not sales, no part of any period's figure.
--
-- REPLACES FINANCIAL FUNCTIONS (signatures, security definer, search_path,
-- revokes and grants kept):
--   method_daily_balances (230)          the bar's till gains one flow on its
--                                        first day, the carried amount. Game Club
--                                        methods, dollars and every collected
--                                        balance are untouched.
--   get_bar_till_breakdown (230)         one more key, 'carried_in': the same
--                                        sum from 2026-12-01 on, 0 before it.
--   delete_owner_profit_carryover (071)  undoing a bar carryover into December
--                                        2026 is also refused, with the refusal
--                                        071 already gives for used money, when
--                                        the till without it would be below zero
--                                        on any day from 2026-12-01. It is the
--                                        check a collection gets (146, 205),
--                                        under the same per-club lock. Every
--                                        other carryover (Game Club, any other
--                                        month) is undone exactly as before,
--                                        whatever the bar's till holds.
--
-- FOLLOW UNCHANGED, because they read method_daily_balances:
--   bar_till_cap_balances (230)          adds back uncounted stock on top of it
--   method_daily_lowest_balance (205)    through bar_till_cap_balances
--   method_spendable_from (205)          through bar_till_cap_balances
--   bar_till_shown_from (225)            the till as shown
--   get_collection_balances (225)        bar 'till' and 'shown_till'
--   assert_method_never_negative (146)   through method_daily_lowest_balance
--   collect_money (201)                  may take the carried cash, so the next
--                                        closed day collects it with the rest
--   deposit_bar_profit_to_reserve (201)  the till's room now includes it
-- NOT CONCERNED:
--   deposit_owner_profit_to_reserve (198)          Game Club only
--   collected_daily_lowest_balance, assert_collected_never_negative (169)
--                                        collected money, which the carried cash
--                                        joins only once it is collected
--
-- NOT COUNTED TWICE. What an owner may take or reserve from a month is
-- owner_profit_bucket_available (071, 136): December's earnings with the
-- carryover in, November's with it out. It never reads the till, so it does not
-- change. deposit_bar_profit_to_reserve is capped by it first and only then asks
-- the till where the cash comes from; a withdrawal from collected money is
-- capped by it and by what collected money holds.
--
-- LEFT ALONE ON PURPOSE:
--   get_bar_day_money (205)              one day's own flows: the carried money is
--                                        not 1 December's income
--   carry_owner_profit_to_next_month (071)   can only add to the till
--   231                                  already ran; nothing is collected here
--
-- No row is inserted, changed or removed; nothing is dropped. Re-runnable.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- 230, with what the club carried into December 2026 in the bar's till from its first day.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity'
        when p_method = 'bar' then date '2026-12-01'
        else date_trunc('month', p_from)::date end as lo,
      case when p_method in ('usd', 'bar') then date 'infinity'
        else (date_trunc('month', p_from) + interval '1 month')::date end as hi,
      date_trunc('month', p_from)::date as month_start,
      -- Bar withdrawals before this business date took cash out of the bar till;
      -- from it on, cash leaves through collections (see 204's header).
      date '2026-12-04' as bar_withdrawals_from_till_before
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
    -- The bar's till, from 2026-12-01 on: its sales, less what stock, bar
    -- expenses, the reserve and the owner's bar withdrawals took.
    union all
    select s.date, coalesce(s.bar_income, 0)
    from public.daily_stock_counts s, bounds b
    where p_method = 'bar'
      and s.club_id = p_club_id and s.date >= b.lo and s.date < b.hi
    union all
    select p.date, -(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0))
    from public.stock_purchases p, bounds b
    where p_method = 'bar'
      and p.club_id = p_club_id and p.date >= b.lo and p.date < b.hi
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
      and r.entry_date >= b.lo and r.entry_date < b.hi and not r.from_collected
    union all
    -- The owner's bar withdrawals from before collecting, on the business day they were recorded (204).
    select w.day, -w.amount
    from (
      select public.club_business_date(o.club_id, o.created_at) as day, o.amount
      from public.owner_withdrawals o
      where p_method = 'bar' and o.club_id = p_club_id and o.source = 'bar'
    ) w, bounds b
    where w.day >= b.lo and w.day < b.hi and w.day < b.bar_withdrawals_from_till_before
    union all
    -- What the club carried into the month the bar's till starts in, in the till from its first day (234).
    select b.lo, o.amount
    from public.owner_profit_carryovers o, bounds b
    where p_method = 'bar'
      and o.club_id = p_club_id and o.source = 'bar' and o.to_month = b.lo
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
    -- A Game Club deposit counts in its month (169); a bar deposit on its day from 2026-12-01 (230).
    select r.entry_date, -r.amount
    from public.owner_reserve_entries r, bounds b
    where r.club_id = p_club_id and r.from_collected
      and case when r.source = 'bar' then 'bar' when r.source = 'game_club' then r.payment_method end = p_method
      and case when p_method = 'bar' then r.entry_date >= b.lo and r.entry_date < b.hi
        else r.period_month = b.month_start end
    union all
    -- The owner took it home from collected money (218): Game Club in its month, the bar on its day.
    select w.taken_on, -w.amount
    from public.owner_withdrawals w, bounds b
    where w.club_id = p_club_id and w.paid_from_collected
      and case when w.source = 'bar' then 'bar' when w.source = 'game_club' then w.payment_method end = p_method
      and case when p_method = 'bar' then w.taken_on >= b.lo and w.taken_on < b.hi
        else w.period_month = b.month_start end
  ), flows as (
    select * from till where p_holder = 'till'
    union all
    select * from collected where p_holder = 'collected' and p_method <> 'usd'
  )
  select day, sum(sum(amount)) over (order by day) as balance
  from flows group by day
$$;
revoke all on function public.method_daily_balances(uuid, text, date, text) from public, anon, authenticated;

-- 230, with the carried money as a key of its own.
create or replace function public.get_bar_till_breakdown(p_club_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_start constant date := date '2026-12-01';
  v_withdrawals_before constant date := date '2026-12-04';
  v_counted date;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Invalid date.' using errcode = '22007';
  end if;
  v_counted := public.bar_counted_through(p_club_id);
  return jsonb_build_object(
    'carried_in', (select coalesce(sum(o.amount), 0) from public.owner_profit_carryovers o
      where o.club_id = p_club_id and o.source = 'bar' and o.to_month = v_start and p_date >= v_start),
    'sales', (select coalesce(sum(s.bar_income), 0) from public.daily_stock_counts s
      where s.club_id = p_club_id and s.date >= v_start and s.date <= p_date),
    'purchases', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date >= v_start and p.date <= p_date
        and not p.paid_from_collected),
    'purchases_uncounted', (select coalesce(sum(coalesce(p.quantity, 0) * coalesce(p.cost_price, 0)), 0) from public.stock_purchases p
      where p.club_id = p_club_id and p.date >= v_start and p.date <= p_date
        and not p.paid_from_collected
        and p.date > coalesce(v_counted, date 'infinity')),
    'expenses', (select coalesce(sum(x.amount), 0) from public.expenses x
      where x.club_id = p_club_id and x.date >= v_start and x.date <= p_date and x.payment_source = 'bar'
        and not x.paid_from_reserve and x.payment_method is distinct from 'usd'
        and not x.paid_from_collected),
    'reserve', (select coalesce(sum(case r.kind when 'deposit' then r.amount else -r.amount end), 0)
      from public.owner_reserve_entries r
      where r.club_id = p_club_id and r.source = 'bar' and r.entry_date >= v_start and r.entry_date <= p_date
        and not r.from_collected),
    'withdrawals', (select coalesce(sum(w.amount), 0) from (
        select public.club_business_date(o.club_id, o.created_at) as day, o.amount
        from public.owner_withdrawals o
        where o.club_id = p_club_id and o.source = 'bar'
      ) w
      where w.day >= v_start and w.day <= p_date and w.day < v_withdrawals_before),
    'collected', (select coalesce(sum(c.amount), 0) from public.money_collections c
      where c.club_id = p_club_id and c.payment_method = 'bar' and c.date >= v_start and c.date <= p_date),
    'counted_through', v_counted);
end;
$$;
revoke all on function public.get_bar_till_breakdown(uuid, date) from public, anon;
grant execute on function public.get_bar_till_breakdown(uuid, date) to authenticated;

-- 071, with the bar's till checked for a carryover it holds.
create or replace function public.delete_owner_profit_carryover(
  p_club_id uuid,
  p_carryover_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  carryover public.owner_profit_carryovers%rowtype;
  in_bar_till boolean;
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'::public.user_role then
    raise exception 'Only a club owner can delete a carryover' using errcode = '42501';
  end if;

  select * into carryover
  from public.owner_profit_carryovers
  where id = p_carryover_id and club_id = p_club_id;
  if not found then
    raise exception 'Carryover not found' using errcode = 'P0002';
  end if;

  in_bar_till := carryover.source = 'bar' and carryover.to_month = date '2026-12-01';

  -- Lock the destination month: withdrawals and carryovers from it are
  -- serialized with this check.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_club_id::text || ':' || carryover.source || ':' || carryover.to_month::text, 0));

  -- Bar money carried into December 2026 is cash in the bar's till (234): take the
  -- lock collect_money's check takes (146), after the month's lock as every deposit does.
  if in_bar_till then
    perform pg_advisory_xact_lock(hashtextextended('expense_method_balance:' || p_club_id::text, 0));
  end if;

  delete from public.owner_profit_carryovers
  where id = carryover.id and club_id = p_club_id;

  if public.owner_profit_bucket_available(
    p_club_id, carryover.source, carryover.payment_method, carryover.to_month
  ) < 0 then
    -- Raising rolls the delete back.
    raise exception 'The carried money has already been used in %', carryover.to_month
      using errcode = '23514';
  end if;

  -- Its cash was collected or spent: without it the bar's till would be below zero on its
  -- first day or a later one, by the series a collection is checked against (205).
  if in_bar_till and public.method_daily_lowest_balance(p_club_id, 'bar', carryover.to_month) < 0 then
    raise exception 'The carried money has already been used in %', carryover.to_month
      using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.delete_owner_profit_carryover(uuid, uuid) from public, anon;
grant execute on function public.delete_owner_profit_carryover(uuid, uuid) to authenticated;
