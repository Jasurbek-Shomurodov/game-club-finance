# Financial Analysis: requirements

| | |
|---|---|
| Routes | `/financial-analysis?month=YYYY-MM` (monthly view) and `/financial-analysis?view=overall`. Also reads `to` (its month is used when `month` is absent, so dashboard-style `?from&to` links work); `period`, `from`, `to`, `month`, `view` are rewritten to the canonical form with `history.replaceState` |
| Area and nav | Overview; sidebar item "Financial Analysis". Two views switched by tabs beside the title (Monthly, Overall) |
| Who | Anyone with the `dashboard` feature (`featureForPath('/financial-analysis')` = `dashboard`; owner, admin, viewer by default). Only the owner sees plan suggestions and can add a plan from them. The overall view's owner section and withdrawn columns, and the money table's owner and reserve rows, need the `owner_profit` feature. Report links appear only when `/reports` is allowed |
| Code | `src/app/(dashboard)/financial-analysis/` (`page.tsx`, `FinancialAnalysisPage.tsx`, `FinancialAnalysisSkeleton.tsx`, `loading.tsx`); `src/components/financial-analysis/*` (`AnalysisSections`, `AnalysisPanels`, `AnalysisTimeCharts`, `CategoryDrawer`, `MoneyChecksPanel`, `ExpensePlanPanel`, `PlanPaymentHistoryCard`, `MoneyFlowSankeys`, `SankeyDrillModal`, `OverallAnalysis`, `OverallSummary`, `OverallCharts`, `OverallSkeleton`, `MoneyAtAGlanceTable`, `useOwnerMoney`); `src/components/expense-presets/useExpensePresetForm.tsx`; `src/lib/calculations/financialAnalysis.ts`, `moneyAtAGlance.ts`, `dashboardMetrics.ts`, `clubMoney.ts`, `moneyChecks.ts`, `expensePlans.ts`, `planPaymentHistory.ts`, `upcomingPayments.ts`, `analysisSeries.ts`, `sankeyDrill.ts`, `ownerProfitSnapshot.ts`, `ownerProfitView.ts`; `src/lib/supabase/analysisLedgers.ts`, `expensePresets.ts`, `moneyExchanges.ts`; `src/lib/usecases/ownerProfit.ts` (`loadOwnerProfit`), `src/lib/usecases/debts.ts` (`loadOpenDebtsTotal`) |
| Verified against | Commit `4ed28ef`, `2026-11-30`; FA-R40 to FA-R42 added `2026-12-14` |

## Purpose

