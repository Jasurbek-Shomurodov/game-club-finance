# Pay salaries from the reserve or collected money

## Goal and user flow

On Salaries > Daily operations, the "Paid from" (Qayerdan) select of a salary
payment, an advance and a loan offers only Game Club money and Bar money. The
owner also pays staff out of the reserve or out of money a collector already
took from the till. Add those sources so the right balance goes down:

- Game Club money, Bar money (today)
- Collected money (Game Club), Collected money (Bar): the same two collected
  sources the expense form offers, under the same rules (169, 201)
- Reserve (owners only, sums, no payment method), as in the expense form (136, 155)

The form shows exactly the sources `ExpenseRegistrationForm` would offer this
user for a `salary` expense (same club features, same role rules, same
labels `expenses.paymentSources.*`), with the method select following the
same rules (reserve: no method choice, stored as `RESERVE_SUMS_METHOD`;
collected: the methods the expense form allows for it).

## Placement

Salaries > Daily operations entry form (`OperationsForms.tsx`, the existing
"Paid from" field). No new page or card. The linked `salary` expense already
shows its source everywhere expenses do (Reports `EntryDetailsSheet` via
`expenseMoneySource`, collected-money moves, reserve history), so those pages
need no change; check that the salary history (`HistoryView.tsx`) labels a
reserve/collected payment correctly from the linked expense.

## Architecture

Additive, like salary advances (197): no existing salary RPC is replaced.

- New RPC `record_salary_payment_paid_from_with_status(p_club_id, p_employee_id,
  p_request_id, p_date, p_kind text /* 'payment' | 'advance' | 'loan' */,
  p_amount, p_comment, p_payment_method, p_payment_source, p_paid_from text
  /* 'reserve' | 'collected' */)`, security definer, `search_path = public`.
  It sets a transaction-local setting (`app.salary_paid_from` =
  `<request id>:<paid_from>`), delegates to the unchanged
  `record_salary_entry_with_status` / `record_salary_advance_with_status` /
  `record_employee_loan_with_status`, clears the setting, then checks the
  linked expense really carries the flag (a retried request id used for a
  till payment raises "already used for a different entry", as 197 does).
- New BEFORE INSERT trigger on `public.expenses` (name it so it fires before
  the reserve guard and the collected/method-balance checks; Postgres orders
  same-timing triggers by name, check the existing names in 136/155/169/201
  and the method-balance trigger): when `NEW.salary_entry_id` matches the
  setting's request id, set `paid_from_reserve = true` (and the reserve's
  stored method/source exactly as the expenses API stores a reserve expense:
  see `RESERVE_SUMS_METHOD` and `src/app/api/expenses/route.ts`) or
  `paid_from_collected = true`. Every other insert is untouched. The existing
  guards then enforce owner-only reserve, the reserve's sums, the collection
  feature and what collected money holds, so a shortfall fails the whole
  payment atomically.
- `salary_entries` keeps `payment_method`/`payment_source` as the expense
  stores them (reserve: `RESERVE_SUMS_METHOD` / `game_club`), so the 153
  idempotency comparison keeps working.
- `/api/salaries` POST: accept optional `paidFrom: 'reserve' | 'collected'`
  for payment/advance/loan; validate it like the expenses API validates
  `fromReserve`/`fromCollected` (reserve: owner only, never usd; collected:
  sums for Game Club, cash for the bar); call the new RPC when set, the
  existing ones otherwise. Map the guard errors (reserve short, collected
  short, not owner, feature off) to clear `errors.ts` codes and messages.
- Telegram salary notice (`salaryNotification.ts`) names the source the way
  the expense notice does for reserve/collected (reuse `expenseFromReserve`
  style helpers; do not duplicate copy).
- Editing an existing salary entry that was paid from reserve/collected: keep
  the source as is (the route test already covers a collected payment being
  edited; make sure reserve is covered too).

## Data model

One migration `migrations/212_salary_paid_from_reserve_collected.sql`
(212 because 210/211 are taken by unshipped KPI commits on local main; the
shipper confirms the number before pushing). Additive only: one function,
one trigger function, one trigger, grants/revokes. Re-runnable
(`create or replace`, `drop trigger if exists` of its own trigger only).
Run `npm run migrations:manifest`.

## Design rules

Reuse `Select` and the existing labels `expenses.paymentSources.*`. If a new
string is needed (a hint or an error), add it to en/ru/uz together. Inputs
keep autocorrect/autocapitalize/spellcheck off. No skeleton change (same
fields).

## Tests

- API route test: paidFrom reserve/collected calls the new RPC with the right
  params for payment, advance and loan; reserve refused for a non-owner;
  usd + reserve refused; errors mapped.
- Form test (or SalaryManager test): the source list matches the expense
  form's for owner vs admin and with/without the collection feature.
- e2e (`e2e/p0.spec.mjs`, PGlite runs the real migrations): an owner pays a
  salary advance from the reserve and the reserve balance drops by the
  amount; a payment from collected money lowers collected money. Add the
  case IDs to the catalog as the repo does.

## Module requirements

`docs/modules/salaries.md`: add a requirement for the new sources (next free
ID) and edit the requirement that lists the "Paid from" options. Check
`docs/modules/reserve.md` and `collected.md` mention salary payments among
what lowers them if they enumerate sources.

## Slices

1. Everything above in one slice.

## Risks and open questions

- Migration numbering against the unshipped 210/211 (see Data model).
- The reserve guard may check `auth.uid()` is the owner: a salaries editor
  who is not the owner never sees the Reserve option.

## Orchestrator review notes (before build)

- The existing guards refuse or skip payroll rows today: `guard_reserve_expense`
  (latest in 155) raises `reserve_expense_invalid` when `salary_entry_id` is set
  or `category = 'salary'`, and `expenses_collected_guard` (latest in 205)
  returns early for `salary_entry_id` rows, so a salary from collected money
  would not be checked against what collected money holds. Both must be
  redefined (from their latest versions, changing only the payroll branch)
  so a salary row flagged by the new trigger is checked like any other
  reserve/collected expense, while a plain till salary stays exactly as today.
  Also check the method-balance / never-negative triggers (146, 169, 201, 204,
  205) and the reserve balance functions for payroll exclusions that would hide
  the new rows from the reserve or collected balance.
- Replacing those guard functions counts as replacing financial logic, so the
  orchestrator asks the owner before the push. Keep the migration additive and
  minimal so the ask is easy.
