-- Pay a salary, an advance or a loan from the reserve or from collected money
-- (docs/plans/salary-paid-from-reserve-collected.md).
--
-- Until now a payroll payment always took its money from the till (Game Club
-- or Bar money). The owner also pays staff out of the reserve (jamg'arma,
-- 136/155) or out of money a collector already took from the till (169, 201).
-- The payroll RPCs and their linked `salary` expense stay exactly as they are;
-- only the expense is marked as paid from the reserve or from collected money,
-- and every existing reserve and collected-money check then applies to it.
--
--   record_salary_payment_paid_from_with_status (NEW): the payroll RPC for a
--     payment, an advance or a loan paid from 'reserve' or 'collected'. It sets
--     the transaction-local app.salary_paid_from = '<request id>:<paid from>',
--     delegates to the unchanged record_salary_entry_with_status (153),
--     record_salary_advance_with_status (197) or
--     record_employee_loan_with_status (209), clears the setting, then checks
--     the linked expense carries that mark: a request id already used for a
--     till payment (or another kind of entry) raises "already been used for a
--     different entry", as 197 does. A reserve payment is stored as Game Club
--     cash, as /api/expenses stores a reserve expense (155: the reserve has no
--     methods), so 153's idempotency comparison keeps working.
--   mark_salary_expense_paid_from() (NEW), trigger expenses_b_salary_paid_from:
--     BEFORE INSERT on expenses. Only the payroll expense whose salary_entry_id
--     is the request id in app.salary_paid_from gets paid_from_reserve or
--     paid_from_collected; every other insert is untouched. Postgres fires
--     BEFORE INSERT triggers in name order: its name sorts right after
--     expenses_at_dollar_cost (184 keeps that one first; a salary expense is
--     never in dollars, so the order between the two does not matter) and
--     before every other one (the list is in 184), so the guards below, the
--     collected day lock (199) and the balance checks all see the marked row.
--   salary_paid_from_requested() (NEW): whether this transaction asked for that
--     mark on this payroll expense; read by the two guards.
--
-- REPLACES TWO FINANCIAL TRIGGER FUNCTIONS (each keeps its trigger, signature
-- and every other branch; only the payroll branch changes):
--   guard_reserve_expense    (155) a payroll expense may be paid from the
--                                  reserve only when this RPC asked for it;
--                                  owner-only and the reserve's sums still
--                                  apply (42501, reserve_insufficient)
--   expenses_collected_guard (201) a payroll expense may be paid from collected
--                                  money only when this RPC asked for it (or,
--                                  on an update, when it already was, so its
--                                  method can still be corrected); the
--                                  collection feature still applies, and
--                                  expenses_never_negative (201) checks what
--                                  collected money holds, as for any expense
-- A plain till payroll payment, and every non-payroll expense, is checked
-- exactly as before.
--
-- REPLACES ONE FINANCIAL RPC: get_salary_profit_snapshot (211, unchanged
-- otherwise) leaves payroll expenses out of game_club_reserve_paid and
-- bar_reserve_paid. A salary paid from the reserve still lowers the month's
-- earned money once, and calculateSalaries adds every salary payment back
-- (paidFrom), so counting it as a reserve purchase too would add it back
-- twice and raise the profit-before-payroll KPI base by its amount.
--
-- No table, column or row is changed or removed. The only DROP is DROP TRIGGER
-- IF EXISTS of the trigger this file creates, so it can run again. Re-runnable.

create or replace function public.salary_paid_from_requested(p_salary_entry_id uuid, p_category text, p_paid_from text)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select p_salary_entry_id is not null and p_category = 'salary'
    and coalesce(current_setting('app.salary_paid_from', true), '') = p_salary_entry_id::text || ':' || p_paid_from
$$;
revoke all on function public.salary_paid_from_requested(uuid, text, text) from public, anon, authenticated;

create or replace function public.mark_salary_expense_paid_from() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.salary_paid_from_requested(new.salary_entry_id, new.category, 'reserve') then
    new.paid_from_reserve := true;
  elsif public.salary_paid_from_requested(new.salary_entry_id, new.category, 'collected') then
    new.paid_from_collected := true;
  end if;
  return new;
end;
$$;
revoke all on function public.mark_salary_expense_paid_from() from public, anon, authenticated;

drop trigger if exists expenses_b_salary_paid_from on public.expenses;
create trigger expenses_b_salary_paid_from before insert on public.expenses
  for each row execute function public.mark_salary_expense_paid_from();

