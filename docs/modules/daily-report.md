# Daily report: requirements

| | |
|---|---|
| Routes | `/daily-report`, `?date=YYYY-MM-DD` (read once on open) |
| Area and nav | Money. Sidebar item "Reports"; the "Day" tab of the Reports tab row (`SECTION_TABS.reports` in `navigation.ts`: closeout, write-offs, collected, day, month). Command palette page `dailyReport`. |
| Who | Feature `reports` (owners; admins and viewers by default). Read-only page. |
| Code | `src/app/(dashboard)/daily-report/` (`page.tsx`, `DailyReportPage.tsx`, `DailyReportSkeleton.tsx`, `loading.tsx`); `src/app/(dashboard)/reports/ReportsTabs.tsx`; `src/components/reports/ReportTotals.tsx`; `src/components/financial-analysis/PaymentDetails.tsx`; `src/lib/useClubMoney.ts` (`useDailyReport`); `src/lib/usecases/clubMoney.ts` (`loadDailyReport`); `src/lib/calculations/dailyReportView.ts` (`buildDailyReport`), `dailyReport.ts` (over `clubMoney.ts`, `buildClubMoney`); `src/lib/supabase/financeReportSnapshot.ts`, `reserveMoves.ts`; `src/lib/detailLinks.ts` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

What one business day earned: the Game Club's income, expenses and profit beside the bar's sales, costs, profit and cash left, with the records behind them.

