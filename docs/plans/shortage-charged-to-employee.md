# Bar shortages charged to an employee as a debt

Status: shipped. Asked for by the owner 10 December 2026 ("assign these
write-offs shortages to an employee as a debt"); design choices approved the
same day. Slice 1 `c447dd3` (migration 215, calculations), slice 2 `0e12a12`
(charge from Write-offs, Salaries, notice), slice 3 (Owner Profit line,
Reports → Write-offs read-only status, daily report line, docs).

## Goal and flow

December's ledger shows one day with 1 416 missing bar units worth 10 351 345
UZS at cost. The owner wants to say "these people answer for it" and get the
money back over time, without rewriting the stock count.

1. Owner opens Bar → Write-offs, the month ledger. Shortage rows carry a
   status: **Not charged**, **Partly charged**, **Charged to <name>**.
2. Owner taps "Charge to employee" (on the Shortage card for the whole filtered
   list, on one day's group, or inside one row's details modal).
3. A sheet shows what is being charged (N products, N units, value), the price
   basis, and the people. One person gets everything by default; adding a
   second person splits equally and every share stays editable. Whatever is
   not given to anyone stays the club's loss.
4. Save. Each person now owes that amount. Their employee card and history
   show it; a Telegram notice goes out.
5. The debt is paid back through the existing **Loan repayment** record
   ("taken from salary" or "handed to the owner"), in as many parts as needed.
6. A mistake is undone by deleting the charge in Salaries → History with a
   reason, the same as any salary record. The row stays visible, dimmed.

## Recommendation in short

- **A debt, not a fine.** A fine cuts this month's earned pay, lands in the
  Fines totals and KPI views, and a 10 million fine pushes the balance far
  below zero in one go. A debt leaves salary untouched and is repaid in
  parts. The app already has this engine: employee loans (migration 209) with
  repayments from salary or in cash.
- **One "owes" pot per employee.** Loans and shortage charges add up to one
  outstanding figure; repayments lower it. The card says how much of it is
  loans and how much is shortages.
- **Shortages only.** Expired units, corrections and free-text adjustments
  cannot be charged.
- **Sale price by default**, cost price as a switch per charge (see Logic).
- **Owner only.** Admins record shortages as today and never see the money.
- **The stock count is never touched.** The charge is its own append-only
  ledger that points at the write-off.

## Placement (system-design §2)

| Thing | Home | Why |
|---|---|---|
| The "charge" action and the charged status | `/write-offs` month ledger, row details modal, and the same shared ledger in Reports → Write-offs | The write-off already lives there; a new fact joins the page that owns the thing |
| What the employee owes, the charge rows, repayments, deleting | Salaries: employee card, employee history, Transactions | One home for what staff owe; loans already live there |
| "Recovered / still lost" for bar write-offs | Owner Profit, bar write-offs card (one line, links to `/write-offs`) | Mirrors cash shortages' "Actually lost" |
| No new page, no new tab | | |

## Logic

### What can be charged

A write-off is one `daily_stock_counts` row (club, date, product) with a
negative `adjustment_quantity` and reason `shortage`. Chargeable units =
shortage units − units in live charges. A charge may take part of a row's
units (partial assignment) and several people may share one row (split).

### Amount

```text
unit price   = saved count's sale_price (basis 'sale') or cost_price ('cost')
line amount  = units × unit price
charge total = sum of line amounts, rounded to whole UZS
shares       = whole UZS per employee, sum ≤ charge total
```

Sale price is the default because missing goods either left as unrecorded
sales or as stock the club would have sold; it is also the common rule for
bar and shop shortages. Cost recovers only what the club paid. The owner may
lower any share (forgive part); the unassigned remainder stays a loss.

Prices are the saved count's snapshot, never today's catalog price.

### Which day and who

The write-off's own date is kept on every line. The app does not know shifts,
so it does not guess who is guilty. The sheet only helps: it lists active
employees who had joined by that date, puts those not marked "did not come"
on the day first. A shortage found at a
big count usually covers many days, so the owner picks the people.

### Salary side (reuses loans)

```text
shortage charge  = salary_entries row, kind 'shortage_charge', no expense,
                   no cash moves, date = write-off date clipped to
                   [joined_on, business today]
owes(employee)   = live loans + live shortage charges − live repayments
repayment        = existing 'loan_repayment' (from salary | to owner), capped
                   at what is owed
earned, paid, salary balance, KPI = unchanged by a charge
```

A repayment "from salary" counts as salary paid with no cash leaving, so the
recovery shows up as lower salary cash, exactly as a loan repayment does
today. Bar profit is not changed: the write-off cost is already inside
`bar_cost` (migration 141) and stays there.

### Recovered and still lost

Repayments are one pot, so they are matched to an employee's debts oldest
first (pure function, display only):

```text
recovered(charge) = FIFO share of the employee's live repayments
still lost (month)= write-off cost of shortage rows − recovered, never below 0
```

### No double charging

- `charged units ≤ shortage units` per (club, date, product), checked inside
  the RPC under a lock on that stock row.
- Request id is the batch id: a retried save returns the first result.
- A trigger on `daily_stock_counts` refuses reducing, removing or switching a
  shortage below its live charged units ("reverse the charge first"), so a
  later stock edit cannot leave a charge pointing at nothing. Adding more
  shortage units is always allowed and shows as "Partly charged".

### Reversal

Charges are never edited or hard-deleted. The owner deletes the charge's
salary row with a reason (existing soft delete: who, when, why stay visible).
A deleted charge frees its units to be charged again. Deleting is refused
when it would leave repayments above what is still owed (extends the loan
delete guard); delete the repayment first. Changing an amount = delete and
charge again.

If the missing units turn up later (a "Correction" on the same product), the
details modal shows a hint "N units found on <date>"; the owner decides
whether to reverse.

## Data model (one additive migration, next number)

```sql
stock_shortage_charges            -- one row per employee per charge
  id uuid pk
  club_id uuid not null
  batch_id uuid not null          -- the request id; one batch = one sheet save
  employee_id uuid not null       -- fk (club_id, employee_id) → salary_employees
  salary_entry_id uuid not null unique  -- fk (club_id, id) → salary_entries
  basis text check in ('sale','cost')
  amount numeric(16,2) > 0, whole
  comment text (≤ 200)
  created_by, created_at

stock_shortage_charge_lines       -- what the charge covers
  id uuid pk
  club_id, charge_id              -- fk → stock_shortage_charges
  stock_date date, product_id uuid   -- fk (club_id, date, product_id) → daily_stock_counts
  units numeric(12,3) > 0         -- fractional when a row is split between people
  unit_price numeric, amount numeric
```

- Both tables: RLS on, owner-only select, no insert/update/delete grants; a
  trigger refuses UPDATE and DELETE (append-only; club cascade excepted).
  A charge is live while its salary entry has `deleted_at is null`.
- `salary_entries_kind_check` also allows `'shortage_charge'`; a guard
  trigger lets such a row be inserted only by the RPC (as `mark_salary_loan`
  does for loans).
- `charge_stock_shortage(p_club, p_request_id, p_basis, p_lines jsonb,
  p_shares jsonb, p_comment)`: owner only, locks the stock rows and the
  employees, validates reason, units left, prices from the saved rows, shares
  ≤ total, employees active and joined; writes salary entries, charges and
  lines in one transaction; idempotent on the request id.
- `employee_loan_outstanding` counts shortage charges; the repayment cap and
  the loan delete guard read it, so both cover the new kind.
- Trigger `daily_stock_counts_charged_guard` (before update/delete) as above.
- Read helper `get_stock_shortage_charges(p_club, p_from, p_to)` returning
  charged units and amounts per (date, product) with employee names, owner
  only, for the ledger.
- Indexes: lines `(club_id, stock_date, product_id)`, charges
  `(club_id, employee_id)`.
- Activity audit (183): a charge and its deletion are logged.
- No existing row changes; no financial RPC is replaced. Non-destructive.

## Architecture

- `src/lib/calculations/salaries.ts`: kind `shortage_charge`;
  `employeeLoans` → totals gain `shortagesCharged`; `outstanding` includes
  it; `calculateSalaries` ignores the kind for earned and paid.
- New `src/lib/calculations/shortageCharges.ts`: `chargeableUnits`,
  `splitShares` (equal split, whole UZS, remainder to the first),
  `shortageChargeStatus`, `recoveredByCharge` (FIFO), month totals.
- `POST /api/stock-shortage-charges`: auth with `getUser`, owner check, calls
  the RPC, queues the Telegram notice after the response. Deleting goes
  through the existing `/api/salaries` `delete_record`.
- `src/lib/supabase/shortageCharges.ts`: RPC call and ledger read, with a
  "unavailable before the migration" fallback (ledger shows no status).
- UI:
  - `StockAdjustmentsLedger`: status badge on shortage rows, "Charge to
    employee" on the Shortage card and per day, a "Not charged" filter chip,
    a fifth owner-only figure "Charged to staff" (amount, recovered below).
  - New `ShortageChargeSheet` beside the ledger (`Modal`, `Field`, `Select`,
    `CurrencyInput`, `Button`): summary, basis switch, people with shares,
    "left as the club's loss".
  - `WriteOffDetailsModal`: who is charged, how much, link to the employee
    (`employeeSalaryHref`), the "found later" hint.
  - Salaries: card line "Owes" with the loans/shortages split, history
    headline card renamed from "Loan left" to "Owes", a "Shortage" badge on
    the rows, entry sheet with products, units and a link to the write-off
    day; the record form's repayment kind reads "Debt repayment".
  - Owner Profit bar write-offs card: "Charged", "Recovered", "Still lost".
- Copy in en, ru, uz together. Skeletons updated for the ledger's new figure
  and the salary headline.

## Telegram

- Instant notice on a charge (Russian, emoji first on each line):

  ```text
  📦 Недостача бара на сотрудника · <филиал>: <имя>
  💰 Сумма: 1 250 000 UZS (по цене продажи)
  🧾 32 шт. · 8 товаров · 8 декабря
  📉 Должен за недостачи: 3 400 000 UZS
  ```

  and "🗑 Удалено: недостача на сотрудника" on deletion, as a reply to the
  first when it is in the same chat. Destination: the staff group (decision 3).
- Daily report: the "Списания и корректировки бара" image and caption gain
  one line for the report date, `👤 На сотрудников: X UZS (<имена>)`, and
  nothing when nothing was charged. Delivery stays idempotent; no new image.

## Tests

- `shortageCharges.test.ts`: split, chargeable units, status, FIFO recovery.
- `salaries.test.ts`: a charge changes owes and nothing else; repayment caps.
- `shortageChargesMigration.test.ts` on the replayed schema: owner only,
  over-charge refused, non-shortage refused, idempotent batch, stock edit
  guard, delete frees units, delete guard with repayments, append-only.
- Route test: auth, owner, notice once, retried id posts nothing.
- `StockAdjustmentsLedger.test.tsx`: status, filter, owner-only money.
- Telegram notice and daily caption tests.
- e2e: extend `STOCK-009` (charge a shortage, see it on the employee) and
  `SAL-010` (repay it).

## Module requirements

- `bar-write-offs.md`: WO-R05, R07, R16, R25, R26, R29, R31 changed; new
  requirements for charging, status, the stock edit guard.
- `salaries.md`: SAL-R04, R35, R38, R47, R49, R72 changed; new requirements
  for the shortage kind and the shared "owes" figure.
- `owner-profit.md`: OWN-R17 extended, new requirement for recovered/lost.
- `telegram-report.md`: TG-R29, TG-R33, TG-R40 extended.
- `inventory.md`, `database.md`, `domain-finance.md`: one section each.

## Slices

1. **Database and maths.** Migration, manifest, calculations, migration and
   unit tests. No UI; `main` works unchanged.
2. **Charge and see it.** API route, ledger status and sheet, details modal,
   employee card and history, repayment wording, instant Telegram notice,
   three locales, skeletons, e2e. Reviewer required (debts, salaries, RLS).
3. **Reports.** Owner Profit recovered/lost line, daily report line, the
   Reports → Write-offs tab status, docs.

## Risks and open questions

Decided by the owner, 10 December 2026:

1. **Price basis.** The owner chooses sale price or cost price on every
   charge (a switch in the sheet; sale price is preselected).
2. **Debt.** A debt in the same "owes" pot as loans, not a fine.
3. **Notice.** To the club's staff group (`staffChatId`, with the branch
   label, as fines go), falling back to the club group when none is set.

Still true:

4. Repayments in cash go to the owner, not back to the bar till (the loans
   rule of 7 December). Unchanged here.
5. Salary pages are open to every club member, so staff see each other's
   debt, as they already see loans.
6. December's 1 416 units sit on one day; the sheet must handle about a
   hundred lines in one save (one RPC call, summary instead of a long list).

## Not built

- "Take from salary now" per person in the charge sheet (a repayment from
  salary, capped at the salary balance, in the same save). Left out of slice
  2 to keep the save one RPC call; the owner records a debt repayment on
  Salaries instead.
- Remembering the last people chosen in the sheet.