-- 155, except a payroll expense this transaction's payroll RPC asked to pay from the reserve.
create or replace function public.guard_reserve_expense() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'UPDATE' then
    if NEW.paid_from_reserve is distinct from OLD.paid_from_reserve
      or (NEW.paid_from_reserve and (
        NEW.amount is distinct from OLD.amount
        or NEW.payment_method is distinct from OLD.payment_method
        or NEW.payment_source is distinct from OLD.payment_source
        or NEW.club_id is distinct from OLD.club_id)) then
      raise exception 'A reserve purchase keeps its amount, side and payment method.'
        using errcode = '23514', hint = 'reserve_expense_locked';
    end if;
    return NEW;
  end if;
  if not NEW.paid_from_reserve then return NEW; end if;
  if auth.uid() is not null and public.current_user_club_role(NEW.club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can spend the reserve.' using errcode = '42501';
  end if;
  if NEW.cash_shortage_id is not null or NEW.category = 'shortage' or NEW.payment_method = 'usd'
    or ((NEW.salary_entry_id is not null or NEW.category = 'salary')
      and not public.salary_paid_from_requested(NEW.salary_entry_id, NEW.category, 'reserve')) then
    raise exception 'This expense cannot be paid from the reserve.' using errcode = '23514', hint = 'reserve_expense_invalid';
  end if;
  perform public.lock_owner_reserve(NEW.club_id);
  if NEW.amount > public.owner_reserve_sums_held(NEW.club_id) then
    raise exception 'The reserve holds less than this purchase.' using errcode = '23514', hint = 'reserve_insufficient';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_reserve_expense() from public, anon, authenticated;

-- 201, except a payroll expense this transaction's payroll RPC asked to pay
-- from collected money, or one already paid that way whose method is corrected.
create or replace function public.expenses_collected_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.paid_from_collected is distinct from old.paid_from_collected then
    raise exception 'Where an expense was paid from cannot be changed.' using errcode = '23514';
  end if;
  if not new.paid_from_collected then
    return new;
  end if;
  -- No CASE here: PL/pgSQL ends an IF condition at the first THEN, even one inside a CASE.
  if new.paid_from_reserve or new.cash_shortage_id is not null
    or (new.salary_entry_id is not null
      and not (tg_op = 'UPDATE' and old.paid_from_collected and old.salary_entry_id is not distinct from new.salary_entry_id)
      and not public.salary_paid_from_requested(new.salary_entry_id, new.category, 'collected'))
    or new.payment_method is null
    or not ((coalesce(new.payment_source, 'game_club') = 'bar' and new.payment_method = 'cash')
      or (coalesce(new.payment_source, 'game_club') = 'game_club'
        and new.payment_method in ('cash', 'terminal', 'card', 'playstation'))) then
    raise exception 'Only a Game Club expense in sums or a bar expense in cash can be paid from collected money.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null
    and not public.current_user_can_access_club_feature(new.club_id, 'collection')
    and public.current_user_club_role(new.club_id) is distinct from 'owner' then
    raise exception 'Collection access is required to pay from collected money.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.expenses_collected_guard() from public, anon, authenticated;

create or replace function public.record_salary_payment_paid_from_with_status(
  p_club_id uuid, p_employee_id uuid, p_request_id uuid, p_date date, p_kind text,
  p_amount numeric, p_comment text, p_payment_method text, p_payment_source text, p_paid_from text
) returns table(entry_id uuid, created boolean) language plpgsql security definer set search_path = public as $$
declare
  recorded record;
  method_value text := p_payment_method;
  source_value text := p_payment_source;
  saved_entry public.salary_entries;
  saved_expense public.expenses;
begin
  if p_request_id is null or p_kind is null or p_kind not in ('payment', 'advance', 'loan')
    or p_paid_from is null or p_paid_from not in ('reserve', 'collected') then
    raise exception 'Invalid salary entry.';
  end if;
  -- The reserve has no methods (155): its sums are stored as Game Club cash, as /api/expenses stores them.
  if p_paid_from = 'reserve' then
    method_value := 'cash';
    source_value := 'game_club';
  end if;

  -- Transaction-local: read only by the expense triggers, for this request id's payroll expense.
  perform set_config('app.salary_paid_from', p_request_id::text || ':' || p_paid_from, true);
  if p_kind = 'advance' then
    select * into recorded from public.record_salary_advance_with_status(
      p_club_id, p_employee_id, p_request_id, p_date, p_amount, p_comment, method_value, source_value);
  elsif p_kind = 'loan' then
    select * into recorded from public.record_employee_loan_with_status(
      p_club_id, p_employee_id, p_request_id, p_date, p_amount, p_comment, method_value, source_value);
  else
    select * into recorded from public.record_salary_entry_with_status(
      p_club_id, p_employee_id, p_request_id, p_date, 'payment', p_amount, p_comment, method_value, source_value);
  end if;
  perform set_config('app.salary_paid_from', '', true);

  -- A retry of a request id that recorded another kind of entry, or a till
  -- payment, must not answer as this one.
  select * into saved_entry from public.salary_entries entries
    where entries.club_id = p_club_id and entries.id = recorded.entry_id;
  if p_kind = 'payment' and (saved_entry.is_advance or saved_entry.is_loan) then
    raise exception 'This request has already been used for a different entry.';
  end if;
  select * into saved_expense from public.expenses expenses
    where expenses.club_id = p_club_id and expenses.salary_entry_id = recorded.entry_id;
  if found then
    if saved_expense.paid_from_reserve is distinct from (p_paid_from = 'reserve')
      or saved_expense.paid_from_collected is distinct from (p_paid_from = 'collected') then
      raise exception 'This request has already been used for a different entry.';
    end if;
  elsif recorded.created then
    -- Never reached: a recorded payment always writes its expense (153).
    raise exception 'Invalid salary expense.';
  end if;
  return query select recorded.entry_id, recorded.created;
end;
$$;
revoke all on function public.record_salary_payment_paid_from_with_status(uuid,uuid,uuid,date,text,numeric,text,text,text,text) from public, anon;
grant execute on function public.record_salary_payment_paid_from_with_status(uuid,uuid,uuid,date,text,numeric,text,text,text,text) to authenticated;

-- 211, except a payroll expense paid from the reserve is not in game_club_reserve_paid
-- or bar_reserve_paid: calculateSalaries already adds every salary payment back.
create or replace function public.get_salary_profit_snapshot(p_club_id uuid, p_through_date date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club payroll.' using errcode = '42501';
  end if;
  if p_through_date is null or p_through_date > public.club_business_date(p_club_id) then
    raise exception 'Invalid payroll date.';
  end if;
  return jsonb_build_object('monthlyBalances', coalesce((
    select jsonb_agg(jsonb_build_object(
      'period_month', row->'period_month',
      'game_club_earned', row->'game_club_earned',
      'bar_earned', row->'bar_earned',
      'game_club_withdrawn', row->'game_club_withdrawn',
      'bar_withdrawn', row->'bar_withdrawn',
      'game_club_investments', coalesce(investments.game_club, 0),
      'bar_investments', coalesce(investments.bar, 0),
      -- 156: what the reserve paid that month, investments and payroll aside (already added back).
      'game_club_reserve_paid', coalesce(investments.game_club_reserve, 0),
      'bar_reserve_paid', coalesce(investments.bar_reserve, 0)
    ))
    from jsonb_array_elements(public.get_owner_profit_snapshot(p_club_id, p_through_date)->'monthlyBalances') row
    left join (
      select date_trunc('month', expenses.date)::date as period_month,
        sum(expenses.amount) filter (where expenses.category = 'investments' and expenses.payment_source = 'game_club') as game_club,
        sum(expenses.amount) filter (where expenses.category = 'investments' and expenses.payment_source = 'bar') as bar,
        sum(expenses.amount) filter (where expenses.category <> 'investments' and expenses.salary_entry_id is null
          and (expenses.paid_from_reserve or expenses.payment_method = 'usd')
          and coalesce(expenses.payment_source, 'game_club') = 'game_club') as game_club_reserve,
        sum(expenses.amount) filter (where expenses.category <> 'investments' and expenses.salary_entry_id is null
          and expenses.paid_from_reserve and expenses.payment_source = 'bar') as bar_reserve
      from public.expenses expenses
      where expenses.club_id = p_club_id and expenses.date <= p_through_date
        and (expenses.category = 'investments' or expenses.paid_from_reserve or expenses.payment_method = 'usd')
      group by 1
    ) investments on investments.period_month = (row->>'period_month')::date
  ), '[]'::jsonb),
  'dailyGameClubIncome', coalesce((
    select jsonb_agg(jsonb_build_object(
      'date', coalesce(income.date, discounts.date),
      'amount', coalesce(income.amount, 0) - coalesce(discounts.amount, 0)
    ) order by coalesce(income.date, discounts.date))
    from (
      select entries.date,
        entries.cash_income + entries.terminal_income + entries.card_income + entries.playstation_income as amount
      from public.daily_cash_entries entries
      where entries.club_id = p_club_id and entries.date <= p_through_date
    ) income
    full join (
      select expenses.date, sum(expenses.amount) as amount
      from public.expenses expenses
      where expenses.club_id = p_club_id and expenses.date <= p_through_date
        and expenses.category in ('discount', 'correction') and expenses.payment_source = 'game_club'
      group by expenses.date
    ) discounts on discounts.date = income.date
  ), '[]'::jsonb));
end;
$function$;
