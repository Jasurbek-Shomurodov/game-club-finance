-- Close a finished month (docs/plans/close-month.md, slice 2; OWN-R68 to OWN-R70).
--
-- The owner declares a past month final on Owner Profit. From then on nobody, the
-- owner, the service role and every RPC included, can add, change or delete what
-- makes that month's result. Only an owner can reopen it. Refused with 55000, hint
-- month_closed. THIS MIGRATION CLOSES NO MONTH, and nothing closes one on its own:
-- only close_month does, for a signed-in owner.
--
-- month_closes: one row per club and closed month. Members of the club read it, and
-- nobody writes it but close_month and reopen_month (owners; repeating one changes
-- nothing). Both are logged in entry_audit_logs, as other owner actions are (183).
--
-- LOCKED by the row's business date, for insert, update and delete; an update that
-- moves a row into or out of a closed month is refused as well:
--   daily_cash_entries, expenses (every source, the reserve and dollars included),
--   new_debts, debt_payments, money_exchanges, cash_shortages, salary_entries,
--   stock_purchases, daily_stock_counts, and stock_shortage_charges with its lines
--   (the charge by its salary entry's date, a line by its stock row's).
--   terminal_report_photos: approving a photo of a closed month, or taking an
--   approval back.
--
-- EVERY FUNCTION AND TRIGGER THAT WRITES THESE TABLES, and what it does in a closed
-- month. Each runs in one transaction, so a refusal anywhere undoes all of it.
--  Blocked:
--   record_cash_shortage, delete_cash_shortage: the shortage and its expense.
--   recover_cash_shortage (add_cash_shortage_fine): the fine is dated on the shortage's
--     day, so a shortage of a closed month is not taken from salary any more.
--   record_salary_entry, .._with_status, the advance, loan, repayment and paid-from RPCs,
--     update_salary_payment_method, delete_salary_record of an entry: entry and expense.
--   update_expense_date, _category, _payment_method; direct inserts and deletes.
--   record_money_exchange, delete_money_exchange, exchange_owner_reserve,
--     delete_owner_reserve_exchange: with the reserve's half of the exchange.
--   record_stock_purchase, record_stock_purchases (agents too), delete_stock_purchase.
--   save_closing_stock_counts, record_stock_write_off, record_stock_count(_with_sales):
--     a day of a closed month; and a day of an older, open month whose save changes
--     counts of a closed month after it. A save that only looks at those later counts
--     again and leaves them as they were passes.
--   charge_stock_shortage: a charge with a line of a closed month, because it lowers that
--     day's bar cost (228), also when it has lines of an open month.
--   delete_salary_record of a shortage charge made in an open month for stock of a closed
--     one: the cost it gave back would return to the closed month
--     (sync_charge_credit_from_deleted_entry).
--   terminal_report_approve_photo and terminal_report_withdraw_photo, also the late photo
--     of a day closed without one (275): Terminal of the day would change. Denying a
--     photo changes nothing and passes.
--   Cascades: deleting a debt of an open month with a payment of the closed one.
--  Let through, because the month's result stays as it was:
--   update_debt_on_payment: a payment of an open month lowers what an older debt still owes.
--   Telegram message ids (set_salary_record_telegram_message,
--     set_money_exchange_telegram_message, expenses) and updated_at.
--   A link the database clears because what it named was deleted, when nothing else of the
--     row changes: the promotion of a saved giveaway (daily_stock_counts.promotion_id,
--     PROMO-R12) and the shortage of a deleted salary fine (salary_entries.cash_shortage_id).
--     Clearing or changing such a link by hand, while what it names exists, is refused.
--   Recipes, prices and costs of products: a saved count keeps its own.
--   salary_rates: what employees earn is no expense until it is paid.
--   mark_/unmark_daily_cash_collected, collect_money, collect_day_money,
--     delete_money_collection, the reserve's deposits and returns, the owner's
--     withdrawals and carryovers: they move money and do not change what the month made.
--     The owner can still take a closed month's profit.
--   Deleting a whole club.
--
-- EVERY FOREIGN KEY OF THESE TABLES, and what deleting what it points at does here (none has
-- SET DEFAULT, and none acts on an update of the key):
--   SET NULL: daily_stock_counts.promotion_id, salary_entries.cash_shortage_id: let through,
--     as above.
--   CASCADE: expenses.cash_shortage_id: the expense has its shortage's date, so both are
--     refused or neither. debt_payments.debt_id: refused when the payment is of a closed month,
--     because its money would go. stock_shortage_charge_lines.charge_id: a charge is never
--     deleted alone (215). club_id of cash_shortages, stock_shortage_charges and their lines and
--     terminal_report_photos: let through, the whole club goes.
--   NO ACTION, so nothing here is ever changed by it: products, salary_employees,
--     expense_presets, salary_entries (of an expense or a charge), daily_stock_counts (of a
--     charge line), clubs of the other tables, and auth.users (created_by, deleted_by,
--     adjustment_recorded_by, month_closes.closed_by). Products and employees are hidden and
--     presets archived, never deleted; recipes point at products, no stock row at a recipe.
--
-- A write under way and a close never miss each other: every locked write holds the
-- club's month lock shared until it ends, and a close takes it alone. So the check is a
-- volatile function: its look at month_closes comes after the wait and sees the close.
--
-- Not destructive: a new table, new functions and new triggers. No row is read or changed.