What made each business's month (or its whole history) what it was: money in, what it was spent on, what was left, what looks off, and how it compares with earlier months. The game club and the bar are never added together.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R01 | `PageHeader` with title "Financial Analysis", a Monthly / Overall tab control, and (monthly view only) a `MonthPicker`. | `FinancialAnalysisPage.tsx` | `e2e: REP-008` |
| FA-R02 | Monthly view order: two side scorecards (game club, bar), the "Money at a glance" table (FA-R40), "Worth a look" money checks, Planned expenses (when there are plans or suggestions), Money flow section (two Sankeys, category donut, category comparison), Trends section (daily flow, PlayStation, 12-month trend), Details section (largest payments, payment methods). | `FinancialAnalysisPage.tsx` | `e2e: REP-008` |
| FA-R03 | Each `SideScorecard`: icon, title, margin ring, three figures (money in, spent, profit) each with its change vs the compared period, a spent/kept bar with percentages, and the daily average. The game club card has a "Daily cash X · New debts Y" line under its figures. | `AnalysisSections.tsx` | gap |
| FA-R04 | Overall view: a section nav (anchors), then Overview (the "Money at a glance" table since the first entry, FA-R40, over two `SideSummaryCard`s since the first entry), Money flow, Owner money (only with `owner_profit`), This month's forecast, Profit by month, Reports over time (with a Day / Week / Month granularity switch: side flows, cumulative profit, income mix, category trend, weekly averages, weekday pattern, two calendar heatmaps), Year over year, the month table, Expenses (donut, largest payments). | `OverallAnalysis.tsx`, `OverallSummary.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R05 | Monthly figures come from `buildFinancialAnalysis(range, ledgersInRange(ledgers, range), { exchangeRows })`. Game club: in = `gameClubFlow` (daily cash incl. PlayStation plus new debts), spent = game-club-paid expenses plus its shortages repaid from salary, left = in minus spent. Bar: in = bar sales, spent = goods cost (net of shortages charged to staff, migration 228) plus bar-paid expenses plus its shortages repaid from salary (`barFlow`). The ledgers carry `shortageSalaryRows` (`fetchShortageSalaryRows` in `analysisLedgers`). The two are never summed. | `financialAnalysis.ts` | `src/lib/calculations/financialAnalysis.test.ts` |
| FA-R06 | Margin = left / income (`marginPct`, one decimal, "—" without income). Daily average = income over each side's days through its latest entry (`getAverageIncomeDayCounts`), the same definition as the dashboard. | `financialAnalysis.ts`, `dashboardMetrics.ts` | `src/lib/calculations/financialAnalysis.test.ts`, `src/lib/calculations/dashboardMetrics.gaps.test.ts` |
| FA-R07 | Change vs previous: current month compares each side through its own latest entered day with the same days of last month (`getSideComparisonRanges`, `buildSideComparisons`); a past month compares whole with the whole month before. `percentChange`; null shows "—" with "No comparable previous data". Arrow and colour follow whether up is good (spent: down is good). | `FinancialAnalysisPage.tsx`, `AnalysisSections.tsx` | `src/lib/calculations/financialAnalysis.test.ts` |
| FA-R08 | "Worth a look" (`buildMoneyChecks`): duplicate expenses, category spikes against the three earlier months (planned categories left to the plan panel), low-income finished days, repeated shortages; sides kept apart; danger first. No checks shows one quiet line. Computed only after plans settle and not while ledgers reload. | `moneyChecks.ts`, `MoneyChecksPanel.tsx` | `src/lib/calculations/moneyChecks.test.ts`, `e2e: REP-008` |
| FA-R09 | Planned expenses per side (`buildExpensePlanSummary`): planned, actual, difference ("+X over" red, "X under" green, "on plan"), each plan's "spent X of Y". In the current month only, each plan's status (paid, overdue, due around a date, not paid yet) and the side's "still due" (`buildUpcomingPayments`). Archived plans are marked. | `ExpensePlanPanel.tsx`, `expensePlans.ts`, `upcomingPayments.ts` | `e2e: EXP-008`, `src/lib/calculations/expensePlans.test.ts`, `src/lib/calculations/upcomingPayments.test.ts` |
| FA-R10 | Plan payment history (`buildPlanPaymentHistory`): one row per plan, six month columns ending with the selected month, short amounts, a muted dash (never red) when nothing was paid, "paid N of 6 months"; game club and bar plans under their own subheadings. | `PlanPaymentHistoryCard.tsx`, `planPaymentHistory.ts` | `e2e: EXP-008`, `src/lib/calculations/planPaymentHistory.test.ts` |
| FA-R11 | Plan suggestions (owner, current month only): regular expenses without a live plan (`suggestExpensePlans`: three of the last four full months, within 25% of the median, at most three per side, salaries, shortages and reserve-paid excluded). | `upcomingPayments.ts`, `ExpensePlanPanel.tsx` | `src/lib/calculations/upcomingPayments.test.ts` |
| FA-R12 | Money flow Sankeys: same component as the dashboard (`MoneyFlowSankeys` over the month's ledgers, category colours shared with the donut); each side on its own; nodes drill into `SankeyDrillModal`. | `MoneyFlowSankeys.tsx`, `sankeyDrill.ts` | `e2e: REP-008`, `src/lib/calculations/sankeyDrill.test.ts` |
| FA-R13 | Category donut: top 7 categories plus folded "Other" (`foldCategories`) of every expense of both sides (`totals.totalExpenses`, a breakdown only). Category comparison: each category now vs the previous period (`buildCategoryComparison`), "new" when it had none before. | `AnalysisPanels.tsx`, `financialAnalysis.ts` | `src/lib/calculations/financialAnalysis.test.ts` |
| FA-R14 | Daily flow chart (`buildDailyAnalysis`): each side's spending as its own stack and money in as its own line, days after the business today dropped; headline is each side's own money in. | `AnalysisTimeCharts.tsx` | `src/components/financial-analysis/analysisCharts.test.tsx` |
| FA-R15 | PlayStation chart (`buildPlaystationDaily`): daily bars plus running total through today. Figures: total with change vs the game club's compared stretch, average over days with money, share of Game Club income. Empty month shows "playstationEmpty". | `FinancialAnalysisPage.tsx` (`PlaystationFigures`), `financialAnalysis.ts` | `src/lib/calculations/financialAnalysis.test.ts` |
| FA-R16 | 12-month trend (`buildMonthlyAnalysis`): each side's money in as bars and money left as a line for the 12 months ending with the business month; its own load error with Retry. | `AnalysisTimeCharts.tsx`, `financialAnalysis.ts` | `src/lib/calculations/financialAnalysis.test.ts`, `src/components/financial-analysis/analysisCharts.test.tsx` |
| FA-R17 | Largest payments: top 8 expenses by amount (`buildFinancialAnalysis().largest`) with date and the money it came from, named as Reports and the expense form name it (`expenseMoneySource`: Game Club money, Bar money, Collected money, Collected bar money, Reserve; collected-paid rows read with `fetchCollectedPaidExpenseIds` for the shown rows only, none marked while it loads or after a failed read; qa 2026-12-12). Payment methods (`buildPaymentMethodFlow`): game club money in, spent, exchanged in/out and into reserve per method; shows the club's enabled methods plus any that moved money (`visiblePaymentMethodRows`). | `AnalysisPanels.tsx`, `financialAnalysis.ts`, `useCollectedPaidExpenseIds.ts` | `src/lib/calculations/financialAnalysis.test.ts`, `src/lib/calculations/expenseMoneySource.test.ts`, `src/lib/supabase/moneyCollections.test.ts` |
| FA-R18 | Category drawer (`buildCategoryDetail`): total, share, count, average, previous total and change (monthly only), paid-from split, payment list newest first; "Other" collects every folded category. | `CategoryDrawer.tsx` | `src/lib/calculations/financialAnalysis.test.ts` |
| FA-R19 | Overall view reads every ledger row from the club's first entry through today in one read; `buildOverallSummary` gives each side's average, best, worst month and loss-month count, leaving the running month out. The month table lists each month (the running one as "so far") with game club income and left, bar sales and left, and with `owner_profit` the withdrawn amounts per side. | `OverallAnalysis.tsx`, `financialAnalysis.ts` | `src/lib/calculations/financialAnalysis.test.ts`, `src/lib/calculations/analysisSeries.test.ts` |
| FA-R20 | Overall owner money: `loadOwnerProfit` (Owner Profit's own read) and `buildOwnerProfitHistory` (`sumOwnerBalances` per side: earned, withdrawn, left or overdrawn; the month chart from `buildOwnerMonthSeries`; the table's withdrawn per month); own load error with Retry. Since decision D5 (14 Dec 2026) a failed reserve purchase or dollar-expense read inside that load fails it too, so the section shows its load error with Retry instead of balances with that spending left out (as Owner Profit, OWN-R08 / R52); a club with no reserve rows still shows its balances. Forecast (`buildMonthForecast`) per side and PlayStation; year over year (`buildYearOverYear`). | `OverallAnalysis.tsx`, `OverallSummary.tsx`, `analysisSeries.ts`, `src/lib/calculations/ownerProfitView.ts` | `src/lib/calculations/analysisSeries.test.ts`, `src/lib/calculations/ownerProfitSnapshot.test.ts`, `src/lib/calculations/ownerProfitView.test.ts` (golden), `src/lib/usecases/ownerProfit.gaps.test.ts` (D5), `src/lib/usecases/agreement.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R21 | Default month is the club's business month (`useBusinessToday`). A `month` (or `to`) later than the business month or malformed falls back to it. The picker's max is the business month. | `FinancialAnalysisPage.tsx` (`initialMonth`) | `e2e: EXP-008` (from `?from&to`) |
| FA-R22 | On a business-month rollover the default month follows; a month the user picked stays (`useBusinessRollover`). | `FinancialAnalysisPage.tsx` | gap |
| FA-R23 | The URL always carries the state: `?month=YYYY-MM` in the monthly view, `?view=overall` in the overall view, other parameters kept. | `FinancialAnalysisPage.tsx` | gap |
| FA-R24 | One ledger read covers the month, its comparison period and the history the checks and suggestions need; when that falls inside the 12-month window it reuses the window read. Exchanges are read for the month only. | `FinancialAnalysisPage.tsx` | `src/lib/supabase/analysisLedgers.test.ts` |
| FA-R25 | Overall granularity switch (Day, Week, Month; default Week) re-buckets the side flows, cumulative profit, income mix and category trend. | `OverallAnalysis.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R26 | Owner taps "Add" on a suggestion: the shared plan form (`useExpensePresetForm`) opens prefilled with name, category, side and typical amount; save inserts into `expense_presets` for the selected club (RLS), shows the "saved" toast and silently reloads the plans. No other write on this page. | `FinancialAnalysisPage.tsx`, `useExpensePresetForm.tsx` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R27 | Game club money in opens `reportsHref(range, { category: 'income' })`; game club spent opens `reportsHref(range, { category: 'expense', source: 'game_club' })` (both need `/reports`); game club profit is plain. | `FinancialAnalysisPage.tsx` | gap |
| FA-R28 | Bar money in opens `moneyDetailsHref('bar', range)`; bar spent and profit are plain. | `FinancialAnalysisPage.tsx` | gap |
| FA-R29 | A money check opens `moneyCheckHref`: duplicate or spike to that category's expenses in Reports for the side; low-income day to its daily report; repeated shortages to Owner Profit (owner, current month) else the shortage expenses. Nothing when the target is closed to the member. | `MoneyChecksPanel.tsx`, `detailLinks.ts` | `src/lib/detailLinks.test.ts` |
| FA-R30 | A plan row opens `reportsHref(range, { category: 'expense:<cat>', source })`; a history cell with money opens that month's payments the same way; a suggestion opens its category's expenses over `planSuggestionRange`. Each needs `/reports` (`canAccessPath`): without it the row, cell and suggestion stay plain, and the money-flow drill-down leaves out its Details link to a page the member cannot open (qa 2026-12-12). | `FinancialAnalysisPage.tsx`, `PlanPaymentHistoryCard.tsx` | `e2e: EXP-008` |
| FA-R31 | Donut slice, comparison row and largest-payment row open the category drawer (no navigation). | `AnalysisPanels.tsx` | gap |
| FA-R32 | PlayStation total opens `reportsHref(range, { category: 'income' })` when `/reports` is allowed; average and share are plain. | `FinancialAnalysisPage.tsx` | gap |
| FA-R33 | Overall: a month-table row switches to the monthly view of that month and scrolls to the top; the owner section has an "Open" link to `/money-taken`; section-nav items jump to their anchors. | `OverallAnalysis.tsx`, `OverallSummary.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R34 | Every read is for the selected `club_id` (`fetchAnalysisLedgers`, presets, exchanges, owner money); loaded data remembers its club and month so another club's rows never render as current. | `FinancialAnalysisPage.tsx`, `OverallAnalysis.tsx` | `e2e: AUTH-002` (dashboard only) / gap |
| FA-R35 | Suggestions and their "Add" button appear only for the owner; the owner money section and withdrawn columns only with `owner_profit`. | `FinancialAnalysisPage.tsx`, `OverallAnalysis.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R36 | Route and Suspense placeholder is `FinancialAnalysisSkeleton` in the shape of the view the URL asks for (`view=overall` gives the overall shape). Scorecards show their own skeleton while loading; the body shows `AnalysisBodySkeleton` until there is activity, then dims (`aria-busy`) on reload. Money checks show `MoneyChecksPanelSkeleton` while loading. | `page.tsx`, `FinancialAnalysisSkeleton.tsx`, `OverallSkeleton.tsx` | gap |
| FA-R37 | A failed ledger load shows only `LoadErrorAlert` with Retry (retries ledgers, monthly trend and plans); a failed plan read shows its own alert inside the plan section; the monthly trend and owner money have their own alerts. | `FinancialAnalysisPage.tsx`, `OverallAnalysis.tsx` | gap |
| FA-R38 | Empty states: charts show `ChartEmpty` ("empty", "noExpenses", "playstationEmpty", "forecastNoData", "yoyEmpty"); scorecards show zero and "—" shares; no NaN. | page and panels | `src/components/financial-analysis/analysisCharts.test.tsx` |
| FA-R39 | Money with thousands separators (`formatCurrency`) and the currency label; percentages with `formatPercentShare`/`formatShare` in the app locale; dates with `formatDateShort`/`formatYearMonth`; copy in en, ru, uz. | page and panels | `src/components/financial-analysis/analysisFormat.test.ts` |

### Money at a glance (added 14 Dec 2026, docs/plans/financial-analysis-money-table.md)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| FA-R40 | One table, two columns (Game Club, Bar; never a total across them), in three groups. The period (the month's name, or "Since {date}" over all time): money in, spent, of which invested and profit, the scorecards' own figures (`buildFinancialAnalysis().indicators`, FA-R05) with invested the side's `investments` expenses among the same rows (`investedBySide` over `groupExpensesByCategoryPerSide`, so a part of spent). Owner money (with `owner_profit`, from `loadOwnerProfit`): earned for the owner, withdrawn, put in the reserve (deposited − returned), moved between months (only when non-zero), overdrawn months (overall only, only when non-zero: the totals' `overdrawnBy`) and left to take; monthly from `buildOwnerProfitMonth(data, { month, collected: null })` (`sides`, `reservedNet(reserve.bySource)`), overall from `buildOwnerProfitHistory(...).totals` and `buildReserveView(...).balances`. The owner rows close: earned − withdrawn − reserve ± moved (+ overdrawn months over all time) = left to take. Today (as of the business today in both views): in the reserve per side (`buildReserveView(...).balances[side].held`, the USD account's dollars as "incl. $X" under the game club; only once the reserve exists, 136) with `owner_profit`, and owed to the club in the game club column only (`loadOpenDebtsTotal`: `summarizeDebts` over the open debts, the Debts page's outstanding total; the bar shows "—"). Profit (accrual) and earned for the owner (cash) are two rows with their own names and notes. | `MoneyAtAGlanceTable.tsx`, `moneyAtAGlance.ts`, `useOwnerMoney.ts`, `usecases/debts.ts` | `src/lib/calculations/moneyAtAGlance.test.ts` (rows, closing on a fixture through the real owner pipeline, debts in the game club column only), `src/lib/usecases/debts.test.ts` |
| FA-R41 | Each figure opens the page behind it when the member may open it (`canAccessPath`), else stays plain: game club money in and spent as FA-R27, bar money in as FA-R28, bar spent and profit plain; invested opens `reportsHref(range, { category: 'expense:investments', source })` when non-zero; earned, withdrawn, moved, overdrawn months and left to take open `/money-taken`; put in the reserve and in the reserve open `/reserve`; owed to the club opens `/debts`. | `moneyAtAGlance.ts`, `MoneyAtAGlanceTable.tsx` | `src/lib/calculations/moneyAtAGlance.test.ts`, `src/components/financial-analysis/MoneyAtAGlanceTable.test.tsx`, `e2e: REP-008` |
| FA-R42 | States: the owner money is read once per club and business day (`useOwnerMoney`, shared with FA-R20 in the overall view) and only with `owner_profit`; what customers owe is read once per club by the view (`useOpenDebtsTotal`), not by the table; rows still loading shimmer in place, the period rows too while another month loads; if a side's owner rows do not add up (`ownerGap` not 0), a muted note under the table says by how much; a failed owner read or debts read shows its own `LoadErrorAlert` with Retry under the table while the other groups still show; a failed ledger read shows only FA-R37's alert. Placeholder `MoneyAtAGlanceTableSkeleton` (group headings over rows: three groups and 11 rows with `owner_profit`, two and 5 without; the route placeholder takes the owner shape), first in `AnalysisBodySkeleton` (monthly) and in the overall skeleton's Overview over the side summaries. Phones keep both amount columns, the unit moves into the column headers and labels wrap. | `MoneyAtAGlanceTable.tsx`, `FinancialAnalysisSkeleton.tsx`, `OverallSkeleton.tsx` | `src/components/financial-analysis/MoneyAtAGlanceTable.test.tsx`, `src/app/(dashboard)/loadingSkeletons.test.tsx` |
| FA-R43 | Each side's money-flow Sankey (and its drill-down) draws shortages repaid from salary as their own target "Repaid from salary (shortages) · no cash" (`SALARY_REPAID_SHORTAGES_KEY`, grey, `expenses.categories.salaryRepaidShortages`), never folded into cash `salary`; it opens nothing, since no expense rows lie behind it. The bar's goods cost node is already net of shortages charged to staff. Only above 0 (docs/plans/shortage-charge-bar-cost-credit.md). | `sankeyDrill.ts`, `analysisFormat.ts`, `MoneyFlowSankeys.tsx` | `src/lib/calculations/sankeyDrill.test.ts`, `src/lib/calculations/financialAnalysis.test.ts` |

## Links into this page

- Dashboard: Game Club Net Profit card, each glance card's Profit fact, Income Trend "Open analysis" (`financialAnalysisHref(month)` → `?month=YYYY-MM`).
- Sidebar "Financial Analysis" (no parameters, business month).
- Old links with `?from&to` or `?period` are accepted and rewritten to `?month`.

## Test coverage gaps

1. FA-R27, R28, R32 scorecard and PlayStation links: e2e on `/financial-analysis?month=` asserting each tile's href, and that profit stays plain.
2. FA-R26 add plan from a suggestion: e2e as owner with three months of a regular expense, tap Add, save, assert the plan row appears; as admin assert no Add button (FA-R35).
3. FA-R37 error states: e2e failing the ledger read, asserting only the alert and a working Retry.
4. FA-R23 and R22 URL state and rollover: unit test of the URL rewrite (`?from&to` → `?month`, overall → `?view=overall`).
5. FA-R33 overall month table row opens the monthly view of that month.
6. FA-R03, R04, R31, R36, R25: component tests for scorecard contents, overall sections, drawer opening, skeleton shape per view and granularity switching.
7. FA-R34 club scoping on this page: extend AUTH-002 to open `/financial-analysis` after the switch.
