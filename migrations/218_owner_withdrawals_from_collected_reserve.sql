-- Owner withdrawals from collected money or the reserve
-- (docs/plans/owner-withdraw-from-collected-reserve.md, slice 1).
--
-- Until now the owner could only take "month profit" (Game Club by method,
-- Bar). That records the profit as taken but lowers neither place the money
-- sits: collected money the owner already took home kept reading as held, and
-- reserve money could leave only through "return to a month, then withdraw".
-- The owner now says where the money physically comes from:
--
--   month profit   (unchanged) an ordinary withdrawal of a month and method.
--   collected      an ordinary withdrawal of that month and method (Game Club)
--                  or of the bar, so every month limit applies, AND it lowers
--                  what collected money holds on the day it was taken.
--   reserve        lowers what the reserve holds (its UZS account, one pot as
--                  in 155). It is not month profit: no month's earned,
--                  withdrawn or left-to-take changes.
--
-- NEW COLUMNS on owner_withdrawals (every existing row reads false / null, so
-- nothing about an existing withdrawal changes):
--   paid_from_collected boolean not null default false
--   taken_on date   the business day the money left collected money or the
--                   reserve; null on month-profit withdrawals
--
-- WIDENED CHECK owner_withdrawals_source_check: source may also be 'reserve'.
--   DESTRUCTIVE-LOOKING STATEMENT: the 027 check is dropped and re-added in
--   the same transaction with one more allowed value; every existing row
--   passes it again, no row is read for change or written.
-- NEW CHECK owner_withdrawals_pool_check: a reserve row has no method, is not
--   from collected money, has taken_on inside its period_month and a whole
--   amount; a collected row has taken_on inside its period_month, a whole
--   amount, and a Game Club method in sums (cash, terminal, card, PlayStation)
--   or no method for the bar dated 2026-07-02 or later (the bar's collected
--   money starts that day, 204); every other row has no taken_on.
--
-- A reserve row uses its own source, so every month formula, which reads
-- source = 'game_club' | 'bar' (owner_source_earned_for_month,
-- owner_payment_method_earned_for_month, owner_profit_bucket_available, the
-- 050 snapshot's monthly balances, withdraw_owner_money_for_month,
-- withdraw_owner_money_all_by_method, the carryover functions, the bar till of
-- method_daily_balances, get_bar_day_money), never counts it.
--
-- TRIGGERS on owner_withdrawals:
--   trg_owner_withdrawal_month_balance (029, function 051 unchanged) is
--     dropped and created again, identical except WHEN (source in game_club,
--     bar): a reserve row is no month's profit. trg_owner_withdrawal_payment_method_balance
--     (066) already skips rows without a method and is left alone, as are
--     require_entry_note (108/163: the 3-word note applies to both new kinds)
--     and the 027 update refusal (trg_owner_withdrawal_immutable: no row is
--     ever updated, so no new update guard is needed).
--   trg_owner_withdrawal_pool_guard (NEW, before insert, guard_owner_withdrawal_pool):
--     a reserve row needs the owner (auth.uid() null is allowed, as in every
--     other guard), is not dated after the club's business date, and takes no
--     more than the reserve's sums (lock_owner_reserve, owner_reserve_sums_held;
--     23514 hint reserve_insufficient); a collected row is not dated after
--     the business date.
--   trg_owner_withdrawal_collected_never_negative (NEW, after insert): a row
--     from collected money may not leave that line's collected money below
--     zero on its day or later (assert_collected_never_negative, P0001 hint
--     COLLECTED_INSUFFICIENT). Deleting a withdrawal gives money back and needs
--     no check.
--
-- NEW RPCs (security definer, owner only, granted to authenticated):
--   withdraw_owner_money_from_collected(club, period_month, line, amount, comment, date)
--   withdraw_owner_money_from_reserve(club, amount, comment)
--
-- REPLACES (signatures and grants kept; only what is named changes):
--   method_daily_balances (204)  collected money also loses owner withdrawals
--                                taken from it: Game Club by method in their
--                                month, the bar on taken_on from 2026-07-02.
--                                The till is untouched.
--   get_collected_money_moves (203) lists them as kind 'withdrawal'.
--   owner_reserve_balance (143), owner_reserve_balance_on (195): the reserve's
--                                Game Club cash bucket (where a reserve
--                                purchase is stored since 155) loses reserve
--                                withdrawals, so owner_reserve_sums_held and
--                                get_owner_reserve_sums_on follow unchanged.
--   get_owner_profit_snapshot_with_methods (124): withdrawalRows carry
--                                paid_from_collected and taken_on and leave out
--                                reserve rows.
--   get_owner_money_bundle (170) adds reserveWithdrawals.
-- get_reserve_moves (162) is NOT changed: its moves are what a side's money
-- left gives to or gets back from the reserve, and a reserve withdrawal gives
-- nothing back to any side.
--
-- Not destructive otherwise: no row is inserted, changed or removed; the only
-- DROPs are the source check and the month-balance trigger recreated above,
-- and DROP ... IF EXISTS of what this file creates. Re-runnable.

