# Salaries: requirements

| | |
|---|---|
| Routes | `/salaries` and `/salaries/employees` (Employees), `/salaries/operations` (Daily operations), `/salaries/history` (club-wide History), `/salaries/employees/<employeeId>` (one employee's history). No query parameters are read or written. |
| Area and nav | People. Sidebar item "Salaries"; tab row Employees, Daily operations, History (`SECTION_TABS.salaries` in `src/lib/navigation.ts`). The one-employee page has no tab row, only a back link. |
| Who | Every club member can open every salary route (`canAccessPath` returns true for `/salaries*`). Recording payments, bonuses, fines and absences needs the `salaries` feature (`canAccessFeature(role, featureAccess, 'salaries')`; owners always, admins and viewers only when granted on Team). Adding employees, changing salary, KPI, role or activation, and deleting anything is owner-only. |
| Code | `src/app/(dashboard)/salaries/` (`SalaryManager.tsx`, `EmployeesView.tsx`, `PayrollGlance.tsx`, `OperationsForms.tsx`, `EmployeeEditDialog.tsx`, `HistoryView.tsx`, `SalaryCalendar.tsx`, `SalariesSkeleton.tsx`, `shared.ts`), `src/app/api/salaries/route.ts` and `errors.ts`, `src/lib/calculations/salaries.ts`, `src/lib/calculations/salaryCalendar.ts`, `src/lib/supabase/salaries.ts`, `src/lib/telegram/salaryNotification.ts`, `src/lib/telegram/clubChat.ts` |
| Verified against | Commit `60ae5e7` plus the salary-advances change (migration 197), `2026-12-01` |

## Purpose

Who works here, what each person has earned and been paid, and what the club
still owes them; plus the one place to record payments, advances, bonuses, fines,
days not worked, and loans to employees with what they paid back.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R01 | Each tab has its own address (`/salaries/employees`, `/salaries/operations`, `/salaries/history`); `/salaries` shows Employees. Switching a tab swaps the view in place (data is reused, not refetched) and pushes the new path, so reload and Back land on the same tab. | `SalaryManager.tsx` (`VIEW_PATHS`, `changeView`) | `e2e: SAL-007`, `qa: SAL-007` |
| SAL-R02 | `/salaries/employees/<id>` is a page of its own: title is the employee's name, a status badge (upcoming / active / inactive) and "Deactivated from" or "Deactivates on" date in the header meta, a back link "Employees" to `/salaries/employees`, and no section tabs. | `SalaryManager.tsx` (`PageHeader`) | `e2e: SAL-007` |
| SAL-R03 | Employees and Daily operations show a three-card headline row: Active employees, Total due (or Advance), Salary cost this month. | `SalaryManager.tsx` | gap |
| SAL-R04 | History (club-wide or one employee) shows a five-card headline row: Total due (or Advance), Earned all time (with KPI total as trend line), Total paid, Bonuses, Fines. | `SalaryManager.tsx` | gap |
| SAL-R05 | Daily operations and History show a "How salary and KPI are calculated" disclosure with base, KPI, estimate and payment help. Employees does not. | `SalaryManager.tsx` | gap |
| SAL-R06 | Employees tab shows the Payroll glance above the cards: a chart card (this month earned, paid, KPI share; a base/KPI/bonus share bar; six months earned vs paid bars) beside a "Who is owed" donut. The glance is hidden when there is no history and nothing is owed. | `PayrollGlance.tsx` | gap |
| SAL-R07 | Employees tab shows one card per employee, sorted by name: active and upcoming staff in the grid, deactivated staff collapsed under a "Deactivated employees (n)" disclosure that also shows their total still due. Deleted (hidden) employees are not shown. | `EmployeesView.tsx` | `e2e: SAL-008` |
| SAL-R08 | An employee card shows: avatar, name, role (translated for Manager/Admin/Cleaner), status badge; rows Joined (or Starts on), daily/monthly rate, KPI %, KPI basis and pools, Deactivates on / Deactivated from when set, Earned this month, Paid this month. | `EmployeesView.tsx` (`EmployeeCard`) | `e2e: SAL-008`, `e2e: SAL-009` |
| SAL-R09 | The card shows a "Paid of earned" progress bar for this month when this month's earned pay is above zero (green at 100% or more). | `EmployeesView.tsx` | gap |
| SAL-R10 | The card's big figure is this business month's closing balance: what earlier months left (owed or advanced) carried into this month plus this month's earned minus paid. Labelled "Balance · <month>" (or "Advance · <month>" when negative, shown without sign). There is no separate earlier-months line: a leftover always moves into the next month (user's rule, 2 December 2026). | `EmployeesView.tsx` | `e2e: SAL-008` (labels only) |
| SAL-R11 | Daily operations shows the record form (payment, advance, bonus, fine, did not come) to salary editors, and beside it the employee setup form to owners only. | `OperationsForms.tsx` | `e2e: SAL-010` |
| SAL-R12 | History shows, in one card: the activity calendar with the rate history beside it (below it on narrow screens), the Transactions list for the chosen month or day, and the Monthly breakdown table. | `HistoryView.tsx` | `e2e: SAL-007` |
| SAL-R13 | Club-wide History covers every non-deleted employee and each row names its employee; one employee's history covers only them. | `HistoryView.tsx` (`employeePrefix`) | gap |
| SAL-R14 | The calendar shows Monday-first weeks of the month; each day shows base pay earned that day, KPI that day, and per-kind totals (payment, bonus, fine, absence) from `md` up; phones show marks only, and a selected day's amounts appear below the grid. A legend lists every mark. Days with a fine are tinted red; today is highlighted. | `SalaryCalendar.tsx`, `buildSalaryCalendar` | `src/lib/calculations/salaryCalendar.test.ts` |
| SAL-R15 | Rate history lists each rate newest first: effective date, active/inactive badge, salary type and amount, KPI % with basis and pools; deleted rates are dimmed and struck through with a Deleted badge, when, the delete reason and who deleted; a reason the database wrote itself (backdated change, deactivation date changed, replaced by activation) shows translated (`deleteReasonText`). Each card's details use the panel's full width, with only the delete button beside the date. | `HistoryView.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R16 | Every balance comes from `calculateSalaries({ employees, rates, entries, monthlyProfit, dailyIncome, throughDate: today })`: per employee per month base (daily rate, or monthly split over the month's days), KPI, bonus, fine, earned (= base + KPI + bonus - fine), paid and balance (= earned - paid). Absence days earn neither base nor KPI. Deleted entries and rates are excluded. | `src/lib/calculations/salaries.ts` | `src/lib/calculations/salaries.test.ts`, `src/lib/calculations/salaries.gaps.test.ts` |
| SAL-R17 | KPI follows the rate's basis and pools: `overall_profit` (earned cash of the ticked pools before withdrawals, adding back salary payments and investment expenses from those pools, minus the group's fixed pay, shared by group), `owner_profit` (percent of what the owner withdrew from the ticked pools that month), `game_club_income` (percent of each active day's Game Club income less discounts and corrections / mistakes (`discount`, `correction`; repairs are not subtracted, 207 and 211), Game Club pool only). Groups never net against each other; the game club and bar pools are never added unless both are ticked. | `calculateSalaries` | `src/lib/calculations/salaries.test.ts` |
| SAL-R18 | Profit inputs come from the `get_salary_profit_snapshot` RPC (`monthlyBalances`, `dailyGameClubIncome`), read for the club through the business date. | `src/lib/supabase/salaries.ts` (`loadSalaries`) | `src/lib/supabase/salaryQueries.test.ts` |
| SAL-R19 | Active employees = employees whose rate in force today (`rateInForce`) is active; the trend line counts upcoming staff (`employeeStatus` = upcoming). | `SalaryManager.tsx` | gap |
| SAL-R20 | Total due (Employees/Operations, club-wide History) = sum over employees whose displayed rate is active of `max(0, salaryBalance(months))`. Deactivated staff and one employee's advance never reduce it. | `SalaryManager.tsx` (`due`) | `qa: SAL-002` |
| SAL-R21 | On one employee's history, Total due = `salaryBalance` of that employee; a negative value is labelled Advance and shown unsigned. | `SalaryManager.tsx` (`dueValue`) | gap |
| SAL-R22 | Salary cost this month = this business month's `earned` from `combineSalaryMonths` over all shown employees; its trend line is that month's `paid`. | `SalaryManager.tsx` (`thisMonth`) | gap |
| SAL-R23 | History cards Earned, KPI, Paid, Bonuses, Fines = `salaryEarnings(historyMonths)` across all months (club-wide uses `combineSalaryMonths`). | `SalaryManager.tsx` | `src/lib/calculations/salaries.test.ts` (earnings split) |
| SAL-R24 | Card Earned / Paid this month use only the current business month row (`salaryEarnings([thisMonth])`). The month balance is that month's `closing` from `salaryRunningBalances(months)` (carriedIn = sum of earlier months' balances, closing = carriedIn + month balance, rounded to 0.01); for the current month it equals the all-time `salaryBalance(months)`. | `EmployeesView.tsx`, `src/lib/calculations/salaries.ts` (`salaryRunningBalances`) | `src/lib/calculations/salaries.test.ts` (leftovers carry) |
| SAL-R25 | Paid by source (card's balance modal) = `salaryPaymentsBySource` of this month's live payments through today, split Game Club / Bar; each share is a percent of this month's paid. | `SalaryManager.tsx` (`paidBySource`), `EmployeesView.tsx` | `src/lib/calculations/salaries.test.ts` (payments by source) |
| SAL-R26 | Payroll glance: six months earned vs paid from `monthlyPairs(recentYearMonths(month, 6))` over `combineSalaryMonths`; KPI share = this month KPI / earned (dash when nothing earned); "Who is owed" donut = each active employee's `max(0, salaryBalance)`, small slices grouped as Other (`toDonutSlices`). | `PayrollGlance.tsx` | gap |
| SAL-R27 | Calendar day earned = `dailyBasePay` summed over the shown staff (a raise shows from its effective date; nothing before joining, while inactive or on an absent day); day KPI from each month's `kpiByDay`. | `HistoryView.tsx` | `src/lib/calculations/salaries.test.ts` (dailyBasePay, KPI by day) |
| SAL-R28 | Transactions list shows KPI rows first (KPI is earned, not recorded): one per employee with KPI that month or day, with rate and basis on a chosen day. KPI rows are hidden when a kind filter is on. | `HistoryView.tsx` (`kpiRows`) | gap |
| SAL-R29 | Monthly breakdown table: newest month first, columns Month, Base, KPI, Bonus, Fine, Payment, Balance (signed). On one employee's history it is the closing balance from `salaryRunningBalances`, so each month includes what earlier months left; on the club-wide history it stays each month's own net movement, because staff balances (and deactivated staff) do not net off against Total due. | `HistoryView.tsx` | gap |
| SAL-R30 | After a payment or deletion of an entry, only entries are reloaded and `applySalaryPaymentChanges` updates the loaded profit so KPI matches a full reload; rate and employee changes reload everything. | `SalaryManager.tsx` (`reloadEntries`) | `src/lib/calculations/salaries.test.ts` (applying salary payment changes) |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R31 | "Today" is the club's business date (`useBusinessToday(businessDayStartHour)`); "this month" is its `yyyy-MM`. On a business-day rollover, form dates still on the old day move to the new day and balances reload silently. | `SalaryManager.tsx` (`useBusinessRollover`) | gap |
| SAL-R32 | Entries are read only through the business date (`lte('date', throughDate)`); future-dated entries never count. | `src/lib/supabase/salaries.ts` | `src/lib/supabase/salaryQueries.test.ts` |
| SAL-R33 | The calendar opens on the business month, steps back without limit and cannot step past the business month. Changing month clears the selected day. | `HistoryView.tsx`, `SalaryCalendar.tsx` | gap |
| SAL-R34 | Tapping a day narrows Transactions to that day (tap again to clear); a "Whole month" button clears it. Without a day, Transactions show the calendar month. | `HistoryView.tsx` | gap |
| SAL-R35 | On History, tapping Total paid, Bonuses, Fines or Loan left (SAL-R72) narrows Transactions to that kind (selected ring; tap again clears; Total paid keeps everything that counts as salary paid, so loans are out and repayments taken from salary are in) and scrolls to Transactions; tapping Earned clears the kind filter. The filter is page state, not a URL parameter. | `SalaryManager.tsx` (`showTransactions`) | gap |
| SAL-R36 | Tapping a Monthly breakdown row moves the calendar to that month, clears the day and scrolls to Transactions. | `HistoryView.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R37 | Every write is `POST /api/salaries` with `clubId`, `employeeId` and an `action`; the browser read cache is cleared (`mutateFinanceRequest`). The route validates with `auth.getUser()` and calls an RPC that checks club access in the database. | `shared.ts` (`postSalary`), `src/app/api/salaries/route.ts` | `src/app/api/salaries/route.test.ts`, `qa: SAL-005` |
| SAL-R38 | Record form: kind (payment, advance, bonus, fine, did not come, loan, loan repayment; two per row on phones, four on wider screens) with a hint per kind; employee select lists only staff who have joined by today; the selected employee's balance (or Advance) shows as a tile; amount (whole UZS, `CurrencyInput`), date (`DatePicker`, min joining date, max today), comment (max 1000). Payment, advance and loan add method (club's enabled subset) and source (Game Club / Bar). Loan and loan repayment show the employee's "Loan left" tile instead of the balance; a repayment adds "How it is paid back" (SAL-R71). An advance shows "Balance after: <Advance or Balance> <amount>" under the amount once one is typed (`salaryBalanceAfterPayment`). Did not come has no amount. | `OperationsForms.tsx` | `e2e: SAL-010` |
| SAL-R39 | Record validation: amount must be finite, above 0 and below 10^14; a payment cannot exceed `maxSalaryPayment` (the balance, never below zero); an advance and a loan have no balance cap; a loan repayment is capped as in SAL-R71. Action `record_entry` calls `record_salary_entry_with_status` (falls back to `record_salary_entry` before migration 077); with kind `advance` it calls `record_salary_advance_with_status` (migration 197) and, when that function is missing, returns `ADVANCE_UNAVAILABLE` without recording anything; kinds `loan` and `loan_repayment` call the RPCs of SAL-R70 and SAL-R71. | `SalaryManager.tsx` (`save`), route `record_entry` | `src/app/api/salaries/route.test.ts`, `src/lib/supabase/salaryAdvancesMigration.test.ts`, `qa: SAL-001`, `qa: SAL-003` |
| SAL-R40 | Each record form carries a request id; a retried id is idempotent and does not notify twice. After success the amount and comment clear and a new id is made; employee, kind and date stay. | `SalaryManager.tsx`, route | `src/app/api/salaries/route.test.ts` |
| SAL-R41 | A salary payment, advance or loan also writes a linked salary expense (category `salary`) from the chosen method and source; the RPC refuses a collected day (`DAY_COLLECTED`), a method without enough money (`INSUFFICIENT_BALANCE`), a disabled method, and a second absence on the same day (`ALREADY_ABSENT`). | route, `errors.ts`, RPC | `qa: SAL-001`, `src/lib/supabase/salaryAdvancesMigration.test.ts` (advance) |
| SAL-R42 | Owner setup form with four modes: Add employee (name max 120, role select, start date, salary type and amount, KPI % and basis and pools, Active), Change salary, Change KPI, Edit employee. Change modes need an employee and apply from today. KPI is 0 to 100 and accepts "12,5"; at least one pool must be ticked; Game Club income locks pools to Game Club. The Add draft survives switching modes. | `OperationsForms.tsx`, `SalaryManager.tsx` | `e2e: SAL-010` |
| SAL-R43 | Setup writes: `save_employee` (`save_salary_employee`), `change_term` with kind `salary` or `kpi` (`change_salary_term`). | route | `src/app/api/salaries/route.test.ts` |
| SAL-R44 | Card pencil (owner) opens "Edit employee" with role, salary type and amount, KPI % / basis / pools, and a start date (from joining date to today); Save is disabled until something changes. Only changed parts are sent, one after another (`change_role`, then `change_term` salary, then `change_term` kpi); a partly saved edit keeps what landed and a retry sends only the rest. A backdated date is sent only when it differs from today. | `EmployeeEditDialog.tsx`, `SalaryManager.tsx` (`saveEmployeeEdit`) | `e2e: SAL-009`, `src/app/(dashboard)/salaries/EmployeeEditDialog.test.ts` |
| SAL-R45 | Deactivate (owner) opens a dialog with a date (min `earliestDeactivationDate`, default the scheduled date or today) and hints when backdated or when it cancels later salary changes; a future date schedules it. Activate opens a dialog with a date from `earliestActivationDate` to today. Both call `set_active` (`deactivate_salary_employee` / `activate_salary_employee`). | `SalaryManager.tsx` | `e2e: SAL-008`, `qa: SAL-002` |
| SAL-R46 | Delete employee (owner, only on an inactive card) asks for a reason (required, max 500) and warns with the unpaid balance when above zero, or with the advance not yet worked off when below zero; calls `delete_employee` (`delete_salary_employee`, hides the employee but keeps them in KPI). | `EmployeesView.tsx`, `SalaryManager.tsx` | `e2e: SAL-008` |
| SAL-R47 | Delete a payment, bonus, fine, absence, loan, loan repayment or rate (owner) from History: trash button or the details sheet, with a required reason; calls `delete_record` (`delete_salary_record`, falls back to the reasonless form before migration 089). The last live rate cannot be deleted (`canDeleteSalaryRate`; "last rate" help shown). Deleted rows stay visible, dimmed, with reason, who and when. | `HistoryView.tsx`, route | `src/app/api/salaries/route.test.ts` |
| SAL-R48 | API errors map to stable codes and translated messages (`useSalaryText().writeErrorMessage`); database text is never shown. | `shared.ts`, `errors.ts` | `src/app/api/salaries/route.test.ts` |

