# Debts: requirements

| | |
|---|---|
| Routes | `/debts`, `/debts?from=YYYY-MM-DD&to=YYYY-MM-DD` (debts added in a range), `/debts?asOf=YYYY-MM-DD` (debts open at the end of a day), `/debts?search=<name>` |
| Area and nav | Money area (`system-design.md` §1). Its own sidebar item "Debts" and bottom bar item; no tab row |
| Who | Feature `debts` (`permissions.ts`): owners, admins and viewers by role default. Owners and admins add debts and accept payments (`canManageDebts`); viewers read only. Nobody edits or deletes |
| Code | `src/app/(dashboard)/debts/` (`DebtsPage.tsx`, `DebtsPeriodCard.tsx`, `DebtsSkeleton.tsx`), `src/lib/useDebts.ts`, `src/lib/usecases/debts.ts` (`loadDebts`, `loadDebtPaymentsAfter`, `loadDebtPaidDates`, `loadDebtPayments`), `src/lib/repositories/debts.ts` (every read of `new_debts` and `debt_payments`), `src/lib/calculations/debtsView.ts` (`buildDebtsView`, `debtsOpenAsOf`), `src/lib/calculations/debt.ts`, `src/lib/calculations/debtPeriod.ts` (`buildDebtsPeriodView`), `src/lib/validation/index.ts` (`getDebtDateIssue`, `validateDebtPayment`), `src/lib/supabase/debtPayments.ts`, `src/components/ExportButton.tsx`, `src/lib/sheetExport.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30`; reads through the debts repository and use case (slice 6 of `docs/plans/unified-repositories-use-cases.md`, no figure changed), `2026-12-13` |

## Purpose

Who owes the club money, how much is still outstanding, and the place to
record a new debt or a payment against one.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R01 | Page order: header (Export when there are debts, Add Debt for managers); the dated card when the URL asks for one; three summary cards; search; Outstanding list; Paid list (folded by default). | `DebtsPage.tsx` | `e2e: DEBT-001` |
| DEBT-R02 | Outstanding rows: avatar, name, status badge (unpaid / partial), an age badge once a debt is over 30 days old (`isOverdueDebtAge`, `OVERDUE_DEBT_DAYS`; exactly 30 days is not over, qa 2026-12-12), date with age and comment, "person total" when the person has several open debts, remaining amount, and "paid / amount" when something was paid. | `DebtsPage.tsx` | `e2e: DEBT-001` |
| DEBT-R03 | Paid rows: avatar, name, "written on" date, "paid on" date (latest payment, read only while the list is open), the original amount. | `DebtsPage.tsx` | gap |
| DEBT-R04 | Debt details modal: remaining as the hero with status, then date, amount, paid amount, age, person total (if several), recorded at, comment, and the payment list newest first. | `DebtsPage.tsx` | gap |
| DEBT-R05 | The payment modal shows the person and remaining amount, then the debt's earlier payments, then the form. | `DebtsPage.tsx` | `e2e: DEBT-001` |

