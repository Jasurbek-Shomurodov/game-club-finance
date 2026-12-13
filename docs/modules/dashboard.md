# Dashboard: requirements

| | |
|---|---|
| Routes | `/dashboard` (no query parameters are read or written; the picked month lives in page state only) |
| Area and nav | Overview; sidebar item "Dashboard". The sign-in landing page for members with the `dashboard` feature |
| Who | Every role with the `dashboard` feature (owner, admin and viewer by default, `src/lib/permissions.ts`). The reserve tile is owner-only (`/reserve` maps to the owner-only `team` feature). Every link on the page is shown only when `canAccessPath` allows its target. The page has no writes |
| Code | `src/app/(dashboard)/dashboard/` (`page.tsx`, `DashboardPage.tsx`, `DashboardSkeleton.tsx`, `DashboardRouteSkeleton.tsx`, `loading.tsx`); `src/components/dashboard/` (`SideGlanceCard`, `DailySalesLineChart`, `IncomeTrendChart`, `DashboardDayDetails`, `ChartCard`); `src/components/charts/` (`useDayChart`, `ChartDayDetails`); `src/components/financial-analysis/MoneyFlowSankeys.tsx`, `SankeyDrillModal.tsx`; `src/lib/calculations/dashboardMetrics.ts`, `clubMoney.ts`, `dashboardSnapshot.ts`, `dashboardDay.ts`, `insights.ts`, `ownerReserve.ts`, `reserveView.ts`, `sankeyDrill.ts`; `src/lib/supabase/dashboardSnapshot.ts`; `src/lib/useReserve.ts`, `src/lib/usecases/reserve.ts`, `src/lib/repositories/reserve.ts` (the Reserve card); `src/lib/detailLinks.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

How is each business (game club, bar) doing this month, and where is its money? The game club and the bar are shown side by side and never added together.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R01 | Page order top to bottom: `PageHeader` (title "Dashboard", month picker as its action), load error alert, headline row, "{month} at a glance" section, the two money-flow cards, the Daily Sales chart, the Income Trend chart. | `DashboardPage.tsx` | `e2e: DASH-001` |
| DASH-R02 | Headline row has five cards in this order: Game Club Income, PlayStation Income, Bar Sales, Game Club Net Profit, reserve. Without access to `/reserve` it has the first four in the four-card grid (`HEADLINE_GRID_FOUR_CLASS`). There is no "Bar Net Profit" headline card. | `DashboardPage.tsx`, `DashboardSkeleton.tsx` | `e2e: DASH-001` |
| DASH-R03 | The glance section holds one `SideGlanceCard` for the game club and one for the bar, side by side from `xl`. Each card: title (and icon tile), margin ring, three facts (Best day, Weakest day, Profit), a day-by-day calendar heatmap, average-by-weekday bars, and a "Where the income went" donut. | `SideGlanceCard.tsx` | gap |
| DASH-R04 | Each business has its own money-flow card (Sankey) with a "View details" link in its header and four figures under the chart. Game club: Total Money Left, Active Debts, Average Daily Income, Average Weekly Income. Bar: Bar Money Left, Inventory Value, Average Daily Income, Average Weekly Income. Each figure with a helper text has a "?" help button beside it. | `DashboardPage.tsx` (`FlowFigures`), `MoneyFlowSankeys.tsx` | `e2e: DASH-001` |
| DASH-R05 | Daily Sales chart draws three lines (Game Club, PlayStation, Bar), heads with each side's own total, has legend pills that hide and show a line, and a full-screen toggle. | `DailySalesLineChart.tsx` | `src/components/dashboard/dashboardCharts.test.tsx` |
| DASH-R06 | Income Trend chart draws game club income and bar sales per day plus each side's running daily average (dashed), heads with each side's latest daily average and its change, never one summed figure; legend toggles and full screen. It carries an "Open analysis" link. | `IncomeTrendChart.tsx` | `src/components/dashboard/dashboardCharts.test.tsx` |
| DASH-R07 | The two trend charts mount lazily: placeholders render until the anchor is within 600 px of the viewport (IntersectionObserver; immediately without it). Once mounted they stay mounted and dim (opacity 60%, `aria-busy`) while the next month or club loads. | `DashboardPage.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R08 | All figures come from one snapshot: `get_dashboard_snapshot` RPC (or the table fallback `fetchDashboardSnapshotFromTables` when the RPC is missing) turned into page data by `buildDashboardDataFromSnapshot`. Cards, glance cards, Sankeys and charts read the same in-range rows, so they always agree. | `dashboardSnapshot.ts`, `supabase/dashboardSnapshot.ts` | `src/lib/calculations/dashboardSnapshot.test.ts`, `src/lib/supabase/dashboardSnapshot.test.ts` |
| DASH-R09 | Game Club Income = `calculateDashboardTotals().gameClubIncome`: daily cash (cash, terminal, card, PlayStation) plus new debt principal issued in the period; debt repayments are not income. Bar money is never added. | `dashboardMetrics.ts` | `src/lib/calculations/dashboardMetrics.test.ts`, `e2e: DASH-001` |
| DASH-R10 | Game Club Income card helper names its two parts with `gameClubIncomeParts` ("Daily cash X · New debts Y"), and in the current month a second line "On pace for the month: Z" from `projectRangeIncome`. | `DashboardPage.tsx`, `dashboardMetrics.ts` | `e2e: MD-001`, `src/lib/calculations/dashboardMetrics.gaps.test.ts` |
| DASH-R11 | PlayStation Income = `totals.playstationIncome` (sum of daily cash `playstation_income`); it is part of Game Club Income, not added to it again. Pace line as R10 in the current month. | `dashboardMetrics.ts` (`sumGameClubRows`) | `src/lib/calculations/dashboardSnapshot.test.ts` |
| DASH-R12 | Bar Sales = `totals.barSales` from `calculateBarMoney` over the closing stock counts; pace line as R10 in the current month. | `dashboardMetrics.ts`, `barMoney.ts` | `e2e: DASH-001` |
| DASH-R13 | Game Club Net Profit = `totals.gameClubProfit` (Game Club Income minus game-club-paid expenses, reserve-paid purchases included; owner withdrawals are not expenses). Tone follows the sign (`toneForAmount`), arrow icon up or down. Helper shows "Game club expenses: X" (`totals.gameClubExpenses`, every expense not paid from the bar). | `dashboardMetrics.ts` | `e2e: DASH-001`, `e2e: EXP-001` |
| DASH-R14 | Each income and profit card shows "vs last month" (`percentChange`), per side through its own latest entered day while the month runs (`getSideComparisonRanges`: game club = latest daily cash or new debt, bar = latest stock count); a finished month compares whole with the whole month before ("vs previous month"). No previous value shows "No comparable previous data". | `dashboardSnapshot.ts`, `dashboardMetrics.ts` | `src/lib/calculations/dashboardMetrics.test.ts`, `src/lib/calculations/dashboardSnapshot.test.ts` |
| DASH-R15 | Income cards carry a sparkline of the month so far, day by day through the business today (game club from `trend.gameClubIncome`, bar from `trend.barSales`, PlayStation from the cash rows). | `DashboardPage.tsx` | gap |
| DASH-R16 | Reserve card (owner only): sums held by the reserve at the end of the business today (current month) or of the month's last day (past month), `reserveHoldingsOn`. Label "In the reserve" or "Reserve on {date}". Notes: dollars held "+ $X in dollars" (never added to the sums) and the month's sums moved in and out (`reserveMonthMoves`). Loaded separately with `useReserve(..., { strict: true })` (`loadReserve`: the reserve repository's strict `fetchReserveLedgers` through the business today, then `buildReserveView` at that day; another month re-derives it without reading again): on failure or an unsupported database the figure is blank, never partial. The same sums as the Reserve page, Owner Profit, the assistant, Telegram and Reports. | `DashboardPage.tsx`, `ownerReserve.ts`, `reserveView.ts`, `src/lib/useReserve.ts`, `src/lib/usecases/reserve.ts` | `src/lib/calculations/ownerReserve.test.ts`, `src/lib/calculations/reserveView.test.ts`, `src/lib/useReserve.test.ts`, `src/lib/usecases/agreement.test.ts`, `e2e: DASH-001` |
| DASH-R17 | Total Money Left = `totals.gameClubMoneyLeft`: game club collections plus debt payments received minus game-club-paid expenses, with reserve-paid purchases added back and money put into the reserve taken out. It is cash left, different from profit. | `dashboardMetrics.ts` (`calculateDashboardTotals`), `clubMoney.ts` (`buildClubMoney`) | `src/lib/calculations/dashboardMetrics.gaps.test.ts`, `e2e: DASH-001` |
| DASH-R18 | Active Debts = `totals.activeDebts` and `activeDebtCount` (unpaid and partly paid remaining balances, all time). For a past month: debts open at the month's end, rebuilt by `debtsOpenAsOf` from later payments (`debtsStillOwed` in `calculations/debtsView.ts`; the later payments and the paid debts they belong to are read by `fetchDebtPaymentsAfter` and `fetchPaidDebtsByIds` in `repositories/debts.ts`, the table fallback by `fetchDebtBalanceRows`); label "Debts open on {date}". | `dashboardSnapshot.ts`, `debtsView.ts`, `repositories/debts.ts` | `src/lib/calculations/dashboardSnapshot.test.ts`, `src/lib/usecases/debts.golden.test.ts`, `src/lib/usecases/agreement.test.ts`, `e2e: DASH-001` |
| DASH-R19 | Bar Money Left = `totals.barIncome` (`calculateBarMoneyLeft`): bar sales minus stock purchases and bar-paid expenses, reserve moves applied. Different from bar profit. | `dashboardMetrics.ts`, `barMoney.ts` | `e2e: DASH-001`, `src/lib/calculations/barMoney.test.ts` |
| DASH-R20 | Inventory Value: current month = live stock at cost (`calculateInventoryValue`, tracked products only, deactivated products still holding stock included); past month = each product's latest closing count on or before the month end (`calculateDashboardInventoryValue` / `calculateInventoryValueFromLatestStockCounts`, deleted products zero from their business deletion date). Helper: last month's value when a comparison count exists, else "{n} low stock alerts" (current month only; threshold `low_stock_threshold ?? 5`). | `dashboardSnapshot.ts`, `dashboardMetrics.ts` | `src/lib/calculations/dashboardSnapshot.test.ts`, `src/lib/calculations/dashboardMetrics.test.ts`, `e2e: STOCK-001` |
| DASH-R21 | Average Daily and Weekly Income per side: `calculateAverageDailyIncome` and `calculateAverageWeeklyIncome` over the days from the month start through that side's latest entry (`countDashboardRangeDaysThroughDate`), full month length when it has none. Game club includes new debts. | `dashboardMetrics.ts` | `src/lib/calculations/dashboardMetrics.test.ts`, `src/lib/calculations/dashboardMetrics.gaps.test.ts` |
| DASH-R22 | Glance card margin = `safeRatio(profit, income)` (game club profit or bar accounting profit `totals.barProfit`); red ring below zero, "—" without income. Best and Weakest day from `bestAndWorstDays`; weekday averages from `averageByWeekday` through the side's latest entry. | `SideGlanceCard.tsx`, `insights.ts` | `src/lib/calculations/insights.test.ts` |
| DASH-R23 | Glance donut: game club = its expenses by category (`expenseTotalsByCategory(..., 'game_club', { includeReservePaid: true })`); bar = goods cost (`totals.barCost`) plus bar-paid expenses by category. Profit closes the ring when positive. Shares are of the side's income; ranked and the tail folded to "Other" (`rankShares`). No slices shows "No expenses for this period". | `DashboardPage.tsx`, `SideGlanceCard.tsx` | gap |
| DASH-R24 | Sankeys: `buildDrillSankey({ kind: 'gameClub' | 'bar' }, ledgers)`; each side separate, never combined. A node that leads further opens `SankeyDrillModal`, which can keep drilling (category, then payment groups, then one payment's details with Back). Both charts take the taller one's row count. Empty side shows the empty chart state. | `MoneyFlowSankeys.tsx`, `sankeyDrill.ts` | `e2e: DASH-009`, `src/lib/calculations/sankeyDrill.test.ts`, `qa: DASH-009` |
| DASH-R25 | Charts drop days after the business today. Daily Sales lines (`buildDailySalesLines`) and the running averages (`withRunningDailyAverages`) end at each side's latest entry, so unrecorded days never dip to zero. | `dashboardMetrics.ts` | `src/lib/calculations/dashboardMetrics.test.ts`, `qa: DASH-006` |
| DASH-R48 | The day's details dialog, opened from a trend chart day (R38) or a glance card day (R37) (title "Details for {date}", with the chart's name or the glance card's side under it, and "Open day report" as R38 describes), shows the day as two blocks, the game club and the bar, each under its icon and name and never added together, from `buildDashboardDaySummary(data.ledgers, date)` over the same in-range rows as the cards (R08). Game club: one row per club-enabled payment method (Cash, Terminal, Card; a disabled method still shows when it holds money that day), PlayStation, New debts (only when not zero), then Income, Expenses and Profit. Bar: Sales, Cost of Goods Sold, Expenses, Profit. Income, expenses and profit are `calculateFinancialReportTotals` over the day's rows (expenses dated that day, split by `payment_source`; bar profit is accounting profit, not bar cash left), so the day's Income equals its `trend.gameClubIncome` and Sales its `trend.barSales`. A side with no entry that day (game club: no daily cash and no new debt; bar: no stock count) shows one "No entry" line instead of zeros, plus its Expenses when not zero. Profit is green above zero and red below. The Income Trend chart's dialog also lists the two running averages when they are shown. The glance cards share one dialog that `DashboardPage` owns. The rows are plain; the dialog has no loading state. | `DashboardDayDetails.tsx`, `dashboardDay.ts`, `ChartDayDetails.tsx` | `src/lib/calculations/dashboardDay.test.ts`, `src/components/dashboard/DashboardDayDetails.test.tsx`, `src/components/charts/chartPieces.test.tsx` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R26 | Default period is the club's current business month (`useBusinessToday(businessDayStartHour)`; server uses `serverTodayIso`). The current month runs from its first day through the month end, compared with the same elapsed days of last month (`getDashboardSnapshotRanges`). | `page.tsx`, `DashboardPage.tsx`, `dashboardSnapshot.ts` | `src/lib/calculations/dashboardSnapshot.test.ts`, `qa: DASH-007` |
| DASH-R27 | `MonthPicker` (label "Month", max = current month) picks an earlier month: every card, glance, Sankey and chart follows it; a future or current pick returns to "current" so the page rolls into a new month by itself. An earlier month is written to the link as `?month=YYYY-MM` (removed for the current month) and read back on load, by the server snapshot too, so a reload, Back or a shared link opens the same month (qa 2026-12-12). | `DashboardPage.tsx`, `page.tsx` | `e2e: DASH-010` |
| DASH-R28 | In the current month only: the glance heading shows "Day N of M" with a progress bar (`periodProgress`), pace lines appear (R10), and the low-stock helper appears. A past month shows none of these. | `DashboardPage.tsx` | gap |
| DASH-R29 | Last request wins: a slower response for an earlier club or month is dropped (request sequence). | `DashboardPage.tsx` | `qa: DASH-004` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R30 | Game Club Income and PlayStation Income cards open `reportsHref(range, { category: 'income' })` (Reports income list for the month), if `/reports` is allowed. | `DashboardPage.tsx` | `e2e: MD-001` |
| DASH-R31 | Bar Sales card, the bar "View details" link and Bar Money Left open `moneyDetailsHref('bar', range)`; game club "View details" and Total Money Left open `moneyDetailsHref('game_club', range)`. | `DashboardPage.tsx`, `detailLinks.ts` | `e2e: MD-001` |
| DASH-R32 | Game Club Net Profit card and each glance card's Profit fact open `financialAnalysisHref(month)`. The Income Trend "Open analysis" link opens the same. | `DashboardPage.tsx`, `SideGlanceCard.tsx` | gap |
| DASH-R33 | Reserve card opens `/reserve`. | `DashboardPage.tsx` | `e2e: DASH-001` |
| DASH-R34 | Active Debts opens `debtsHref()` in the current month, `debtsHref({ asOf: range.to })` for a past month. | `DashboardPage.tsx` | gap |
| DASH-R35 | Inventory Value opens `/products` in the current month, `closingStockHref(range.to)` for a past month. | `DashboardPage.tsx` | gap |
| DASH-R36 | Average Daily and Weekly Income tiles are plain (no other page shows them). | `DashboardPage.tsx` | gap |
| DASH-R37 | Glance card title opens that side's money details; the Best and Weakest day facts and a calendar day with an entry open the day's details dialog (DASH-R48) in place, named for the card's side, for every member (the dialog needs no other page; only its "Open day report" button checks `/daily-report`); a donut expense-category slice opens `reportsHref(range, { category: 'expense:<key>', source: side })`; profit, goods cost and "Other" slices are plain. | `SideGlanceCard.tsx` (`onOpenDay`), `DashboardPage.tsx` | `src/components/dashboard/SideGlanceCard.test.tsx` (day taps, title and profit links), `src/components/charts/charts.test.tsx` / gap for the slice targets |
| DASH-R38 | Tapping or clicking a day on either trend chart, on a phone and on a desktop, opens the day's details dialog (DASH-R48) instead of leaving the page; its "Open day report" button opens `dailyReportHref(date)` for members who can open `/daily-report`, and is absent for the others. | `DashboardPage.tsx`, `DailySalesLineChart.tsx`, `IncomeTrendChart.tsx`, `useDayChart` (`detailsOnClick`), `ChartDayDetails.tsx` | `src/components/charts/useDayChart.test.tsx`, `src/components/dashboard/dashboardCharts.test.tsx` / gap for the button's target |
| DASH-R39 | Sankey drill modal has a details link per level (`drillDetailsHref`): side to money details, category to Reports `?category=expense:<cat>&source=<side>`, "Other" to `category=expense`. | `SankeyDrillModal.tsx`, `sankeyDrill.ts` | `src/lib/calculations/sankeyDrill.test.ts` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R40 | Every link is built only for a target the member may open (`pathIfAllowed` / `canAccessPath`); otherwise the figure stays plain. Daily-report, reports, money-details links each check their own path; the money-flow drill-down's Details link too (`MoneyFlowSankeys` / `SankeyDrillModal` `canOpen`, left out when not allowed, qa 2026-12-12). | `DashboardPage.tsx` | `e2e: AUTH-003` (reserve tile hidden for a viewer) / gap for the others |
| DASH-R41 | Every read is for the selected `club_id` (snapshot RPC args, reserve bundle); RLS is the boundary. Switching club reloads every figure, and a failed load never leaves another club's or month's figures on screen. | `DashboardPage.tsx`, `supabase/dashboardSnapshot.ts` | `e2e: AUTH-002` |
| DASH-R42 | The server renders the first month's snapshot (`page.tsx`) when the bootstrap knows the club; the client uses it only for the same club and range, and refetches silently when it is older than 15 s (Back from the router cache). | `page.tsx`, `DashboardPage.tsx` | `src/lib/supabase/dashboardBootstrap.test.ts` / gap for freshness |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| DASH-R43 | Route and Suspense placeholder `DashboardRouteSkeleton` in the page's shape: five headline tiles (four without reserve access), glance heading plus two glance cards, two flow cards, two trend charts. In-page loading uses `SideGlanceCardSkeleton`, `FlowCardSkeleton` and `TrendChartSkeleton` inside `role="status"`. | `DashboardSkeleton.tsx`, `DashboardRouteSkeleton.tsx` | `src/app/(dashboard)/dashboard/DashboardSkeleton.test.tsx`, `qa: DASH-008` |
| DASH-R44 | A failed load shows only `LoadErrorAlert` ("Could not load dashboard data...") with Retry; figures are hidden, not shown as zero. | `DashboardPage.tsx` | gap |
| DASH-R45 | A month with no entries shows zero totals, the empty chart state in Sankeys and "No expenses for this period" in the donut; no NaN. | `DashboardPage.tsx`, `SideGlanceCard.tsx` | `e2e: DASH-010` (zero income), `qa: DASH-005` |
| DASH-R46 | Money is whole UZS with thousands separators (`formatCurrency`, `MetricMoney`) and the `common.currency` label; reserve dollars use `formatDollars`; dates use `formatDateShort`/`formatYearMonth` in the app locale; copy in en, ru, uz. | `DashboardPage.tsx` | `e2e: I18N-003` |
| DASH-R47 | Fits 375 px with no horizontal scroll. | page | `e2e: UI-001` |

## Links into this page

- Sign-in and the sidebar "Dashboard" item open `/dashboard` with no parameters.
- A viewer sent away from an owner-only page (for example `/test-checklist`) lands here.
- Nothing links here with a month; the month is not in the URL.

## Test coverage gaps

1. DASH-R44 error state: e2e that fails `get_dashboard_snapshot` and asserts the alert with no figures, then Retry.
2. DASH-R40 per-link permissions: unit test of the dashboard with a role that cannot open `/reports` or `/daily-report`, asserting plain cards and no "Open day report" button in the day's details (the day taps themselves stay, DASH-R37/R38).
3. DASH-R34, R35, R32 past-month targets: e2e on DASH-010's earlier month asserting the Active Debts (`?asOf`), Inventory Value (`/closing-stock?date`) and profit (`/financial-analysis?month`) hrefs.
4. DASH-R37 donut slice links and R38 "Open day report": component test that a category slice pushes `reportsHref` with `source`, and that the day's details button pushes `dailyReportHref` (and is absent without access to `/daily-report`).
5. DASH-R23 donut composition: unit test of the bar spending list (goods cost first, bar-paid expenses, reserve-paid kept).
6. DASH-R28 current-month-only items: component test that a past month hides day progress, pace and low-stock helper.
7. DASH-R03, R15, R07, R36: component tests for the glance card contents, sparklines, lazy chart mount and plain average tiles.
8. DASH-R42 snapshot freshness: unit test that an initial snapshot older than 15 s triggers a silent refetch.