### Telegram side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R49 | After a successful write the route queues one Telegram notice (`after()`, best effort; a Telegram failure never fails the save). Events: employee added/updated, salary/KPI/role changed, activated, deactivated, payment, advance ("💸 Аванс", club group, with source and method like a payment), bonus, fine, absence, loan ("🤝 Заём сотруднику", club group, with source and method), loan repayment ("↩️ Возврат займа" with "удержано из зарплаты" or "передано владельцу", club group), entry deleted (an advance's deletion reads "Удалён аванс", a loan's "Удалён заём", a repayment's "Удалён возврат займа"), rate deleted, employee deleted. Nothing is sent when the RPC fails or a retried entry wrote nothing. | `route.ts` (`notify`), `salaryNotification.ts` | `src/app/api/salaries/route.test.ts`, `src/lib/telegram/salaryNotification.test.ts` |
| SAL-R50 | Bonuses, fines and their deletions go to the club's staff group (`TELEGRAM_<TARGET>_STAFF_CHAT_ID`) when set, with the branch label (showcase `branch` in ru, else the club name) after the title; without a staff group they go to the club group. Everything else goes to the club group. | `route.ts` (`noticeChat`, `branchLabel`), `clubChat.ts` | `src/app/api/salaries/route.test.ts` (with a staff group), `src/lib/telegram/clubChat.test.ts` |
| SAL-R51 | The route stores where each entry or rate was announced (`set_salary_record_telegram_message`); a deletion notice replies to it only when the stored chat is the chat the notice goes to. | `route.ts` (`rememberMessage`, `messageToReplyToIn`) | `src/app/api/salaries/route.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R52 | Active employees card links to `/salaries/employees` on Operations; it is plain on Employees. | `SalaryManager.tsx` | gap |
| SAL-R53 | Total due links to `/salaries/history` on Employees and to `/salaries/employees` on Operations; Salary cost this month links to `/salaries/history`. On History, Total due is plain. | `SalaryManager.tsx` | gap |
| SAL-R54 | Card "History" button opens `employeeSalaryHref(id)` (`/salaries/employees/<id>`). | `EmployeesView.tsx` | `e2e: SAL-007` |
| SAL-R55 | Tapping the card's balance row opens the balance modal: explanation (owed, advance or settled, by all-time balance), Paid out by source (Game Club, Bar, with share bars), and "How the balance is calculated" (base, KPI, bonuses, fines, earned this month, minus paid this month with an "Of which advances" sub-line when this month's live advances (`salaryAdvancesPaid`) are above zero, then the month balance; when earlier months left something, a first row "Carried over from earlier months" (signed) and the month balance includes it). | `EmployeesView.tsx` | gap |
| SAL-R56 | A "Who is owed" donut slice opens that employee's page (`employeeSalaryHref`). | `PayrollGlance.tsx` | gap |
| SAL-R57 | On club-wide History the employee name in a KPI row links to that employee's page. | `HistoryView.tsx` (`employeeLink`) | gap |
| SAL-R58 | Tapping a transaction opens a details sheet: kind (an advance is titled and labelled Advance, a loan Loan), employee, date, amount, method, source, how a loan repayment was paid back, comment, recorded at, deleted at, reason, deleted by; "Open the employee" (`employeeSalaryHref`); for a live payment or advance "Open in Reports" (`reportsHref(dayRange(date), { category: 'expense:salary', source })`); Delete for owners. | `HistoryView.tsx` | `e2e: SAL-010` |
| SAL-R59 | Empty Employees state offers owners "Add employee" linking to `/salaries/operations`. | `EmployeesView.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R60 | Every read is scoped to the selected `club_id` (`salary_employees`, `salary_rates`, `salary_entries`, profit RPC); RLS lets any member of the club read them (migrations 061, 081). Switching club remounts the page and resets all local state. | `src/lib/supabase/salaries.ts`, `SalaryManager.tsx` (`key`) | `src/lib/supabase/salaryQueries.test.ts`, `e2e: AUTH-002` |
| SAL-R61 | Without the `salaries` feature the page is read-only with the "View only" note; no record form is shown. | `SalaryManager.tsx` (`canEdit`) | `qa: AUTH-003` |
| SAL-R62 | A salary editor who is not an owner sees the owner-only setup note on Operations, the record form only, and no pencil, Deactivate/Activate, Delete or trash buttons. The database refuses owner-only actions (`OWNER_ONLY`). | `SalaryManager.tsx`, `EmployeesView.tsx`, `HistoryView.tsx` | `qa: SAL-008`, `src/app/api/salaries/route.test.ts` (owner-only code) |
| SAL-R63 | The route rejects anonymous callers (401) and malformed bodies (400); a club the caller cannot write returns 403 from the RPC. | `route.ts` | `src/app/api/salaries/route.test.ts`, `qa: SAL-005` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R64 | Route loading and club loading show `SalariesSkeleton` for the view (3 cards + glance + card grid; 3 cards + help + two forms; 5 cards + help + history body; the sixth, Loan left, card appears only after load when something was lent); in-page loading shows card skeletons, `PayrollGlanceSkeleton`, `EmployeeCardGridSkeleton` and `SalaryHistoryBodySkeleton`. | `SalariesSkeleton.tsx`, `loading.tsx` files | gap |
| SAL-R65 | No club selected: empty state "no club". No employees: empty state on Employees and in the record form. Unknown employee id: "Employee not found". No transactions or no rates: compact empty states. | `SalaryManager.tsx`, `EmployeesView.tsx`, `HistoryView.tsx`, `OperationsForms.tsx` | gap |
| SAL-R66 | A failed load shows a retry alert; headline cards, glance and lists are hidden (unknown, not zero) and forms are disabled. A failed entries-only refresh after a successful write falls back to a silent full reload. | `SalaryManager.tsx` | gap |
| SAL-R67 | Money shows with thousands separators and "UZS" (`formatCurrency`); inputs use `formatCurrencyInput` / `parseCurrencyInput`; KPI percent uses `formatDecimalInput` / `parseDecimalInput` and shows up to two decimals (`formatPercentShare`). Dates use `formatDateOnly`, months `formatYearMonth`, timestamps `formatDateTime`, in the app language. Advances show unsigned with the Advance label. | all view files | `e2e: SAL-009`, `e2e: SAL-010` |
| SAL-R68 | All copy exists in en, ru and uz (`salaries`, `glance.payroll`). | `src/messages/*.json` | gap |