-- Give up rather than wait on (or deadlock with) a member's save.
set local lock_timeout = '5s';

create table if not exists public.month_closes (
  club_id uuid not null references public.clubs(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  closed_by uuid not null default auth.uid() references auth.users(id),
  closed_at timestamptz not null default now(),
  primary key (club_id, month)
);

alter table public.month_closes enable row level security;
revoke all on public.month_closes from public, anon, authenticated, service_role;
grant select on public.month_closes to authenticated, service_role;
drop policy if exists month_closes_member_read on public.month_closes;
create policy month_closes_member_read on public.month_closes for select to authenticated
  using (club_id in (select public.current_user_member_clubs()));

create or replace trigger record_activity_audit
  after insert or delete on public.month_closes
  for each row execute function public.record_activity_audit('club_id', 'month');

-- Volatile on purpose (see above): do not mark it stable.
create or replace function public.assert_month_open(p_club_id uuid, p_date date)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_club_id is null or p_date is null then return; end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('month_close:' || p_club_id::text, 0));
  if exists (select 1 from public.month_closes where club_id = p_club_id and month = date_trunc('month', p_date)::date) then
    raise exception 'The month % is closed; only an owner can reopen it.', to_char(p_date, 'YYYY-MM')
      using errcode = '55000', hint = 'month_closed', detail = to_char(p_date, 'YYYY-MM');
  end if;
end;
$$;
revoke all on function public.assert_month_open(uuid, date) from public, anon, authenticated, service_role;

-- Arguments: the date column, then columns that are bookkeeping in this table as well.
create or replace function public.refuse_closed_month_write()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  bookkeeping constant text[] := array['telegram_chat_id', 'telegram_message_id', 'updated_at'] || tg_argv[1:tg_nargs - 1];
  before_row jsonb;
  after_row jsonb;
begin
  if tg_op = 'UPDATE' then
    before_row := to_jsonb(OLD) - bookkeeping;
    after_row := to_jsonb(NEW) - bookkeeping;
    if after_row = before_row then return NEW; end if;
    -- ON DELETE SET NULL: only the link is gone, and so is what it named.
    if tg_table_name = 'daily_stock_counts' and before_row ->> 'promotion_id' is not null and after_row ->> 'promotion_id' is null
      and after_row - 'promotion_id' = before_row - 'promotion_id'
      and not exists (select 1 from public.promotions where id = (before_row ->> 'promotion_id')::uuid) then
      return NEW;
    end if;
    if tg_table_name = 'salary_entries' and before_row ->> 'cash_shortage_id' is not null and after_row ->> 'cash_shortage_id' is null
      and after_row - 'cash_shortage_id' = before_row - 'cash_shortage_id'
      and not exists (select 1 from public.cash_shortages where id = (before_row ->> 'cash_shortage_id')::uuid) then
      return NEW;
    end if;
  end if;
  if tg_op <> 'INSERT' then
    -- Deleting a whole club takes its closed months with it.
    if tg_op = 'DELETE' and not exists (select 1 from public.clubs where id = OLD.club_id) then
      return OLD;
    end if;
    perform public.assert_month_open(OLD.club_id, (to_jsonb(OLD) ->> tg_argv[0])::date);
  end if;
  if tg_op = 'DELETE' then return OLD; end if;
  perform public.assert_month_open(NEW.club_id, (to_jsonb(NEW) ->> tg_argv[0])::date);
  return NEW;