alter table public.owner_withdrawals add column if not exists paid_from_collected boolean not null default false;
alter table public.owner_withdrawals add column if not exists taken_on date;

alter table public.owner_withdrawals drop constraint if exists owner_withdrawals_source_check;
alter table public.owner_withdrawals add constraint owner_withdrawals_source_check
  check (source in ('game_club', 'bar', 'reserve'));

alter table public.owner_withdrawals drop constraint if exists owner_withdrawals_pool_check;
alter table public.owner_withdrawals add constraint owner_withdrawals_pool_check check (
  case
    when source = 'reserve' then
      payment_method is null and not paid_from_collected and taken_on is not null
      and period_month = date_trunc('month', taken_on)::date and amount = round(amount)
    when paid_from_collected then
      taken_on is not null and period_month = date_trunc('month', taken_on)::date and amount = round(amount)
      and ((source = 'game_club' and payment_method in ('cash', 'terminal', 'card', 'playstation'))
        or (source = 'bar' and payment_method is null and taken_on >= date '2026-07-02'))
    else taken_on is null
  end
);

create index if not exists idx_owner_withdrawals_club_pool_taken_on
  on public.owner_withdrawals (club_id, taken_on)
  where paid_from_collected or source = 'reserve';

-- 029's trigger, the same function, but never for a reserve row (it is no month's profit).
drop trigger if exists trg_owner_withdrawal_month_balance on public.owner_withdrawals;
create trigger trg_owner_withdrawal_month_balance
  before insert on public.owner_withdrawals
  for each row
  when (NEW.source in ('game_club', 'bar'))
  execute function public.enforce_owner_withdrawal_month_balance();

create or replace function public.guard_owner_withdrawal_pool() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  today date := public.club_business_date(NEW.club_id);
begin
  if NEW.source = 'reserve' then
    if auth.uid() is not null and public.current_user_club_role(NEW.club_id) is distinct from 'owner' then
      raise exception 'Only a club owner can take money from the reserve.' using errcode = '42501';
    end if;
    if NEW.taken_on > today then
      raise exception 'A reserve withdrawal cannot be dated after today.' using errcode = '22008';
    end if;
    perform public.lock_owner_reserve(NEW.club_id);
    if NEW.amount > public.owner_reserve_sums_held(NEW.club_id) then
      raise exception 'The reserve holds less than this withdrawal.' using errcode = '23514', hint = 'reserve_insufficient';
    end if;
  elsif NEW.paid_from_collected and NEW.taken_on > today then
    raise exception 'A withdrawal from collected money cannot be dated after today.' using errcode = '22008';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_owner_withdrawal_pool() from public, anon, authenticated;

drop trigger if exists trg_owner_withdrawal_pool_guard on public.owner_withdrawals;
create trigger trg_owner_withdrawal_pool_guard
  before insert on public.owner_withdrawals
  for each row
  when (NEW.source = 'reserve' or NEW.paid_from_collected)
  execute function public.guard_owner_withdrawal_pool();

