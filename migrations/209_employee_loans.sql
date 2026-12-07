-- Employee loans (docs/plans/employee-loans.md): money an employee borrowed
-- from the till and what they paid back.
--
-- A loan given is an ordinary salary payment entry marked `is_loan` (same
-- linked `salary` expense, same checks, same deletion, as an advance of 197),
-- so the cash leaves the till of its source and method and every money formula
-- already counts it. The app keeps a loan out of "salary paid": it does not
-- lower the salary balance.
--
-- A repayment is a salary entry of the new kind 'loan_repayment' with no
-- expense and no payment method: `loan_repaid_from` says whether it was taken
-- from the employee's salary ('salary': the app counts it as salary paid) or
-- handed to the owner ('owner': it only lowers the loan). No cash returns to
-- the till in either case.
--
--   loan outstanding(employee) = live loans - live repayments
--
-- 1. salary_entries.is_loan (default false) and loan_repaid_from (null), the
--    kind check widened by 'loan_repayment', and checks that only a payment
--    that is not an advance can be a loan and that loan_repaid_from is set
--    exactly on a repayment.
-- 2. mark_salary_loan(), BEFORE INSERT OR UPDATE: an inserted row is a loan
--    only when it is a payment whose id is the request id
--    record_employee_loan_with_status set for this transaction; a repayment
--    can be inserted only by record_employee_loan_repayment_with_status (the
--    same kind of transaction setting); an update keeps both stored values.
-- 3. record_employee_loan_with_status() delegates to the unchanged
--    record_salary_entry_with_status (153) with kind 'payment'.
-- 4. record_employee_loan_repayment_with_status(): salaries feature, the
--    employee row locked, the date from the employee's first live loan (and
--    the joining date) through the business today, a positive amount at most
--    the loan outstanding, idempotent on the request id.
-- 5. guard_salary_loan_delete(), BEFORE UPDATE: deleting a loan (delete_salary_record,
--    113, unchanged) may not leave repayments above the loans left.
-- 6. guard_salary_employee_loan(), BEFORE UPDATE on salary_employees: an
--    employee who still owes on a loan cannot be hidden (delete_salary_employee,
--    122, unchanged), or the loan would vanish from every list.
--
-- Additive only: two new columns with constant defaults (no rewrite; every
-- existing row reads false / null), a kind check that allows one more value,
-- new checks, triggers and functions. No existing function is touched and no
-- row is changed. The DROPs are DROP CONSTRAINT / DROP TRIGGER IF EXISTS of
-- objects this file (re)creates, so it can run again. Re-runnable.

alter table public.salary_entries add column if not exists is_loan boolean not null default false;
alter table public.salary_entries add column if not exists loan_repaid_from text;

alter table public.salary_entries drop constraint if exists salary_entries_kind_check;
alter table public.salary_entries add constraint salary_entries_kind_check
  check (kind in ('payment', 'bonus', 'fine', 'absence', 'loan_repayment'));

alter table public.salary_entries drop constraint if exists salary_entries_loan_is_payment;
alter table public.salary_entries add constraint salary_entries_loan_is_payment
  check (is_loan = false or (kind = 'payment' and is_advance = false));

alter table public.salary_entries drop constraint if exists salary_entries_loan_repaid_from;
alter table public.salary_entries add constraint salary_entries_loan_repaid_from
  check ((kind = 'loan_repayment' and loan_repaid_from is not null and loan_repaid_from in ('salary', 'owner'))
    or (kind <> 'loan_repayment' and loan_repaid_from is null));

-- One employee's loans and repayments, newest first.
create index if not exists salary_entries_loans
  on public.salary_entries(club_id, employee_id, date)
  where is_loan or kind = 'loan_repayment';

create or replace function public.mark_salary_loan()
returns trigger language plpgsql set search_path = public as $$
begin
  if TG_OP = 'UPDATE' then
    NEW.is_loan := OLD.is_loan;
    NEW.loan_repaid_from := OLD.loan_repaid_from;
    if NEW.kind is distinct from OLD.kind and (NEW.kind = 'loan_repayment' or OLD.kind = 'loan_repayment') then
      raise exception 'A loan repayment cannot change its kind.';
    end if;
  else
    NEW.is_loan := NEW.kind = 'payment'
      and coalesce(current_setting('app.salary_loan', true), '') = NEW.id::text;
    if NEW.kind = 'loan_repayment'
      and coalesce(current_setting('app.salary_loan_repayment', true), '') <> NEW.id::text then
      raise exception 'A loan repayment is recorded through record_employee_loan_repayment_with_status.' using errcode = '42501';
    end if;
  end if;
  return NEW;
end;
$$;
revoke all on function public.mark_salary_loan() from public, anon, authenticated;

drop trigger if exists salary_entries_mark_loan on public.salary_entries;
create trigger salary_entries_mark_loan before insert or update on public.salary_entries
  for each row execute function public.mark_salary_loan();

-- What an employee still owes: live loans less live repayments.
create or replace function public.employee_loan_outstanding(p_club_id uuid, p_employee_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when e.is_loan then e.amount else -e.amount end), 0)
  from public.salary_entries e
  where e.club_id = p_club_id and e.employee_id = p_employee_id and e.deleted_at is null
    and (e.is_loan or e.kind = 'loan_repayment')
$$;
revoke all on function public.employee_loan_outstanding(uuid, uuid) from public, anon, authenticated;

create or replace function public.record_employee_loan_with_status(
  p_club_id uuid, p_employee_id uuid, p_request_id uuid, p_date date,
  p_amount numeric, p_comment text, p_payment_method text, p_payment_source text
) returns table(entry_id uuid, created boolean) language plpgsql security definer set search_path = public as $$
declare
  recorded record;
  marked boolean;