Note: `docs/plans/daily-report-payment-methods.md` is about the Telegram daily report image, not this page; this page has no per-method money section.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R01 | `ReportsHeader` (as on Reports, REP-R01) titled "Daily Report", the Reports tab row (Day active), the Reports actions Collect money, Register Expense and Exchange (`ReportsActions`, for who may use them; toast and silent reload after a save) and a date picker as the period. | `DailyReportPage.tsx`, `../reports/ReportsHeader.tsx` | `e2e: NAV-001`, `e2e: DEBT-007` |
| DR-R02 | Totals as two labelled groups via `ReportTotals`: "Game Club" with 4 cards (Game Club Income, which is the daily cash entry only; Debt Income; Game club expenses; Game club profit) and "Bar" with 6 cards (Bar sales, Cost of goods sold, Bar expenses, Bar profit, Inventory purchases, Bar left for {day}) and a note on how bar left is counted. The bar's figures go by the names every screen gives them (`bar.profit`, `bar.leftForPeriod` with the day named by `formatPeriodName`; renamed from "Bar cash left" 14 Dec 2026, docs/plans/one-bar-use-case.md). A card may carry explanation lines under its figure (DR-R33, DR-R34): `MetricCard` `rows`, where the card's own link moves to its head so no link holds another. | `ReportTotals.tsx` | `src/components/reports/ReportTotals.test.tsx` |
| DR-R03 | Cash entry card (only when the day has an entry): one tile per method with money above zero (cash, terminal, QR code, card, PlayStation) and the entry's comment under them. | `DailyReportPage.tsx` | gap |
| DR-R04 | Stock summary table (only when the day has stock counts): product (sticky), sold, bar sales, cost of goods sold, gross profit; a totals footer; cards on phones. Cost of goods sold is each row's saved `bar_cost`, which since migration 228 is net of what shortages charged to staff took off it (`charge_credit`, DR-R33). | `DailyReportPage.tsx` | gap |
| DR-R05 | Expenses list (only when the day has expenses): category icon (bar or expense tone), category label and comment, amount; then two total lines, Game Club expenses and Bar expenses, never one combined total. | `DailyReportPage.tsx` | gap |
| DR-R35 | Each row of the stock summary table (DR-R04) starts with the product's picture (`ProductImage`, 32px): the photo an owner uploaded for its name (PROD-R37), else its photo from the picture library (`src/lib/productImages.ts`, looked up by name), or a drawn neutral tile of the product's kind, picked from its name alone (the day's snapshot carries no category). Added 24 Dec 2026. | `DailyReportPage.tsx`, `src/components/bar/ProductNameCell.tsx` | `src/components/bar/ProductNameCell.test.tsx` (the cell); page gap |
| DR-R36 | The stock table names each product in the app's language, or by its main name where that one is empty (PROD-R39). The names come in a read of their own beside the report (`fetchProductLanguageNames`, archived products included); until it lands, or if it fails, the main names show. Figures, order and the report's own read are unchanged. Added 25 Dec 2026. | `DailyReportPage.tsx`, `src/lib/supabase/products.ts`, `src/components/bar/ProductNameCell.tsx` | `src/lib/supabase/products.test.ts`, `src/components/bar/ProductNameCell.test.tsx`; gap (page) |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R06 | Game Club Income (the manual-income card) = `calculateManualIncome(cashEntry)` (cash + terminal + QR + card + PlayStation), 0 without an entry. | `calculations/dailyReport.ts` | `src/lib/calculations/dailyReport.test.ts` |
| DR-R07 | Debt income = `sumDebtIncome` of the day's new debt rows: principal of debts added, not debt payments. | `dailyReport.ts` | `src/lib/calculations/dailyReport.test.ts`, `e2e: DEBT-007` |
| DR-R08 | Every other card comes from one `calculateFinancialReportTotals` call (in `buildDailyReport`): Game Club expenses (expenses not paid by the bar), Game Club profit (income + debt income - Game Club expenses), Bar sales, Cost of goods sold (`barCost`, the saved bar cost, net of shortages charged to staff since 228), Bar expenses (`payment_source = 'bar'`), Bar profit (sales - cost - bar expenses - bar shortages repaid from salary; purchases excluded; Game Club profit also less its own shortages repaid from salary, DR-R34), Inventory purchases (`stockPurchaseCost`), Bar cash left (`calculateBarMoneyLeft`, counts purchases and the day's bar reserve moves). | `dailyReportView.ts`, `dailyReport.ts`, `clubMoney.ts` | `src/lib/calculations/dailyReport.test.ts`, `src/lib/calculations/dailyReportView.test.ts`, `qa: REP-001` |
| DR-R09 | The Game Club and the bar are never added together; accounting profit (Bar profit) and bar left are separate figures. | `dailyReport.ts`, `ReportTotals.tsx` | `src/lib/calculations/dailyReport.test.ts` |
| DR-R10 | Stock table rows show each count's `sold_quantity`, `bar_income`, `bar_cost`, `bar_profit`; the footer shows `barUnitsSold`, `barSales`, `barCost`, `barGrossProfit` from the same totals. | `DailyReportPage.tsx` | `src/lib/calculations/dailyReport.test.ts` |
| DR-R11 | Card tones: income figures ink (default), expense, cost and purchase figures danger, profit and cash left signed by amount (`toneForAmount`); every card's icon tile takes its group's business accent (`club` for the game club, `bar` for the bar). | `ReportTotals.tsx` | `src/components/reports/ReportTotals.test.tsx` |
| DR-R12 | The figures match the dashboard and money details for the same day. | `dailyReport.ts` | `src/lib/calculations/dailyReport.test.ts`, `qa: REP-001`, `qa: XAPP-001` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R13 | Default date is the club's business today (`useBusinessToday`); the picker's max is business today. | `DailyReportPage.tsx` | gap |
| DR-R14 | `?date=YYYY-MM-DD` (validated by `isoDateParam`) opens that day once, only if not after business today; the picker does not write the URL back. | `DailyReportPage.tsx` | `e2e: DEBT-007` |
| DR-R15 | `useBusinessPeriod`: on a club switch or a business-day rollover a date left on the old today follows to the new today; a deliberately picked date stays (unless the club changed). | `useBusinessPeriod.ts`, `businessPeriod.ts` | `src/lib/businessPeriod.test.ts` |
| DR-R16 | Reports tabs open on this day: Reports views and Collected take `from=to=date`, Month takes the date's month (`reportsTabHref`). | `ReportsTabs.tsx`, `detailLinks.ts` | `src/lib/detailLinks.test.ts`, `e2e: NAV-001` |
| DR-R17 | Data: `useDailyReport` → `loadDailyReport(club, date)`, which reads `loadFinanceReportRows(club, date, date, 'day')` (snapshot RPC with per-product stock counts, table-read fallback) and `fetchReserveMoves(club, date, date)` together and builds the day with `buildDailyReport`; only the latest request lands. | `useClubMoney.ts`, `usecases/clubMoney.ts`, `financeReportSnapshot.ts` | `src/lib/supabase/financeReportSnapshot.test.ts`, `src/lib/usecases/clubMoney.test.ts`, `src/lib/useClubMoney.test.ts` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R18 | No writes on this page. Tapping an expense row opens a "Expense details" `Modal` with `PaymentDetails` (read-only; it has no "open the record" link). | `DailyReportPage.tsx` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R19 | Game Club Income and every cash entry tile open `reportsHref(dayRange(date), { category: 'income' })`. | `detailLinks.ts` | gap |
| DR-R20 | Debt income opens `debtsHref(dayRange(date))` (`/debts?from&to`), the debts added that day. | `detailLinks.ts` | `e2e: DEBT-007` |
| DR-R21 | Game Club expenses opens `reportsHref(day, { category: 'expense', source: 'game_club' })`; Bar expenses opens the same with `source: 'bar'`. | `detailLinks.ts` | gap |
| DR-R22 | Game Club profit, Cost of goods sold and Bar profit open `financialAnalysisHref(<date's month>)`. | `detailLinks.ts` | gap |
| DR-R23 | Bar sales and every stock table row open `closingStockHref(date)`. | `detailLinks.ts` | gap |
| DR-R24 | Inventory purchases and Bar left for {day} open `moneyDetailsHref('bar', dayRange(date))`. | `detailLinks.ts` | gap |
| DR-R25 | A link is set only when `canAccessPath` lets the member open the target; otherwise the figure or row is plain. | `DailyReportPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R26 | Only members with `reports` reach the page (`featureForPath('/daily-report')`). | `permissions.ts` | `src/lib/permissions.test.ts` |
| DR-R27 | Every read is scoped to the selected `club_id`; RLS decides what rows return. | `financeReportSnapshot.ts` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DR-R28 | Loading: `DailyReportSkeleton` (4 + 6 metric cards, method tiles, stock table, expenses list), used by `loading.tsx`, the Suspense fallback and the in-page loading state. | `DailyReportSkeleton.tsx` | gap |
| DR-R29 | Load error: `LoadErrorAlert` with retry; no figures shown. | `DailyReportPage.tsx` | gap |
| DR-R30 | Empty: "no data" state when the day has no cash entry, stock count, purchase, expense, debt income or bar reserve move (a bar reserve move alone still shows the report). | `DailyReportPage.tsx`, `hasData` in `dailyReportView.ts` | `src/lib/calculations/dailyReportView.test.ts` (the rule) / gap (the rendered state) |
| DR-R31 | Money via `MetricMoney`, `Money`, `formatCurrency` with thousands separators and "UZS"; quantities via `formatNumber`; gross profit signed. | `DailyReportPage.tsx` | gap |
| DR-R32 | The page fits 375 px with no horizontal scroll. | `DailyReportPage.tsx` | `e2e: UI-001` |
| DR-R33 | When some of the day's bar shortages were charged to staff (migration 228), the Cost of goods sold card shows a line "Charged to staff (shortages)" with −X, X = `reportTotals.barChargedToStaff` (Σ the day's `charge_credit`: the charged money, at most each row's write-off cost, already off the saved bar cost). Shown only above 0; amounts only, no names (names stay on the owner's Write-offs); the line opens the day's write-offs (`chargedToStaffHref`: `/write-offs` in the running business month, otherwise that period's write-offs on Reports for the owner, plain for anyone else) for a member who may open it, otherwise plain. Display only: the cost figure is already net (docs/plans/shortage-charge-bar-cost-credit.md). | `DailyReportPage.tsx`, `ReportTotals.tsx`, `components/bar/ShortageChargeRows.tsx` | `src/components/reports/ReportTotals.test.tsx`, `src/lib/calculations/dailyReport.test.ts`, `e2e: STOCK-009` |
| DR-R34 | When staff repaid charged shortages from salary that day (a debt repayment taken from salary, its shortage part by `shortageRepaidByRepayment`, the side of the employee's latest salary payment on or before it, else Game Club; `fetchShortageSalaryRows`), the side's expenses card (Bar expenses or Game club expenses) shows "Repaid from salary (shortages) · no cash" with the amount (`barSalaryRepaidShortages` / `gameClubSalaryRepaidShortages`). It lowers that side's profit only: no cash moved, so bar left, money left and the expenses figure itself are unchanged. Shown only above 0; opens `/salaries/history` (`salaryHistoryHref`) for a member who may open it. | `DailyReportPage.tsx`, `dailyReportView.ts`, `usecases/clubMoney.ts` | `src/lib/calculations/dailyReport.test.ts`, `src/lib/usecases/clubMoney.test.ts` |

## Links into this page

- Reports tab row (Day) from Reports, Collected and Monthly report: `/daily-report?date=<range end>`.
- Monthly report rows: `dailyReportHref(row.date)`.
- Dashboard: the "Open day report" button of the day's details dialog (opened from a trend chart day, or a glance card's best day, weakest day or calendar day; DASH-R37, R38, R48) via `dailyReportHref` (`ChartDayDetails.tsx`, `DashboardPage.tsx`).
- AI assistant answers (`src/lib/assistant/links.ts`).
- Test checklist and command palette (plain `/daily-report`).

## Test coverage gaps

1. DR-R08 / R19 to R24: e2e that every card opens its target with the right query, mirroring DEBT-007 for the other nine cards.
2. DR-R25: e2e as a member without Financial Analysis or Closing Stock access that those cards are plain.
3. DR-R30: component test of the empty state, including the "bar reserve move only" day.
4. DR-R13 / R14: e2e that `?date` in the future is ignored and the default is business today.
5. DR-R18: e2e that an expense row opens its details sheet.
6. DR-R27: e2e club switch on this page (like AUTH-002).
7. DR-R28 / R29: skeleton shape and load-error component tests.
