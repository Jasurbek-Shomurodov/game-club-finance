# Salary advances (pre-payments)

## Goal and user flow

The owner sometimes pays an employee before the money is earned (an advance,
"аванс"). Today the record form caps a payment at what the employee is owed
(`maxSalaryPayment`), so an advance cannot be recorded. The balance model
already handles it: balance = earned - paid, cumulative across months, and a
negative balance is already shown as "Advance". So an advance is a salary
payment that is allowed to exceed the balance and is marked as an advance.

Flow: Salaries → Daily operations → record form → kind "Advance" → employee,
amount, date, method, source, comment → "Record advance". The employee's
balance goes negative (shown as Advance), and as they earn base/KPI/bonus
through the month the balance climbs back to zero and then becomes owed
again. Any unearned remainder carries to next month (already true:
`salaryBalance` is all-time and the card shows "Earlier months").

## Decisions (defaults, tell the user)

- **Accounting:** an advance is cash leaving the club when it is paid, so it
  writes the same linked salary expense as a payment (category `salary`,
  chosen method and source) on the day it is paid. Reports, cash and the
  Telegram daily report see it exactly like a salary payment.
- **KPI:** unchanged. `overall_profit` already adds back salary payments of
  the ticked pools, so an advance does not move anyone's KPI. Do not change
  the Overall-profit KPI calculation.
- **Append-only:** an advance is a `salary_entries` row like any payment;
  it is never edited, only soft-deleted with a reason by an owner (existing
  `delete_salary_record`), which also removes its linked expense like a
  payment does today.
- **Normal payments keep the cap.** Only the Advance kind may exceed the
  balance (still > 0 and < 10^14).

## Placement

Salaries module only (`docs/modules/salaries.md`). Record form on Daily
operations; labels on the employee card, History transactions and details
sheet; Telegram club-group notice. No new page, no new nav.

## Data model (migration `197_salary_advances.sql`, additive only)

- `alter table public.salary_entries add column if not exists is_advance boolean not null default false;`
  plus a check `is_advance = false or kind = 'payment'`.
- New RPC `public.record_salary_advance_with_status(p_club_id, p_employee_id,
  p_request_id, p_date, p_amount, p_comment, p_payment_method, p_payment_source)
  returns table(entry_id uuid, created boolean)`, `security definer`,
  `search_path = public`. It must NOT replace or alter
  `record_salary_entry_with_status` (replacing a financial RPC is a
  destructive change in this repo). It delegates to it with kind `payment`
  so every check (club feature access, dates, method, idempotency, linked
  expense) stays in one place, then marks the row as an advance atomically
  in the same transaction, only when `created` is true. Idempotent retry of
  the same request id returns `created = false`; a retry of a request id that
  was used for a plain payment must raise (not silently turn it into an
  advance). Pick the marking mechanism that does not create a spurious
  "update" row in the activity audit (migration 183): e.g. a transaction-local
  `set_config('app.salary_advance', 'on', true)` read by a small BEFORE INSERT
  trigger that sets `new.is_advance`, reset afterwards; or show why a plain
  update is fine there. Revoke from public/anon, grant to authenticated.
- Regenerate the manifest: `npm run migrations:manifest`.
- Reads: `src/lib/supabase/salaries.ts` selects `is_advance` (with the repo's
  missing-column compatibility fallback pattern, defaulting to false).

## Architecture

- Types: `SalaryEntry.is_advance?: boolean`. `EntryKind` in the UI gains
  `advance` (a form kind only; it posts as `record_entry` with
  `kind: 'advance'`, or a new action `record_advance`, builder's choice,
  validated in the route).
- `src/lib/calculations/salaries.ts`: advances count as `paid` exactly like
  payments (no formula change). Add a small pure helper if useful, e.g.
  `salaryAdvanceOutstanding(months) = max(0, -salaryBalance(months))`, with tests.
  `maxSalaryPayment` unchanged.
- Route `src/app/api/salaries/route.ts`: advance → `record_salary_advance_with_status`;
  missing function → stable error code (no fallback to a plain payment).
  Telegram notice event `advance` (title "Аванс", icon 💸, same details as a
  payment, plus a line with the balance after if it is already computed
  cheaply; otherwise skip). Deleting an advance: the deleted notice says
  "Удалён аванс". Club group, not staff group.
- `SalaryManager.tsx` `save`: skip the `maxSalaryPayment` cap for advance;
  same amount validation otherwise.
- `OperationsForms.tsx`: kind options payment, advance, bonus, fine, absence;
  advance shows method and source like payment and a hint
  ("Paid before it is earned. It is taken off what they earn next, and any
  unearned part carries to next month."). Under the amount for an advance,
  show "Balance after: Advance X" using the selected employee's balance.
- `EmployeesView.tsx` card: when the all-time balance is negative, the
  existing Advance label stays; add nothing new unless needed. The balance
  modal lists "Advances paid this month" when above zero (sum of this month's
  live advance entries), as a sub-line of Paid.
- `HistoryView.tsx`: an advance row shows the label "Advance" instead of
  "Payment" (kind filter Paid still includes it); details sheet kind
  "Advance"; Open in Reports works as for a payment.
- Copy in en/ru/uz together (ru "Аванс", uz "Avans").

## Design rules

PresentationFoundation components only; `CurrencyInput`; `formatCurrency`;
no new palette. Skeletons unchanged (no layout change).

## Tests

- Unit: route test for advance action (calls the new RPC, notifies `advance`,
  idempotent retry not notified, missing RPC error code); salaryNotification
  test for advance and its deletion; calculations test that an advance over
  the balance leaves a negative balance that later earnings offset and that it
  carries across months; query test for `is_advance` fallback.
- e2e: extend the salaries spec that records a payment (SAL-010) with an
  advance above the balance, checking the Advance label in History.

## Module requirements

`docs/modules/salaries.md`: change SAL-R38 (kind list + advance), SAL-R39
(cap applies to payment only; advance RPC), SAL-R41 (advance writes the same
linked expense), SAL-R49 (advance event), SAL-R58 (advance kind in details);
add SAL-R69 "Advance: a payment allowed above the balance, marked
`is_advance`, labelled Advance in History, offset by later earnings and
carried across months". Update "Verified against".

## Slices

1. Whole feature in one slice (migration + API + UI + copy + tests + module
   file). It is small and each part is useless alone.

## Risks

- The migration is additive (new column with default, new check, new
  function, new trigger). No existing row changes value.
- Production migration applies on push via the pre-push hook.