end;
$$;
revoke all on function public.refuse_closed_month_write() from public, anon, authenticated, service_role;

-- a0_: before every other check of the table, so the month is named and not, for
-- example, its closed day, which reopening would not help.
create or replace trigger a0_month_open before insert or update or delete on public.daily_cash_entries
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.expenses
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.new_debts
  for each row execute function public.refuse_closed_month_write('date', 'paid_amount', 'remaining_amount', 'status');
create or replace trigger a0_month_open before insert or update or delete on public.debt_payments
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.money_exchanges
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.cash_shortages
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.salary_entries
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.stock_purchases
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or delete on public.daily_stock_counts
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger a0_month_open before insert or update or delete on public.stock_shortage_charge_lines
  for each row execute function public.refuse_closed_month_write('stock_date');

-- zz_: the row as the table's other triggers leave it. They fill a missing club, count
-- Terminal and QR again, and work out the charge credit of a stock row, whose updates are
-- looked at only here: a save sends its cost before the credit (228), which is no change.
create or replace trigger zz_month_open before insert or update on public.daily_cash_entries
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger zz_month_open before insert or update on public.stock_purchases
  for each row execute function public.refuse_closed_month_write('date');
create or replace trigger zz_month_open before insert or update on public.daily_stock_counts
  for each row execute function public.refuse_closed_month_write('date');

-- A charge has no date of its own: its salary entry's is. It is never changed or deleted alone (215).
create or replace function public.refuse_closed_month_charge()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.assert_month_open(NEW.club_id, (
    select entries.date from public.salary_entries entries where entries.club_id = NEW.club_id and entries.id = NEW.salary_entry_id));
  return NEW;
end;
$$;
revoke all on function public.refuse_closed_month_charge() from public, anon, authenticated, service_role;
create or replace trigger a0_month_open before insert on public.stock_shortage_charges
  for each row execute function public.refuse_closed_month_charge();

-- Also of a day with no entry yet: its first save, which would take the photo's amount, is refused as well.
create or replace function public.refuse_closed_month_photo()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.assert_month_open(NEW.club_id, NEW.business_date);
  return NEW;
end;
$$;
revoke all on function public.refuse_closed_month_photo() from public, anon, authenticated, service_role;
create or replace trigger a0_month_open before update of status, withdrawn_at on public.terminal_report_photos
  for each row when (
    (NEW.status = 'approved' and OLD.status is distinct from NEW.status)
    or NEW.withdrawn_at is distinct from OLD.withdrawn_at)
  execute function public.refuse_closed_month_photo();

-- True when this call closed the month, false when it was closed already.
create or replace function public.close_month(p_club_id uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '10s' as $$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can close a month.' using errcode = '42501';
  end if;
  if p_month is null or p_month < date '2000-01-01' or extract(day from p_month) <> 1 then
    raise exception 'Invalid month.' using errcode = '22007';
  end if;
  if p_month >= date_trunc('month', public.club_business_date(p_club_id))::date then
    raise exception 'Only a finished month can be closed.' using errcode = '22007', hint = 'month_not_finished';
  end if;
  -- Waits for the writes under way; those that come later wait for this one and see it.
  perform pg_advisory_xact_lock(hashtextextended('month_close:' || p_club_id::text, 0));
  insert into public.month_closes (club_id, month, closed_by) values (p_club_id, p_month, auth.uid())
    on conflict (club_id, month) do nothing;
  return found;
end;
$$;
revoke all on function public.close_month(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.close_month(uuid, date) to authenticated;

-- True when this call reopened the month, false when it was open.
create or replace function public.reopen_month(p_club_id uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '10s' as $$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can reopen a month.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('month_close:' || p_club_id::text, 0));
  delete from public.month_closes where club_id = p_club_id and month = p_month;
  return found;
end;
$$;
revoke all on function public.reopen_month(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.reopen_month(uuid, date) to authenticated;
