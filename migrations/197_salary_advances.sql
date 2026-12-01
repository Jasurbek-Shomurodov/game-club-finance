-- Salary advances (docs/plans/salary-advances.md): a salary payment made
-- before the money is earned. It is an ordinary payment entry (same linked
-- `salary` expense, same checks, same deletion) that may exceed what the
-- employee is owed and is marked `is_advance` so the app can label it.
--
-- 1. salary_entries.is_advance (default false) with a check that only a
--    payment can be an advance.
-- 2. mark_salary_advance(), a BEFORE INSERT OR UPDATE trigger: an inserted
--    row is an advance only when it is a payment whose id is the request id
--    record_salary_advance_with_status set for this transaction; any other
--    insert (every existing RPC, any direct write) gets false. An update
--    always keeps the stored value, so the flag is fixed at insert and no
--    later write can turn a payment into an advance or back.
-- 3. record_salary_advance_with_status() delegates to the unchanged
--    record_salary_entry_with_status (153) with kind 'payment', so club
--    feature access, dates, amount, method, idempotency and the linked
--    expense stay in one place. The row is inserted already marked (no
--    follow-up UPDATE, so the activity audit of 183 sees nothing new: payment
--    inserts are not logged and no watched column changes). A retried request
--    id returns created = false; a request id already used for a plain
--    payment raises instead of returning it as an advance.
--
-- Additive only: a new column with a constant default (no rewrite; every
-- existing row reads false), a new check, a new trigger and two new
-- functions. record_salary_entry_with_status and every other existing
-- function are not touched. The only DROP is DROP TRIGGER IF EXISTS of the
-- trigger this file creates, so it can run again. Re-runnable.

alter table public.salary_entries add column if not exists is_advance boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.salary_entries'::regclass and conname = 'salary_entries_advance_is_payment'
  ) then
    alter table public.salary_entries add constraint salary_entries_advance_is_payment
      check (is_advance = false or kind = 'payment');
  end if;
end;
$$;

create or replace function public.mark_salary_advance()
returns trigger language plpgsql set search_path = public as $$
begin
  if TG_OP = 'UPDATE' then
    NEW.is_advance := OLD.is_advance;
  else
    NEW.is_advance := NEW.kind = 'payment'
      and coalesce(current_setting('app.salary_advance', true), '') = NEW.id::text;
  end if;
  return NEW;
end;
$$;
revoke all on function public.mark_salary_advance() from public, anon, authenticated;

drop trigger if exists salary_entries_mark_advance on public.salary_entries;
create trigger salary_entries_mark_advance before insert or update on public.salary_entries
  for each row execute function public.mark_salary_advance();

create or replace function public.record_salary_advance_with_status(
  p_club_id uuid, p_employee_id uuid, p_request_id uuid, p_date date,
  p_amount numeric, p_comment text, p_payment_method text, p_payment_source text
) returns table(entry_id uuid, created boolean) language plpgsql security definer set search_path = public as $$
declare
  recorded record;
  marked boolean;
begin
  -- Transaction-local: read only by mark_salary_advance for this request id.
  perform set_config('app.salary_advance', coalesce(p_request_id::text, ''), true);
  select * into recorded from public.record_salary_entry_with_status(
    p_club_id, p_employee_id, p_request_id, p_date, 'payment', p_amount, p_comment, p_payment_method, p_payment_source
  );
  perform set_config('app.salary_advance', '', true);
  select entries.is_advance into marked from public.salary_entries entries
    where entries.club_id = p_club_id and entries.id = recorded.entry_id;
  -- A retry of a request id that recorded a plain payment must not answer as an advance.
  if marked is distinct from true then
    raise exception 'This request has already been used for a different entry.';
  end if;
  return query select recorded.entry_id, recorded.created;
end;
$$;

revoke all on function public.record_salary_advance_with_status(uuid,uuid,uuid,date,numeric,text,text,text) from public, anon;
grant execute on function public.record_salary_advance_with_status(uuid,uuid,uuid,date,numeric,text,text,text) to authenticated;