begin
  -- Transaction-local: read only by mark_salary_loan for this request id.
  perform set_config('app.salary_loan', coalesce(p_request_id::text, ''), true);
  select * into recorded from public.record_salary_entry_with_status(
    p_club_id, p_employee_id, p_request_id, p_date, 'payment', p_amount, p_comment, p_payment_method, p_payment_source
  );
  perform set_config('app.salary_loan', '', true);
  select entries.is_loan into marked from public.salary_entries entries
    where entries.club_id = p_club_id and entries.id = recorded.entry_id;
  -- A retry of a request id that recorded a payment or an advance must not answer as a loan.
  if marked is distinct from true then
    raise exception 'This request has already been used for a different entry.';
  end if;
  return query select recorded.entry_id, recorded.created;
end;
$$;
revoke all on function public.record_employee_loan_with_status(uuid,uuid,uuid,date,numeric,text,text,text) from public, anon;
grant execute on function public.record_employee_loan_with_status(uuid,uuid,uuid,date,numeric,text,text,text) to authenticated;

create or replace function public.record_employee_loan_repayment_with_status(
  p_club_id uuid, p_employee_id uuid, p_request_id uuid, p_date date,
  p_amount numeric, p_comment text, p_repaid_from text
) returns table(entry_id uuid, created boolean) language plpgsql security definer set search_path = public as $$
declare employee public.salary_employees; existing public.salary_entries; outstanding numeric; first_loan date;
begin
  if auth.uid() is null or not public.current_user_can_access_club_feature(p_club_id, 'salaries') then
    raise exception 'Salary editing access is required.' using errcode = '42501';
  end if;
  -- The employee row is the lock every payroll write of this employee takes.
  select * into employee from public.salary_employees where club_id = p_club_id and id = p_employee_id for update;
  if not found then raise exception 'Employee does not belong to this club.'; end if;
  if p_request_id is null or p_date is null or p_date < employee.joined_on or p_date > public.club_business_date(p_club_id)
    or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount <> round(p_amount, 2) or p_amount <= 0
    or p_repaid_from is null or p_repaid_from not in ('salary', 'owner') then
    raise exception 'Invalid salary entry.';
  end if;
  select * into existing from public.salary_entries where club_id = p_club_id and id = p_request_id;
  if found then
    if existing.employee_id is distinct from p_employee_id or existing.date is distinct from p_date
      or existing.kind is distinct from 'loan_repayment' or existing.amount is distinct from p_amount
      or existing.comment is distinct from coalesce(p_comment,'')
      or existing.loan_repaid_from is distinct from p_repaid_from then
      raise exception 'This request has already been used for a different entry.';
    end if;
    return query select existing.id, false;
    return;
  end if;
  -- A repayment never predates the money it repays.
  select min(e.date) into first_loan from public.salary_entries e
    where e.club_id = p_club_id and e.employee_id = p_employee_id and e.deleted_at is null and e.is_loan;
  if first_loan is not null and p_date < first_loan then raise exception 'Invalid salary entry.'; end if;
  outstanding := public.employee_loan_outstanding(p_club_id, p_employee_id);
  if p_amount > outstanding then
    raise exception 'Loan repayment is above the loan left: % of %.', p_amount, outstanding using hint = 'loan_repayment_too_large';
  end if;
  -- Transaction-local: read only by mark_salary_loan for this request id.
  perform set_config('app.salary_loan_repayment', p_request_id::text, true);
  insert into public.salary_entries(id,club_id,employee_id,date,kind,amount,comment,created_by,loan_repaid_from)
    values (p_request_id,p_club_id,p_employee_id,p_date,'loan_repayment',p_amount,coalesce(p_comment,''),auth.uid(),p_repaid_from);
  perform set_config('app.salary_loan_repayment', '', true);
  return query select p_request_id, true;
end;
$$;
revoke all on function public.record_employee_loan_repayment_with_status(uuid,uuid,uuid,date,numeric,text,text) from public, anon;
grant execute on function public.record_employee_loan_repayment_with_status(uuid,uuid,uuid,date,numeric,text,text) to authenticated;

-- Deleting a loan may not leave the employee's repayments above the loans left.
create or replace function public.guard_salary_loan_delete()
returns trigger language plpgsql security definer set search_path = public as $$
declare outstanding numeric;
begin
  if OLD.is_loan and OLD.deleted_at is null and NEW.deleted_at is not null then
    outstanding := public.employee_loan_outstanding(OLD.club_id, OLD.employee_id);
    if outstanding - OLD.amount < 0 then
      raise exception 'This loan has repayments: delete them first.' using hint = 'loan_has_repayments';
    end if;
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_salary_loan_delete() from public, anon, authenticated;

drop trigger if exists salary_entries_loan_delete_guard on public.salary_entries;
create trigger salary_entries_loan_delete_guard before update on public.salary_entries
  for each row execute function public.guard_salary_loan_delete();

-- An employee who still owes on a loan stays visible until it is paid back or the loan is deleted.
create or replace function public.guard_salary_employee_loan()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if OLD.deleted_at is null and NEW.deleted_at is not null
    and public.employee_loan_outstanding(OLD.club_id, OLD.id) > 0 then
    raise exception 'This employee still owes on a loan.' using hint = 'employee_has_loan';
  end if;
  return NEW;
end;
$$;
revoke all on function public.guard_salary_employee_loan() from public, anon, authenticated;

drop trigger if exists salary_employees_loan_guard on public.salary_employees;
create trigger salary_employees_loan_guard before update on public.salary_employees
  for each row execute function public.guard_salary_employee_loan();