### Advances

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R69 | Advance: a payment allowed above the balance, stored as a `payment` entry marked `is_advance` (migration 197; set only at insert by `record_salary_advance_with_status`, never changed later). It counts as paid exactly like a payment (no KPI or formula change), is labelled Advance in History rows, the details sheet and deletion labels (the Paid filter still includes it), is offset by later earnings and carries across months through the all-time balance (`salaryAdvanceOutstanding`). A request id already used for a plain payment is refused (`REQUEST_CONFLICT`). | `src/lib/calculations/salaries.ts` (`isSalaryAdvance`, `salaryAdvanceOutstanding`, `salaryAdvancesPaid`), `HistoryView.tsx`, `shared.ts` (`entryKindLabel`), route `record_entry` | `src/lib/calculations/salaries.test.ts` (salary advances), `src/lib/supabase/salaryAdvancesMigration.test.ts`, `src/app/api/salaries/route.test.ts` (advances), `e2e: SAL-010` |

### Employee loans

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SAL-R70 | Loan: money lent to an employee from the till, stored as a `payment` entry marked `is_loan` (migration 209; set only at insert by `record_employee_loan_with_status`, never changed later, never together with `is_advance`) with the same linked `salary` expense, checks and deletion as a payment, so the cash leaves the chosen source and method. It is not salary: it is left out of salary paid, the balance, the payment split by source, the advances and the calendar's day figures, and it changes nobody's KPI (the linked expense is added back like any salary payment). Before 209 the route answers `LOAN_UNAVAILABLE` and records nothing; a request id used for another entry is refused (`REQUEST_CONFLICT`). | `src/lib/calculations/salaries.ts` (`isEmployeeLoan`, `countsAsSalaryPaid`), `salaryCalendar.ts`, route `record_entry`, migration 209 | `src/lib/calculations/salaries.test.ts` (employee loans), `src/lib/supabase/employeeLoansMigration.test.ts`, `src/app/api/salaries/route.test.ts` (employee loans), `e2e: SAL-010` |
| SAL-R71 | Loan repayment: an entry of kind `loan_repayment` with no expense and no method, written only by `record_employee_loan_repayment_with_status` (salaries feature, date from the first live loan (and the joining date) through today, idempotent on the request id). `loan_repaid_from` is `salary` (counts as salary paid and lowers the balance, no cash moves) or `owner` (only lowers the loan). No cash returns to the till. The amount is at most the loan left (form message, and `LOAN_REPAYMENT_TOO_LARGE` from the database); taken from salary, the form also caps it at the salary owed (`maxSalaryPayment`). | `SalaryManager.tsx` (`save`), `OperationsForms.tsx`, route, migration 209 | `src/lib/supabase/employeeLoansMigration.test.ts`, `src/app/api/salaries/route.test.ts`, `src/lib/calculations/salaries.test.ts`, `e2e: SAL-010` |
| SAL-R72 | Loan left = live loans less live repayments, per employee through today (`employeeLoans`). It shows as a "Loan left" line on the employee's card when above zero (a link to the employee's page), and as a sixth headline card on History (one employee's, or all shown employees' on the club-wide history) once anything was lent, with "Lent in total"; tapping the card narrows Transactions to loans and repayments. Loans and repayments are listed in Transactions with their own labels and colours (a loan with a minus, a repayment with a plus and how it was paid back). | `src/lib/calculations/salaries.ts` (`employeeLoans`), `EmployeesView.tsx`, `SalaryManager.tsx`, `HistoryView.tsx` | `src/lib/calculations/salaries.test.ts`, `e2e: SAL-010` |
| SAL-R73 | A loan cannot be deleted while that would leave the employee's repayments above the loans left (`LOAN_HAS_REPAYMENTS`); the repayments are deleted first. A repayment keeps its kind and source after insert. An employee who still owes on a loan cannot be deleted (`EMPLOYEE_HAS_LOAN`). The balance modal shows "Of which taken from salary for a loan" under Paid when this month has such repayments, since the split by source counts cash payments only. | migration 209 (`guard_salary_loan_delete`, `mark_salary_loan`), `errors.ts` | `src/lib/supabase/employeeLoansMigration.test.ts`, `src/app/api/salaries/route.test.ts` |

