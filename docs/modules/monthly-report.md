# Monthly report: requirements

| | |
|---|---|
| Routes | `/monthly-report`, `?month=YYYY-MM` (read once on open) |
| Area and nav | Money. Sidebar item "Reports"; the "Month" tab of the Reports tab row (`SECTION_TABS.reports`). Command palette page `monthlyReport`. |
| Who | Feature `reports` (owners; admins and viewers by default). Read-only apart from the export download. |
| Code | `src/app/(dashboard)/monthly-report/` (`page.tsx`, `MonthlyReportPage.tsx`, `MonthlyReportSkeleton.tsx`, `loading.tsx`); `src/app/(dashboard)/reports/ReportsTabs.tsx`; `src/components/reports/ReportTotals.tsx`; `src/components/ExportButton.tsx`; `src/lib/sheetExport.ts`; `src/lib/useClubMoney.ts` (`useMonthlyReport`); `src/lib/usecases/clubMoney.ts` (`loadMonthlyReport`); `src/lib/calculations/monthlyReport.ts` (`buildMonthlyReport`), `dailyReport.ts` (over `clubMoney.ts`, `buildClubMoney`); `src/lib/supabase/financeReportSnapshot.ts`, `reserveMoves.ts`; `src/lib/detailLinks.ts` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

