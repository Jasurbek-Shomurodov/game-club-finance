# System sanity checks: requirements

| | |
|---|---|
| Routes | `/test-checklist` (no query parameters) |
| Area and nav | Manage; no nav item. Opened from the command palette ("System sanity checks", search words "sanity checks diagnostic data") |
| Who | Owners only. The shell maps the path to the owner-only `team` feature (`featureForPath`), so other roles are sent to their default page; the server page itself redirects to `/dashboard` when the user owns no active club, and to `/login` without a session |
| Code | `src/app/(dashboard)/test-checklist/` (`TestChecklistPage.tsx` server component, `TestChecklistSkeleton.tsx`, `loading.tsx`, `page.tsx`); `src/lib/calculations/dailyReport.ts` (`calculateManualIncome`, `calculateFinancialReportTotals` over `clubMoney.ts`), `debt.ts` (`debtsWithInvalidBalance`); `src/lib/usecases/clubMoney.ts` (`loadDailyReport`, the Daily Report's own use case over `src/lib/supabase/financeReportSnapshot.ts` and `reserveMoves.ts`); `src/lib/supabase/dashboardBootstrap.ts`; `src/lib/commands.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Does today's data for this club add up: seven quick consistency checks an owner runs after entering the day's cash and closing stock.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R01 | Title "System sanity checks", then a line "{club} · business day {date}" naming the club and business date the checks ran for. | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R02 | A summary alert: success "All N checks passed" when every check passes, otherwise warning "P of N checks passed". | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R03 | A list labelled with the title holding one card per check, in this order: daily cash fields (or "Daily cash entry exists for today" when missing), no negative sold quantity, bar income, bar profit, net profit matches the daily report, debts, expenses. Each card: pass or fail icon, name, Passed/Failed badge, explanation, "Go to page" link. A failed card uses the danger tone. | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R04 | An info note at the bottom: the checks use today's data only; run them after entering daily cash and closing stock. | `TestChecklistPage.tsx` | gap |

### Checks and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R05 | Cash fields: today's daily cash entry exists and cash, terminal, card and PlayStation are all ≥ 0; explanation lists each, QR too on a day with the QR field (CASH-R71), and the total from `calculateManualIncome`. A day whose QR payments are not counted yet (CASH-R75) fails and says so. Missing entry fails with "cashMissingDetail". Link `/daily-cash`. | `TestChecklistPage.tsx`, `dailyReport.ts` | `e2e: SYS-001`, `src/lib/calculations/dailyReport.test.ts` |
| TCHK-R06 | Negative sold: no stock count row today has `sold_quantity < 0`; explanation gives the row count or the failing count. Link `/closing-stock`. | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R07 | Bar income: each row's `bar_income` equals `sold_quantity × sale_price` within 1 UZS. Link `/closing-stock`. | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R08 | Bar profit: each row's `bar_profit` equals `bar_income − bar_cost` within 1 UZS. Link `/closing-stock`. | `TestChecklistPage.tsx` | `e2e: SYS-001` |
| TCHK-R09 | Net profit: `calculateFinancialReportTotals` from today's table rows (read by the page itself, on purpose, to cross-check the report path) equals the daily report's own totals (`loadDailyReport`: its `loadFinanceReportRows(..., 'day')` rows and reserve moves, read together with the checklist's other reads; reserve moves never change profit), for game club profit and bar profit separately, within 1 UZS; explanation shows both pairs. Link `/daily-report`. | `TestChecklistPage.tsx`, `usecases/clubMoney.ts`, `dailyReport.ts` | `e2e: SYS-001`, `src/lib/calculations/dailyReport.test.ts`, `src/lib/usecases/clubMoney.test.ts` |
| TCHK-R10 | Debts: no debt of the club (all, paid ones included) has an invalid balance (`debtsWithInvalidBalance`). Link `/debts`. | `TestChecklistPage.tsx`, `debt.ts` | `e2e: SYS-001`, `src/lib/calculations/debt.test.ts` |
| TCHK-R11 | Expenses: no expense today has an amount ≤ 0. Link `/reports`. | `TestChecklistPage.tsx` | `e2e: SYS-001` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R12 | "Today" is the club's business date on the server (`serverTodayIso` with the club's `business_day_start_hour`); no picker. | `TestChecklistPage.tsx` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R13 | Each card's "Go to page" opens the plain page named in its row (`/daily-cash`, `/closing-stock`, `/daily-report`, `/debts`, `/reports`), without a date parameter. | `TestChecklistPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R14 | A viewer (or admin) opening `/test-checklist` lands on `/dashboard` and sees no checks; the command palette does not offer it to them. | `permissions.ts`, `DashboardShell.tsx`, `commands.ts` | `e2e: SYS-002` (viewer), `src/lib/commands.test.ts` |
| TCHK-R15 | Checks run for the selected club when the user owns it, otherwise the first active club they own (the club line says which). Every query filters by that `club_id` and runs with the user's own server client, so RLS applies. | `TestChecklistPage.tsx` | gap |
| TCHK-R16 | Multi-row reads use `fetchAllRows`, so more than 1,000 rows are never cut off. | `TestChecklistPage.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TCHK-R17 | Route placeholder `TestChecklistSkeleton`: club line, summary banner and one card per check. | `TestChecklistSkeleton.tsx`, `loading.tsx` | gap |
| TCHK-R18 | A failed query (the daily report's included) is never shown as a failed check: the page shows an `EmptyState` (load error title and description) with a Retry link to `/test-checklist`, and logs the error. | `TestChecklistPage.tsx` | gap |
| TCHK-R19 | Numbers use `formatNumber` with the currency label, the date `formatDateOnly` in the app locale; copy in en, ru, uz. | `TestChecklistPage.tsx` | `e2e: SYS-001` (amount text) |

## Links into this page

- Command palette entry "System sanity checks" (owners only). No page links here.

## Test coverage gaps

1. TCHK-R18 query error: e2e (or server component test) that fails one read and asserts the error state with Retry and no Passed/Failed badges.
2. A failing-day e2e: seed a negative expense or a stock row with wrong `bar_income`, assert the warning summary and the danger card for that check (only the all-pass path is tested today).
3. TCHK-R15 club choice: test an owner of club A with club B selected, asserting which club the line names.
4. TCHK-R12 business date before the start hour: unit test of the date used.
5. TCHK-R13 link targets, R04 note, R16 pagination, R17 skeleton shape.