## Links into this page

- Sidebar "Salaries" and the command palette (`/salaries`, `/salaries/operations`, `/salaries/history`) for every member.
- Owner Profit, Cash shortages: employee name and "open employee" use `employeeSalaryHref(employee_id)`.
- Team edit history (`/history`, `src/lib/entryHistory.ts`): salary employee and salary entry rows open `employeeSalaryHref(id)`, or `/salaries` without an id (rate rows have no target).
- Reports does not link back here: a salary expense in Reports has no link to the employee (this page links to Reports through "Open in Reports", SAL-R58).

## Test coverage gaps

1. SAL-R20, SAL-R21: no automated test that Total due excludes deactivated staff and treats one employee's negative balance as Advance. Add an e2e that deactivates an employee with a balance and checks the Total due card drops, and a unit test for the due sum (extract it to `src/lib/calculations/salaries.ts`).
2. SAL-R10, SAL-R55: the card's month balance and balance modal have only label checks. Add an e2e with entries in last month and this month that checks the carried-over row and that the month balance includes it.
3. SAL-R41: the payment's linked expense and the `DAY_COLLECTED` / `INSUFFICIENT_BALANCE` refusals are only in the manual catalog. Add an e2e that records a payment and finds the salary expense in `/reports`, and one that pays on a collected day and sees the translated error.
4. SAL-R62: non-owner salary editor UI has no browser test. Add an e2e as an admin granted `salaries` that sees the record form but no pencil, Deactivate or Delete, and gets `OWNER_ONLY` from a direct `delete_record`.
5. SAL-R61: viewer read-only state is not in e2e `AUTH-003`. Extend it to open `/salaries/operations` as a viewer.
6. SAL-R35, SAL-R34, SAL-R36, SAL-R33: History filters (kind cards, calendar day, month row, month limit). Add an e2e on `/salaries/history`.
7. SAL-R31: business-day rollover of form dates. Add a unit test around `useBusinessRollover` with the salary form state, or an e2e with a mocked clock.
8. SAL-R22, SAL-R26, SAL-R56: headline "Salary cost this month" and Payroll glance figures and donut link. Add an e2e checking the glance numbers against a seeded month and that a slice opens the employee page.
9. SAL-R64, SAL-R65, SAL-R66: skeleton, empty and error states. Add component tests rendering each view with `loading`, empty data and `loadError`.
10. SAL-R52, SAL-R53, SAL-R57, SAL-R59: headline links and empty-state link. Add an e2e asserting each `href`.
11. SAL-R68: add a message-shape test for the `salaries` and `glance.payroll` namespaces across the three locales.