What the business month earned, day by day: the Game Club and the bar side by side, with month totals and a spreadsheet export.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R01 | `ReportsHeader` (as on Reports, REP-R01) titled "Monthly Report", the Reports tab row (Month active), the Reports actions Collect money, Register Expense and Exchange (`ReportsActions`, for who may use them; toast and silent reload after a save), then Export and a month picker on the right. | `MonthlyReportPage.tsx`, `../reports/ReportsHeader.tsx` | `e2e: NAV-001` |
| MR-R02 | Month totals as two groups via `ReportTotals`: "Game Club" with 4 cards (Game club collections, Debt Income, Game club expenses, Game club profit) and "Bar" with 6 cards (Bar Sales, Cost of Goods Sold, Bar Expenses, Bar profit, Inventory Purchases, Bar left for {month}) with the bar left note. The bar's figures go by the names every screen gives them (`bar.profit`, `bar.leftForPeriod` with the month's name; renamed from "Bar Cash Left" 14 Dec 2026, docs/plans/one-bar-use-case.md). A card may carry explanation lines under its figure (MR-R30, MR-R31), each its own link. | `ReportTotals.tsx` | `src/components/reports/ReportTotals.test.tsx` |
| MR-R03 | A day-by-day table (sticky header, sticky date column, min width 1460 px, scrolls sideways on phones): Date, Game club collections, Debt Income, Game club expenses, Game club profit, Bar Sales, Cost of Goods Sold, Bar Expenses, Bar profit, Inventory Purchases, Bar left (`bar.left`; the export's column too); then a Totals footer row. | `MonthlyReportPage.tsx` | gap |
| MR-R04 | One row per date with any cash entry, stock total, purchase, expense, new debt or bar reserve move; newest date first. Days with nothing get no row. | `buildMonthlyReport` in `calculations/monthlyReport.ts` | `src/lib/calculations/monthlyReport.test.ts`, `src/lib/usecases/agreement.test.ts` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R05 | Each row: manual income = `calculateManualIncome` of the day's entry; debt income = `sumDebtIncome` of the day's new debts (principal, not payments); all other columns from `calculateFinancialReportTotals` over that day's stock totals, purchases, expenses and bar reserve moves. | `calculations/monthlyReport.ts`, `dailyReport.ts`, `clubMoney.ts` | `src/lib/calculations/dailyReport.test.ts`, `src/lib/calculations/monthlyReport.test.ts` |
| MR-R06 | Month totals (cards and footer) are the month computed in one pass: `calculateFinancialReportTotals` once over all of the month's rows (each date's first cash entry, every new debt, stock total, purchase, expense and bar reserve move), each figure rounded to the tiyin once (decision D6, 14 Dec 2026), so they equal the Dashboard's and Reports' month. Each day row is rounded per day, so the column added up may differ from its total by a tiyin when costs carry fractions of a tiyin. The export's Totals row is a spreadsheet sum of its rows (it follows the sheet's filter, MR-R15) and can show that tiyin. | `buildMonthlyReport` in `calculations/monthlyReport.ts` | `src/lib/calculations/monthlyReport.test.ts`, `src/lib/calculations/agreement.test.ts` (D6: sub-tiyin bar costs, Monthly Report = Dashboard = Reports), `src/lib/usecases/agreement.test.ts`, `qa: REP-002` |
| MR-R07 | Game club expenses exclude bar-paid expenses; cost of goods is the saved bar cost, net of shortages charged to staff since migration 228; Bar profit = sales - cost of goods - bar expenses - bar shortages repaid from salary (purchases excluded), Game club profit likewise less its own shortages repaid from salary (`buildMonthlyReport(data, reserveMoves, shortageSalaryRows)`); Bar left subtracts purchases and net bar deposits into the reserve (156). Game Club and bar never added together. | `dailyReport.ts` | `src/lib/calculations/dailyReport.test.ts` |
| MR-R08 | Month Game club profit matches the owner profit snapshot for the same month. | `dailyReport.ts` | `qa: OWN-004` |
| MR-R09 | Table colours: debt income warning; expenses, cost and purchases danger; profit and cash left green when >= 0, red below. Card tones as in `ReportTotals`. | `MonthlyReportPage.tsx` | gap |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R10 | Default month is the club's business month (`useBusinessToday(...).slice(0, 7)`); the picker's max is the business month. | `MonthlyReportPage.tsx` | gap |
| MR-R11 | `?month=YYYY-MM` (validated by `yearMonthParam`) opens that month once, only if not after the business month; the picker does not write the URL back. | `MonthlyReportPage.tsx` | gap |
| MR-R12 | `useBusinessPeriod`: on a club switch or a business-month rollover a month left on the old current month follows; a picked month stays. | `useBusinessPeriod.ts` | `src/lib/businessPeriod.test.ts` |
| MR-R13 | Reports tabs open on this month cut at today (`rangeThrough(monthRange(month), businessToday)`): Day opens the range's last day, Collected and Reports views take the range. | `ReportsTabs.tsx`, `detailLinks.ts` | `e2e: NAV-001`, `src/lib/detailLinks.test.ts` |
| MR-R14 | Data: `useMonthlyReport` → `loadMonthlyReport(club, monthRange(month))`, which reads `loadFinanceReportRows(club, from, to, 'range')` (snapshot RPC with stock totals, table-read fallback) and `fetchReserveMoves(club, from, to)` together and builds the month with `buildMonthlyReport`; only the latest request lands. | `useClubMoney.ts`, `usecases/clubMoney.ts`, `financeReportSnapshot.ts` | `src/lib/supabase/financeReportSnapshot.test.ts`, `src/lib/usecases/clubMoney.test.ts`, `src/lib/useClubMoney.test.ts` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R15 | Export builds a workbook of the table as shown: file name `sheetFileName('monthly-report', from, to)`, one sheet titled "Monthly Report", period line "<Month year> · UZS", a date column, a Game Club band and a Bar band of money columns, profit and cash left signed, and a Totals row. | `MonthlyReportPage.tsx`, `sheetExport.ts` | `src/lib/sheetExport.test.ts` (builder) / gap (this sheet) |
| MR-R16 | Export amounts are rounded to two decimals; Export is disabled while loading or when the month has no rows. | `MonthlyReportPage.tsx` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R17 | Game club collections opens `reportsHref(monthRange(month), { category: 'income' })`. | `detailLinks.ts` | gap |
| MR-R18 | Debt Income opens `debtsHref(monthRange(month))`, the debts added in the month. | `detailLinks.ts` | gap |
| MR-R19 | Game club expenses and Bar Expenses open `reportsHref(month, { category: 'expense', source: 'game_club' })` and `source: 'bar'` respectively. | `detailLinks.ts` | gap |
| MR-R20 | Game club profit, Cost of Goods Sold and Bar profit open `financialAnalysisHref(month)`. | `detailLinks.ts` | gap |
| MR-R21 | Bar Sales, Inventory Purchases and Bar left for {month} open `moneyDetailsHref('bar', monthRange(month))`. | `detailLinks.ts` | gap |
| MR-R22 | A table row opens that day's daily report (`dailyReportHref(row.date)`) when the member may open `/daily-report`; otherwise rows are not tappable. | `MonthlyReportPage.tsx` | gap |
| MR-R23 | Every card link is set only when `canAccessPath` allows the target. | `MonthlyReportPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R24 | Only members with `reports` reach the page (`featureForPath('/monthly-report')`). | `permissions.ts` | `src/lib/permissions.test.ts` |
| MR-R25 | Every read is scoped to the selected `club_id`; RLS decides what rows return. | `financeReportSnapshot.ts` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MR-R26 | Loading: `MonthlyReportSkeleton` (4 + 6 metric cards over an 8 x 11 table), used by `loading.tsx`, the Suspense fallback and the in-page loading state. | `MonthlyReportSkeleton.tsx` | gap |
| MR-R27 | Load error: `LoadErrorAlert` with retry, no figures. Empty month: "No data for this month" state. | `MonthlyReportPage.tsx` | `qa: REP-007` |
| MR-R28 | Money via `formatCurrency` / `MetricMoney` with thousands separators; dates via `formatDate` in the app locale; month label via `formatYearMonth`. | `MonthlyReportPage.tsx` | gap |
| MR-R29 | The page fits 375 px with no page-level horizontal scroll (the table scrolls inside itself). | `MonthlyReportPage.tsx` | `e2e: UI-001` |
| MR-R30 | Cost of goods sold carries "Charged to staff (shortages)" −X when the month's bar shortages were charged to staff (`totals.barChargedToStaff`, Σ `charge_credit`, migration 228): shown only above 0, amounts only, opens the month's write-offs (`chargedToStaffHref`: `/write-offs` in the running business month, otherwise that period's write-offs on Reports for the owner, plain for anyone else) for a member who may open it (docs/plans/shortage-charge-bar-cost-credit.md). | `MonthlyReportPage.tsx`, `monthlyReport.ts` | `src/lib/calculations/monthlyReport.test.ts`, `src/components/reports/ReportTotals.test.tsx` |
| MR-R31 | Bar expenses and Game club expenses each carry "Repaid from salary (shortages) · no cash" with the month's shortages repaid from salary on that side (`barSalaryRepaidShortages`, `gameClubSalaryRepaidShortages`, DR-R34's rule): profit only, no cash; shown only above 0; opens `/salaries/history`. | `MonthlyReportPage.tsx`, `monthlyReport.ts` | `src/lib/calculations/monthlyReport.test.ts` |

## Links into this page

- Reports tab row (Month) from Reports, Collected and Daily report: `/monthly-report?month=<range end month>` (`reportsTabHref`).
- Command palette (plain `/monthly-report`).
- `monthlyReportHref` has no other caller.

## Test coverage gaps

1. Closed 2026-12-13: MR-R04 / R05 / R06 are unit tested in `monthlyReport.test.ts` (golden against the old page code; since D6 the totals against one pass over the month) and held to the Daily Report (each row) and the Dashboard and Reports (the month) in the two agreement tests.
2. MR-R17 to R23: e2e that each card and a table row open their targets, and are plain for a member without the target page.
3. MR-R15 / R16: unit test of the exported sheet's columns, bands and totals row.
4. MR-R10 / R11: e2e that `?month` opens that month and a future month is ignored.
5. MR-R25: e2e club switch on this page.
6. MR-R26 / R27: skeleton and load-error component tests.
