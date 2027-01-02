-- Pixel Gaming (Algoritm): Shohijahon did not come to work on 1 Jan 2027.
-- Owner's request, 2 Jan 2027.
--
-- Adds one "did not come" entry (kind 'absence', amount 0, migration 153): no
-- base pay and no KPI for that day. Changes no existing row, and an owner can
-- delete the entry in Salaries -> History to restore the day.
--
-- NO NOTICE IS SENT: only /api/salaries posts salary notices to Telegram.
--
-- Re-runnable: nothing is added when the day already has a live absence, when
-- this entry was added before (even if deleted since), or on a database
-- without this employee or owner.

insert into public.salary_entries (id, club_id, employee_id, date, kind, amount, comment, created_by)
select 'b7a4b0e2-6a0f-4b53-9a51-2f0c6d1e0279', e.club_id, e.id, date '2027-01-01', 'absence', 0, '', u.id
from public.salary_employees e
join auth.users u on u.id = '5afdf2ee-f2e1-4315-a430-0108ad507e20'
where e.club_id = '8390a015-5f28-4f78-a5a2-302dd61852a7'
  and e.id = '259af315-6d5d-45ff-91dc-fd28f57c4fb5'
  and e.deleted_at is null
on conflict do nothing;