### Append-only ledger

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R06 | Debts (`new_debts`) and payments (`debt_payments`) are append-only: the page offers no edit and no delete of a debt or a payment anywhere (list, details, payment modal), and sends no update or delete request. | `DebtsPage.tsx` | `e2e: DEBT-001`, `qa: DEBT-002` |
| DEBT-R07 | A payment is one insert into `debt_payments`; the database trigger updates the parent's `paid_amount`, `remaining_amount` and `status`. The page never writes the parent after a payment. | `DebtsPage.tsx` | `e2e: DEBT-001`, `qa: DEBT-001` |
| DEBT-R08 | A new debt is inserted with `paid_amount` 0 (default), `remaining_amount` = amount, `status` `unpaid`, category `other`, `created_by` = the user verified with `auth.getUser()`. | `DebtsPage.tsx` | `e2e: DEBT-001`, `src/lib/supabase/debtCreatedByMigration.test.ts` |
| DEBT-R09 | The "open on a day" view rebuilds each debt's balance from today's balance plus the payments dated after that day (`debtsOpenOn` over `debtsOpenAsOf`, the Dashboard's rule; the later payments through `loadDebtPaymentsAfter`); it never changes stored history. | `debtPeriod.ts`, `debtsView.ts`, `usecases/debts.ts` | `src/lib/calculations/debtPeriod.test.ts`, `src/lib/usecases/debts.golden.test.ts`, `qa: DEBT-007` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R10 | Summary cards are `summarizeDebts(all debts)`: Outstanding (what is owed on every debt not `paid`, never negative), Debtors (distinct people by `debtPersonKey`, case and spacing ignored) with the oldest open debt's age and the overdue count ("N over 30 days": debts over 30 days old, `isOverdueDebtAge`, the same rule as the row badge), Paid back (everything paid on open and paid debts). Search never changes them. All of them, both lists, person totals and ages come from one `buildDebtsView(all debts, { today })`. | `debtsView.ts`, `debt.ts` | `src/lib/calculations/debt.test.ts`, `src/lib/calculations/debtsView.test.ts`, `src/lib/usecases/debts.golden.test.ts`, `src/lib/usecases/agreement.test.ts`, `qa: DEBT-005` |
| DEBT-R11 | Remaining is `calculateRemainingDebt(amount, paid_amount)` (clamped at 0); status is `getDebtStatus`. | `debt.ts` | `src/lib/calculations/debt.test.ts` |
| DEBT-R12 | Person total is `openDebtsByPerson(unpaid)` keyed by `debtPersonKey` (`buildDebtsView`'s `personTotals`). | `debt.ts`, `debtsView.ts` | `src/lib/calculations/debt.test.ts` |
| DEBT-R13 | Age is `debtAgeDays(date, businessToday)`, whole days, never negative (`buildDebtsView`'s `oldestAgeDays` and `overdueCount` for the Debtors card). | `debt.ts`, `debtsView.ts` | `src/lib/calculations/debt.test.ts` |
| DEBT-R14 | A debt is outstanding until its status is `paid`; a fully paid debt moves from Outstanding to Paid. | `DebtsPage.tsx` | `qa: DEBT-004` |
| DEBT-R15 | Dated card: `?from&to` lists debts dated in the range, paid or not, newest first, with what each still owes now; its total is the principal added (`debtsAddedInRange`). `?asOf` lists debts open at the end of that day with what each owed then; its total is what was owed (`debtsOpenOn`). Both through `buildDebtsPeriodView`. | `debtPeriod.ts`, `DebtsPeriodCard.tsx` | `e2e: DEBT-007`, `src/lib/calculations/debtPeriod.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R16 | `debtsPeriodFilterFromParams`: a valid `asOf` wins over a range; a range needs both ends and is put in order; invalid dates mean the plain page. | `debtPeriod.ts`, `page.tsx` | `src/lib/calculations/debtPeriod.test.ts` |
| DEBT-R17 | `?search=<name>` and a debtor picked in the command palette (`usePageSearch('debts')`) open the page with the search set. | `DebtsPage.tsx` | gap |
| DEBT-R18 | Search box shows when there are more than 6 debts or a search is set; it filters both lists by name (case-insensitive) and shows "N / total" counts and the remaining sum of matches; no match shows an empty state. | `DebtsPage.tsx` | gap |
| DEBT-R19 | Outstanding sort chips (when more than 2 rows match): Newest (default), Largest remaining, Oldest (`sortOpenDebts`). | `DebtsPage.tsx`, `debt.ts` | `src/lib/calculations/debt.test.ts` |
| DEBT-R20 | Dates follow the club's business date (`useBusinessToday`); on rollover untouched form dates move forward, picked ones stay. | `DebtsPage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R21 | Add Debt (header, empty state, a row's "+" prefilled with that person, details footer, quick-add and command palette `useQuickAction('debt')`): person name (required, max 120), amount (required, > 0), date (DatePicker, max business today), required note (3 words). | `DebtsPage.tsx` | `e2e: DEBT-001` |
| DEBT-R22 | Accept payment (row button, details footer when something remains): amount (> 0, ≤ remaining, `validateDebtPayment`), method ("How did they pay?": a large picker with each method's icon, club-enabled methods, default `defaultPaymentMethod`, with a hint that the payment goes into that method's till money; the note placeholder asks who brought the money, not how), date (min the debt date, max business today, `getDebtDateIssue`), required note. | `DebtsPage.tsx`, `src/lib/validation/index.ts` | `e2e: DEBT-001`, `qa: DEBT-003`, `src/lib/validation/index.test.ts` |
| DEBT-R23 | Each submit carries a client id reused on retry; a duplicate id (23505) counts as saved. An overpayment refusal on a retry is checked with `debtPaymentIsRecorded` and treated as saved when the row exists. | `DebtsPage.tsx`, `src/lib/supabase/debtPayments.ts` | `src/lib/supabase/debtPayments.test.ts` |
| DEBT-R24 | Database refusals are shown in the form: closed day, exceeds remaining (then the balance and history reload), before the debt date, future date, short note (reopens the note guard), other save error (`classifyDebtPaymentInsertError`). | `DebtsPage.tsx`, `debt.ts` | `src/lib/calculations/debt.test.ts` |
| DEBT-R25 | A form opened in one club is refused ("club changed") if the club switches before submit; a club switch closes forms and drops cached payments. | `DebtsPage.tsx` | gap |
| DEBT-R26 | Export (anyone who can open the page, when there are debts) downloads `debts-<business date>.xlsx`: one row per debt, open first, with name, date, amount, paid, remaining, status, comment, and totals for the money columns. | `DebtsPage.tsx` | `e2e: DEBT-008` |
| DEBT-R27 | Saving a debt or a payment shows a toast, closes the form and reloads silently. | `DebtsPage.tsx` | `e2e: DEBT-001` |
| DEBT-R39 | While a name is typed in Add Debt, people who already have a debt and match it show under the field (`suggestDebtors`, up to 5): one entry per person by `debtPersonKey` with their latest spelling, matched across Cyrillic and Latin spelling (`debtorSearchKey`), word starts first, then people who still owe (with what they owe and how many debts are open), paid-off people last. Tapping one puts that name in the field so the debt joins the same person. Nothing shows for empty text or a name typed in full. When nobody matches and no debt has the typed name (`isNewDebtor`), a "New person" badge and a check-the-spelling hint show instead. | `debt.ts`, `DebtorSuggestions.tsx` | `src/lib/calculations/debt.test.ts` |
| DEBT-R40 | A debt or a payment dated in a month an owner closed (OWN-R68, migration 278) is refused: both forms say so at the date, and Save is off. A payment in an open month is taken as before also when its debt is of a closed month; only what the debt still owes changes. | `DebtsPage.tsx`, `src/lib/useClosedMonth.ts` | `src/lib/supabase/closeMonthMigration.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R28 | Outstanding card orders the list by Largest and scrolls to it; Debtors card orders by Oldest; a second tap restores Newest. Paid card opens (or folds) the Paid list. A card with nothing behind it is plain. | `DebtsPage.tsx` | gap |
| DEBT-R29 | Any debt row (outstanding, paid, dated card) opens its details modal. | `DebtsPage.tsx`, `DebtsPeriodCard.tsx` | gap |
| DEBT-R30 | A payment in the details modal opens `reportsHref(dayRange(date), { category: 'debt_payment' })`. | `DebtsPage.tsx` | gap |
| DEBT-R31 | The dated card's "Show all debts" opens `debtsHref()` (`/debts`). | `DebtsPeriodCard.tsx` | `e2e: DEBT-007` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R32 | Viewers see the lists, details and Export but no Add Debt, Accept payment or "+" buttons; RLS refuses a viewer's insert. | `DebtsPage.tsx` | `e2e: AUTH-003` |
| DEBT-R33 | Every read and insert is scoped to the selected `club_id`; reads use `fetchAllRows` so totals pass the 1,000-row cap. The reads are the debts repository's (`fetchDebts`, `fetchDebtPaymentsAfter`, `fetchDebtPaymentDates`, `fetchDebtPayments`) through `usecases/debts.ts`; the two inserts stay on the page. | `DebtsPage.tsx`, `src/lib/repositories/debts.ts` | `e2e: AUTH-002`, `src/lib/repositories/debts.test.ts` |

### Telegram and side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R34 | A saved debt or payment calls `announceActivity(clubId)` (activity audit notice, 183); the page sends no Telegram message itself. The payment notice puts the method on its own line (`💵 Получено: наличными`, `💳 Получено: картой`, `💳 Получено: через терминал`). A payment is Game Club money (debt collections in owner profit and Reports). | `DebtsPage.tsx`, `src/lib/telegram/activityNotification.ts` | `src/lib/telegram/activityNotification.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DEBT-R35 | Route loading and the Suspense fallback show `DebtsSkeleton` (with the dated card when the URL has a period); in-page loading the same; payments in a modal show a row skeleton. | `loading.tsx`, `page.tsx`, `DebtsSkeleton.tsx` | gap |
| DEBT-R36 | Load error shows a retry alert; a failed payment list shows a retry alert in the modal; the "open on" card shows its own loading and retry while later payments load. | `DebtsPage.tsx`, `DebtsPeriodCard.tsx` | gap |
| DEBT-R37 | No debts and no period: an empty card with Add Debt for managers. Dated card with nothing: "no debts added" or "no debts open". Details with no payments: an empty state. | `DebtsPage.tsx`, `DebtsPeriodCard.tsx` | gap |
| DEBT-R38 | Money uses `Money` / `formatCurrency` with thousands separators and UZS; inputs `CurrencyInput` + `parseCurrencyInput`; dates `formatDate` / `formatDateRange` / `formatDateShort` / `formatDateTime` in the app language; names are shown as typed in every language. | `DebtsPage.tsx` | `qa: DEBT-006` |

## Links into this page

- Sidebar and bottom bar item "Debts"; command palette page, "Add a debt" action and debtor search (`?search` via `usePageSearch`).
- Daily report Debt income → `debtsHref(day)` (`?from&to` of that day).
- Monthly report Debt income → `debtsHref(monthBounds)`.
- Dashboard Active debts → `/debts` for the current month, `debtsHref({ asOf: range.to })` for a past one.
- Edit history debt entries and assistant links → `/debts`; Test checklist → `/debts`.

## Test coverage gaps

1. DEBT-R22, DEBT-R24: no browser test for a refused payment (over the remainder, before the debt date). Add `e2e: DEBT-008` that tries 70 000 on 60 000 and expects no request, then a too-early date.
2. DEBT-R14, DEBT-R03: settling a debt. Extend `DEBT-001` to pay the rest and check it moves to Paid with its paid-on date.
3. DEBT-R28 to DEBT-R30: summary-card ordering, details modal and the payment link. Add an e2e that taps each and checks the order, the modal and the Reports URL.
4. DEBT-R25: club switch mid-form. Component test with a switched club id.
5. DEBT-R17, DEBT-R18: search from the URL and the palette. Add an e2e opening `/debts?search=E2E%20Alibek`.
6. DEBT-R34: activity notice. Unit test that a save calls `announceActivity` once.
7. DEBT-R35 to DEBT-R37: skeleton, error and empty states. Component tests with a mocked loader.
8. DEBT-R20: rollover of form dates. Component test with a mocked business day.