create or replace function public.owner_withdrawal_collected_never_negative() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.assert_collected_never_negative(NEW.club_id, coalesce(NEW.payment_method, 'bar'), NEW.taken_on);
  return null;
end;
$$;
revoke all on function public.owner_withdrawal_collected_never_negative() from public, anon, authenticated;

drop trigger if exists trg_owner_withdrawal_collected_never_negative on public.owner_withdrawals;
create trigger trg_owner_withdrawal_collected_never_negative
  after insert on public.owner_withdrawals
  for each row
  when (NEW.paid_from_collected)
  execute function public.owner_withdrawal_collected_never_negative();

-- An ordinary withdrawal of one month, taken from collected money: Game Club in
-- one method (cash, terminal, card, playstation) or the bar's cash ('bar').
-- The month and method triggers limit it by the month's profit, the new ones
-- by what collected money holds on p_date and every later day.
create or replace function public.withdraw_owner_money_from_collected(
  p_club_id uuid,
  p_period_month date,
  p_payment_method text,
  p_amount numeric,
  p_comment text,
  p_date date
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'::public.user_role then
    raise exception 'Only a club owner can take owner money' using errcode = '42501';
  end if;
  if p_period_month is null or p_period_month <> date_trunc('month', p_period_month)::date
    or p_payment_method is null or p_payment_method not in ('cash', 'terminal', 'card', 'playstation', 'bar')
    or p_amount is null or p_amount <= 0 or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_amount <> round(p_amount)
    or p_date is null or date_trunc('month', p_date)::date <> p_period_month then
    raise exception 'Invalid withdrawal month, collected line, amount or date' using errcode = '23514';
  end if;

  insert into public.owner_withdrawals (
    club_id, period_month, source, payment_method, amount, comment, created_by, paid_from_collected, taken_on
  ) values (
    p_club_id,
    p_period_month,
    case when p_payment_method = 'bar' then 'bar' else 'game_club' end,
    case when p_payment_method = 'bar' then null else p_payment_method end,
    p_amount,
    nullif(btrim(p_comment), ''),
    auth.uid(),
    true,
    p_date
  );
end;
$$;
revoke all on function public.withdraw_owner_money_from_collected(uuid, date, text, numeric, text, date) from public, anon;
grant execute on function public.withdraw_owner_money_from_collected(uuid, date, text, numeric, text, date) to authenticated;

-- Money the owner takes out of the reserve's sums, today. No month's profit changes.
create or replace function public.withdraw_owner_money_from_reserve(
  p_club_id uuid,
  p_amount numeric,
  p_comment text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  today date;
begin
  if auth.uid() is null
    or public.current_user_club_role(p_club_id) is distinct from 'owner'::public.user_role then
    raise exception 'Only a club owner can take money from the reserve.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_amount <> round(p_amount) then
    raise exception 'Invalid reserve withdrawal amount' using errcode = '23514';
  end if;
  today := public.club_business_date(p_club_id);

  insert into public.owner_withdrawals (
    club_id, period_month, source, payment_method, amount, comment, created_by, paid_from_collected, taken_on
  ) values (
    p_club_id,
    date_trunc('month', today)::date,
    'reserve',
    null,
    p_amount,
    nullif(btrim(p_comment), ''),
    auth.uid(),
    false,
    today
  );
end;
$$;
revoke all on function public.withdraw_owner_money_from_reserve(uuid, numeric, text) from public, anon;
grant execute on function public.withdraw_owner_money_from_reserve(uuid, numeric, text) to authenticated;

-- 204, with owner withdrawals taken from collected money out of collected money.
-- The till, the Game Club monthly reset and the bar's running balance are unchanged.
create or replace function public.method_daily_balances(p_club_id uuid, p_method text, p_from date, p_holder text default 'till')
returns table(day date, balance numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (
    select
      case when p_method = 'usd' then date '-infinity'
        when p_method = 'bar' then date '2026-07-02'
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
    -- The bar's till, from 2026-07-02 on: its sales, less what stock, bar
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
    -- A Game Club deposit counts in its month (169); a bar deposit on its day from 2026-07-02 (204).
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

-- 203, plus what the owner took home from collected money, as 'withdrawal' moves.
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
      union all
      -- The owner's note is shown only to whoever may read owner_withdrawals itself (054's
      -- policy: the owner_profit feature); every member sees the amount move collected money.
      select 'withdrawal', w.id, w.taken_on,
        case when w.source = 'bar' then 'bar' else w.payment_method end,
        -w.amount,
        case when p_club_id in (select public.current_user_readable_clubs(array['owner_profit']::text[]))
          then w.comment end,
        w.created_by, w.created_at
      from public.owner_withdrawals w
      where w.club_id = p_club_id and w.paid_from_collected and w.taken_on between p_from and p_to
    ) moves
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_collected_money_moves(uuid, date, date) from public, anon;
grant execute on function public.get_collected_money_moves(uuid, date, date) to authenticated, service_role;

-- 143, plus reserve withdrawals: they leave the reserve's sums from the bucket a
-- reserve purchase is stored in (155), Game Club cash.
create or replace function public.owner_reserve_balance(p_club_id uuid, p_source text, p_payment_method text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((
      select sum(case kind when 'deposit' then amount else -amount end)
      from public.owner_reserve_entries
      where club_id = p_club_id and source = p_source
        and (p_payment_method is null or payment_method = p_payment_method)
    ), 0)
    + case when p_source = 'game_club' and (p_payment_method is null or p_payment_method = 'usd')
      then public.owner_reserve_dollar_exchanges(p_club_id, null) else 0 end
    - coalesce((
      select sum(amount) from public.expenses
      where club_id = p_club_id and (paid_from_reserve or payment_method = 'usd')
        and coalesce(payment_source, 'game_club') = p_source
        and (p_payment_method is null or public.reserve_expense_method(payment_source, payment_method) = p_payment_method)
    ), 0)
    - case when p_source = 'game_club' and (p_payment_method is null or p_payment_method = 'cash') then coalesce((
      select sum(amount) from public.owner_withdrawals
      where club_id = p_club_id and source = 'reserve'
    ), 0) else 0 end
$$;
revoke all on function public.owner_reserve_balance(uuid, text, text) from public, anon, authenticated;

-- 195, plus reserve withdrawals taken on or before the day, in the same bucket.
create or replace function public.owner_reserve_balance_on(
  p_club_id uuid, p_source text, p_payment_method text, p_date date
) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((
      select sum(case kind when 'deposit' then amount else -amount end)
      from public.owner_reserve_entries
      where club_id = p_club_id and source = p_source
        and (p_payment_method is null or payment_method = p_payment_method)
        and coalesce(entry_date, period_month) <= p_date
    ), 0)
    - coalesce((
      select sum(amount) from public.expenses
      where club_id = p_club_id and paid_from_reserve
        and coalesce(payment_source, 'game_club') = p_source
        and (p_payment_method is null or public.reserve_expense_method(payment_source, payment_method) = p_payment_method)
        and date <= p_date
    ), 0)
    - case when p_source = 'game_club' and (p_payment_method is null or p_payment_method = 'cash') then coalesce((
      select sum(amount) from public.owner_withdrawals
      where club_id = p_club_id and source = 'reserve' and taken_on <= p_date
    ), 0) else 0 end
$$;
revoke all on function public.owner_reserve_balance_on(uuid, text, text, date) from public, anon, authenticated;

-- 124, except the withdrawal rows say where the money came from and leave out
-- reserve withdrawals, which are no month's profit.
create or replace function public.get_owner_profit_snapshot_with_methods(
  p_club_id uuid,
  p_through_date date
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  -- The 050 snapshot authorizes the caller for the club and raises otherwise.
  snapshot jsonb := public.get_owner_profit_snapshot(p_club_id, p_through_date);
  by_month jsonb := snapshot->'paymentMethodBalancesByMonth';
  overall jsonb := snapshot->'paymentMethodBalances';
  spent record;
begin
  for spent in
    select to_char(expenses.date, 'YYYY-MM') as month, expenses.payment_method as method, sum(expenses.amount) as amount
    from public.expenses expenses
    where expenses.club_id = p_club_id
      and expenses.date <= p_through_date
      and expenses.payment_method in ('playstation', 'usd')
    group by 1, 2
  loop
    by_month := by_month || jsonb_build_object(spent.month, (by_month->spent.month) || jsonb_build_object(
      'card', (by_month->spent.month->>'card')::numeric + spent.amount
    ));
    overall := overall || jsonb_build_object('card', (overall->>'card')::numeric + spent.amount);
    if spent.method = 'playstation' then
      by_month := by_month || jsonb_build_object(spent.month, (by_month->spent.month) || jsonb_build_object(
        'playstation', (by_month->spent.month->>'playstation')::numeric - spent.amount
      ));
      overall := overall || jsonb_build_object('playstation', (overall->>'playstation')::numeric - spent.amount);
    end if;
  end loop;

  return snapshot
    || jsonb_build_object('paymentMethodBalancesByMonth', by_month, 'paymentMethodBalances', overall)
    || jsonb_build_object('withdrawalRows', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.period_month desc, rows.created_at desc, rows.id)
      from (
        select id, club_id, period_month, source, payment_method, amount, comment, created_by, created_at, updated_at,
          paid_from_collected, taken_on
        from public.owner_withdrawals
        where club_id = p_club_id and period_month <= date_trunc('month', p_through_date)::date
          and source in ('game_club', 'bar')
      ) rows
    ), '[]'::jsonb));
end;
$$;

revoke all on function public.get_owner_profit_snapshot_with_methods(uuid, date) from public, anon;
grant execute on function public.get_owner_profit_snapshot_with_methods(uuid, date) to authenticated;

-- 170, plus the reserve withdrawals (reserveWithdrawals).
CREATE OR REPLACE FUNCTION public.get_owner_money_bundle(p_club_id uuid, p_through_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'snapshot', public.get_owner_profit_snapshot_with_methods(p_club_id, p_through_date),
    'carryovers', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.id)
      from (
        select id, club_id, from_month, to_month, source, payment_method, amount, comment, created_by, created_at
        from public.owner_profit_carryovers
        where club_id = p_club_id
          and from_month <= date_trunc('month', p_through_date)::date
      ) rows
    ), '[]'::jsonb),
    'investments', coalesce((
      select jsonb_agg(jsonb_build_object('date', rows.date, 'amount', rows.amount, 'payment_source', rows.payment_source) order by rows.id)
      from public.expenses rows
      where rows.club_id = p_club_id
        and rows.category = 'investments'
        and rows.date <= p_through_date
    ), '[]'::jsonb),
    'exchanges', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, date, from_method, to_method, from_amount, to_amount, rate, comment, created_by, created_at
        from public.money_exchanges
        where club_id = p_club_id
          and date <= p_through_date
      ) rows
    ), '[]'::jsonb),
    'dollarExpenses', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.date, rows.id)
      from (
        select id, date, amount, payment_method, usd_amount, usd_rate
        from public.expenses
        where club_id = p_club_id
          and payment_method = 'usd'
          and date <= p_through_date
      ) rows
    ), '[]'::jsonb),
    'reserveEntries', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.id)
      from public.owner_reserve_entries rows
      where rows.club_id = p_club_id
    ), '[]'::jsonb),
    'reserveExpenses', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.id)
      from (
        select id, date, amount, payment_source, payment_method, category, comment, created_at
        from public.expenses
        where club_id = p_club_id
          and (paid_from_reserve is true or payment_method = 'usd')
      ) rows
    ), '[]'::jsonb),
    'reserveWithdrawals', coalesce((
      select jsonb_agg(to_jsonb(rows) order by rows.taken_on, rows.created_at, rows.id)
      from (
        select id, club_id, amount, comment, taken_on, period_month, created_by, created_at
        from public.owner_withdrawals
        where club_id = p_club_id and source = 'reserve'
      ) rows
    ), '[]'::jsonb)
  );
$function$;
