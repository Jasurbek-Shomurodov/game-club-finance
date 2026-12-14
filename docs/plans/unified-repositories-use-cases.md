# Unified repositories and use cases

Owner's priority, 13 December 2026: every figure is read from the database in
one place (a repository) and computed in one place (a use case), and every
page, API route, the Telegram report and the assistant use that one result.
His example: the salary calculation. The aim is to end figures that do not
match across pages.

Line numbers are from the tree on 13 December 2026 (HEAD `e133ff9`). The
builder re-greps each call site before editing; the QA-fix slices
(`docs/plans/qa-2026-12-12-fixes.md`) touch some of the same files.

## Status (13 December 2026)

Done. Slices 0, 1a, 1b, 2, 3a, 3b, 4a, 4b, 5a, 5b, 6, 7, 8a and 8b shipped
(f2441794 to 67e2790d); slices 3c and 9 close the plan. The decisions of
section 5 are being closed by `docs/plans/close-known-differences.md` (the
owner, 14 December 2026: "do it all"): D4, D5, D6, D7 and D9 are closed (its
slice 1, 14 December 2026), D1, D2 and D3 too (its slice 2, 14 December
2026), and D8 (its slice 3, 14 December 2026); all nine are agreements in
the agreement tests and `KNOWN_DIFFERENCES` is gone. The by-design difference
B1 stays pinned in `BY_DESIGN_DIFFERENCES`.

## 0. Summary

- The codebase already has an informal repository layer
  (`src/lib/supabase/<area>.ts`, mostly `(supabase, clubId, ...)`) and pure
  formulas (`src/lib/calculations`). What is missing is the layer between
  them: each surface picks its own readers, fallbacks and reducer.
- Mismatches come from four patterns: (1) the same RPC read in several places
  with different fallbacks and post-processing, (2) two sources of truth for
  one balance (ledger rows reduced in TypeScript vs a balance RPC),
  (3) parallel formulas (`calculateDashboardTotals` vs
  `calculateFinancialReportTotals` vs `buildMoneyReport` vs SQL),
  (4) page-local reducers.
- Target: `src/lib/repositories/<area>.ts` (the only place that names tables
  and RPCs) and `src/lib/usecases/<area>.ts` (load through repositories,
  compute through `src/lib/calculations`, one typed result per figure
  family). Pages get it through a thin `useClubQuery` hook; the server page,
  API routes, the Telegram cron and the assistant call the same function with
  their own client.
- Slices are ordered so that no figure changes value. Six real disagreements
  need the owner's decision (section 5); they are recorded as known
  differences in the agreement test, not silently fixed.

## 1. Current state map

### (a) Salaries

Reads
- `src/lib/supabase/salaries.ts`: `loadSalaries(clubId, throughDate)` :59
  reads `salary_employees` :62, `salary_rates` :63, `salary_entries` :18 plus
  salary `expenses` marks :19, RPC `get_salary_profit_snapshot` :65, RPC
  `get_salary_daily_bar_income` :52; `loadSalaryEntries` :81. It calls the
  browser `createClient()` internally, so no server code can use it.
- Only callers: `SalaryManager.tsx:146`, `:205`.
- Other readers of the salary tables: `src/app/api/salaries/route.ts`
  (`salary_employees` :123/:204/:241, `salary_rates` :146/:352,
  `salary_entries` :323/:349, `expenses` :63/:74); `ReportsPage.tsx:349,359`
  (`salaryPaymentRecord`); `src/lib/supabase/cashShortages.ts:33,40`;
  `shortageCharges.ts:110,154,156,195,197,200`; `salaryExpenseKinds.ts:32,52`;
  `entryHistory.ts:63`; `api/cash-shortages/route.ts:53`;
  `api/stock-shortage-charges/route.ts:137,142`.

Computes
- `src/lib/calculations/salaries.ts`: `calculateSalaries` :152 (single
  caller, `SalaryManager.tsx:158`), `salaryBalance` :342,
  `salaryRunningBalances` :351, `maxSalaryPayment` :361, `countsAsSalaryPaid`
  :374, `employeeLoans` :406, `salaryAdvancesPaid` :446, `salaryEarnings`
  :456, `salaryPaymentsBySource` :462, `combineSalaryMonths` :477,
  `applySalaryPaymentChanges` :597. Rounds to 2 decimals.
- Page-local reducers: balance due `SalaryManager.tsx:174-176`; `inactiveDue`
  `EmployeesView.tsx:87`; `owedTotal` `PayrollGlance.tsx:62-66`; history
  totals `SalaryManager.tsx:514-519`; `earnedOn` `HistoryView.tsx:107`;
  `combineSalaryMonths` at `SalaryManager.tsx:180` and `PayrollGlance.tsx:50`;
  `salaryEarnings` at `EmployeesView.tsx:128` and `SalaryManager.tsx:516`.
- Telegram "Зарплаты за месяц": `telegram/dailyFinanceReport.ts:459-461` sums
  `expenses` with `category === 'salary'`.
- KPI profit base in SQL: `get_salary_profit_snapshot` (212) builds
  `monthlyBalances` from the 050 `get_owner_profit_snapshot` plus add-backs.

### (b) Game Club money and (c) bar money

Reads
- RPC `get_money_report_snapshot` (156) in three places, each with its own
  fallback: `ReportsPage.tsx:530` (fallback :578-612, :701), `:732`
  (`loadTillBalance`, no fallback), `assistant/loaders.ts:103` (:120-155).
- RPC `get_finance_report_snapshot` (156) via
  `supabase/financeReportSnapshot.ts`: `fetchFinanceReportSnapshot` :64
  (`BarMoneyDetailsPage.tsx:28`, `GameClubMoneyDetailsPage.tsx:26`,
  `analysisLedgers.ts:54`, `dailyCashSummary.ts:26`), `loadFinanceReportRows`
  :146 (`DailyReportPage.tsx:83`, `MonthlyReportPage.tsx:159`,
  `TestChecklistPage.tsx:100`, `assistant/loaders.ts:387`).
- RPC `get_dashboard_snapshot` (180) via `supabase/dashboardSnapshot.ts`:
  `fetchDashboardSnapshot` :191, `fetchDashboardSnapshotFromTables` :269.
- `supabase/analysisLedgers.ts`: `fetchExpenseLedgerRows` :25,
  `fetchAnalysisLedgers` :48 (`FinancialAnalysisPage.tsx:231,251`,
  `OverallAnalysis.tsx:132`, `assistant/loaders.ts:179`).
- Telegram reads tables directly: `sendDailyFinanceReport.ts` `windowed()`
  :626 (`daily_cash_entries` :653, `daily_stock_counts` :655,
  `stock_purchases` :661, `expenses` :663, `debt_payments` :664), exchanges
  :681, reserve moves :680. Owner bot: `ownerBot/day.ts:60-63`.
- Page-level direct reads: `DailyCashPage.tsx:231,392`,
  `DailyCashMonthGlance.tsx:75`, the money-details page fallbacks.
- Till per method in SQL: `method_daily_balances` (219),
  `get_bar_till_breakdown` (219), `get_expense_method_balances` (184).

Computes
- `calculateDashboardTotals` (`dashboardMetrics.ts:617`): Telegram
  :872,883,896, `financialAnalysis.ts:161`, `dashboardSnapshot.ts:318,340,352`.
- `calculateFinancialReportTotals` (`dailyReport.ts:92`): `TestChecklistPage`,
  `MonthlyReportPage:107`, `DailyReportPage:104`, `DailyCashPage:313`,
  `dashboardDay.ts:60`.
- `buildMoneyReport` (`moneyReport.ts:388`): `ReportsPage:676,742`,
  `assistant/loaders.ts:269`, `dayExclusion.ts:84`, `moneyDetails.ts:145`.
- `calculateGameClubMoneyLeftByPaymentMethod` (`dashboardMetrics.ts:529`),
  `calculateGameClubDayByPaymentMethod` (:585), `calculateBarMoneyLeft`
  (`barMoney.ts:65`).
- Page-local: `MonthlyReportPage.tsx` `buildDayRows` and totals :166-181;
  `DashboardPage.tsx` averages :383-399, donuts :409-419; `ReportsPage.tsx`
  `buildFilteredMoneyReport` :784, `buildMultiFilteredMoneyReport` :856/:876;
  `summarizeMoneyDetailRows` in `MoneyDetailsPage.tsx:222`.

### (d) Collected money

Reads: RPC `get_collection_balances` (201) via `fetchCollectionBalances` (9
callers: `MoneyTakenPage:348`, `StockPurchasePage:468`, `CollectMoneyForm:109`,
`ReportsPage:752,846`, `ExchangeForm:81`, `ReserveDepositModal.tsx:129`,
`closedDayCollect.ts:42`, `useMoneySourceHoldings.ts:45`); RPC
`get_collected_money_moves` (218) via `fetchCollectedMoneyMoves`
(`CollectedPage.tsx:117`, `ReportsPage.tsx:541`,
`sendDailyFinanceReport.ts:359`); `fetchBarDayFlows`,
`fetchBarTillBreakdown`, `getCollectedDayDates`; the collections routes.

Computes: `CollectedPage.tsx` :132, :140; `CollectedTab.tsx:155`;
`ReportsPage.tsx` :942-971; Telegram `summarizeMoneyWhereabouts`
(`dailyFinanceReport.ts:1055`), :1070, :1081; `MoneyTakenPage.tsx` :374,
:378, :399.

### (e) Reserve

Reads: `supabase/ownerMoney.ts` `fetchOwnerReserve` :177 (`DashboardPage:260`
strict, `ReservePage:147` lenient, `assistant/loaders.ts:331`,
`sendDailyFinanceReport.ts:360` strict); RPC `get_owner_reserve_balances`
(155) via `fetchReserveHoldings` (`ReportsPage:720`,
`useMoneySourceHoldings:50`); RPC `get_owner_reserve_sums_on` (195)
(`ReportsPage:721`); RPC `get_reserve_moves` (156) via `fetchReserveMoves`
(10 callers).

Computes: `reserveBalances` + `reserveSumsHeld` (`ReservePage:157,179`,
`MoneyTakenPage:1080,1317`, assistant); `reserveHoldingsOn(date)`
(`DashboardPage:268`, `sendDailyFinanceReport.ts:366`); dollars four ways
(`dollarsForMonth().heldUsd`, `dollarsHeldAtPeriodEnd`, `heldDollars`,
`reserveHoldingsOn().usd`); `reserveForMonth`.

### (f) Owner profit

Reads: `fetchOwnerMoney` (`supabase/ownerMoney.ts:246`; `MoneyTakenPage:198`,
`OverallAnalysis.tsx:141`, `assistant/loaders.ts:306`); direct in
`MoneyTakenPage.tsx` (:212 write-offs, :820 `owner_withdrawals`, mutation
RPCs :675, :767); Telegram `getMonthWithdrawalRows`
(`sendDailyFinanceReport.ts:322`).

Computes: in the reader (`applyOwnerProfitCarryovers`, `applyOwnerReserve`
:304-305, `calculateAvailableMoneyByMonth` :412); the `MoneyTakenPage.tsx`
memo chain about :279-480; `OverallAnalysis.tsx` (`sumOwnerBalances`,
`buildOwnerMonthSeries`); Telegram `summarizeMonthMoney`
(`dailyFinanceReport.ts:450-458`); assistant `loadOutlook`.

### (g) Debts

Reads: `DebtsPage.tsx` :212, :235, :258, :284; `dashboardSnapshot.ts:126`;
Telegram `getDebtRows` (`sendDailyFinanceReport.ts:573`) and :642; assistant
`loaders.ts:405`; `commandSearch.ts:31`; `TestChecklistPage:88,95`.

Computes: `summarizeDebts` `DebtsPage:557`, `debtsOpenOn` :562;
`debtsOpenAsOf` (`calculations/dashboardSnapshot.ts:53`); Telegram
`calculateOutstandingDebtsAsOf` (`dailyFinanceReport.ts:836`); assistant
`calculateRemainingDebt`.

### (h) Inventory value

Dashboard current month = live `products.current_stock`
(`calculateInventoryValue`); past months and Telegram = latest closing counts
(`calculateInventoryValueFromLatestStockCounts`);
`productsNeedingEarlierCounts` exists twice (`sendDailyFinanceReport.ts:494`,
`calculations/dashboardSnapshot.ts:98`).

## 2. Duplicates and divergences

| # | What | Effect |
|---|---|---|
| V1 | "Salary of the month" has three meanings: Telegram = cash of `salary` expenses incl. loans and advances; Salaries "paid" = `countsAsSalaryPaid`; Salaries "earned" = accrual | Same label, different numbers, nothing names them apart |
| V2 | Two paths to profit before payroll: `get_salary_profit_snapshot` (KPI) vs `get_owner_money_bundle` + client carryovers and reserve (Owner Profit) | KPI base and Owner Profit earned can drift |
| V3 | Salary loader is browser-only, `calculateSalaries` has one caller, balance due is reduced in three components | No server surface can show a salary figure without re-implementing it |
| V4 | `get_money_report_snapshot` read three times with three fallbacks | The assistant skips the dollar amounts and collected-paid marking Reports applies |
| V5 | Snapshot RPCs omit `paid_from_collected`, `salary_entry_id`, `usd_amount`; readers patch differently | The same expense is classified differently by reader |
| V6 | Two totals formulas plus `buildMoneyReport` and SQL | A formula fix lands in one of them |
| V7 | Day per-method figure: Reports includes the day's exchanges; Telegram and the owner bot do not | Day cards differ on exchange days |
| V8 | Reserve held from four sources (lenient ledgers, strict ledgers, two RPCs) | Four code paths for one balance |
| V9 | Dollars held four ways | Same |
| V10 | Collected held from two sources with different fetch windows | A window bug shows on one page only |
| V11 | Bar till three ways | 2a777b9 already had to reconcile these |
| V12 | Owner withdrawals read two ways (Telegram vs pages) | Different row sets |
| V13 | Debts as of a date: `debtsOpenAsOf` vs Telegram's own function; assistant trusts `paid_amount` | Two implementations |
| V14 | Inventory value: live stock vs last count; helper duplicated | Two values on the same day |
| V15 | Fallback drift (money-details fallbacks omit `paid_from_reserve`) | Only on a database behind on migrations |
| V16 | Page-local computation and direct `supabase.from/rpc` in pages (`MoneyTakenPage`, `ReportsPage`, `MonthlyReportPage`, `DailyCashPage`, `DebtsPage`, money-details, stock pages, ...) | Logic that cannot be reused or tested |
| V17 | Rounding: Salaries 2 decimals, Owner Profit raw with whole-sum floors, Telegram `Math.round` | Off-by-one sums |

## 3. Target structure

### 3.1 Layers

```
src/lib/supabase/        clients, pagination, errors, readCache, authRetry
src/lib/repositories/    the only code that names a table or RPC for reading figure inputs
src/lib/calculations/    pure formulas (unchanged role)
src/lib/usecases/        load via repositories + compute via calculations -> one typed result per family
src/lib/use<Family>.ts   thin useClubQuery wrappers for client pages
```

Least churn: existing readers in `src/lib/supabase/<area>.ts` already are
repositories and are not mass-moved. A reader moves to
`src/lib/repositories/` (`git mv`, tests alongside) only in the slice that
changes its signature or merges it with another. The guard treats both
directories as the repository layer until the last slice.

### 3.2 Repository contract

- `fetchX(db: SupabaseClient, clubId: string, params)`. Never imports
  `client.ts`, `server.ts` or `service.ts`; the caller supplies the client,
  so one function serves the browser, the cookie server client and the
  service-role client in the cron route.
- Owns the table/RPC name, select list, `club_id` filter, date bounds,
  ordering, `fetchAllRows` and the migration fallback (invariant 8: fallbacks
  are consolidated into one per RPC, not deleted).
- Returns rows normalised to one type per ledger (expenses always carry
  `paid_from_reserve`, `paid_from_collected`, `usd_amount`,
  `salary_entry_id`, filled by a second read when a snapshot RPC omits them).
- Throws on error unless the name says otherwise (`fetchXLenient`).
- A new read-only RPC name goes into `READ_ONLY_RPCS` in
  `src/lib/supabase/readCache.ts`. This plan adds none.

### 3.3 Use case contract

- `buildX(rows, params): XResult` in `src/lib/calculations/<family>View.ts`,
  pure, so pages that change rows optimistically re-derive without a refetch.
- `loadX(db, clubId, params, opts?: { isCurrent?; access? })` in
  `src/lib/usecases/<family>.ts` = repositories + `buildX`.
- `XResult` holds every figure of the family under one name each, Game Club
  and Bar always separate fields.
- `access` carries what the member may read (precedent:
  `loadDailyCashSummary`), so a use case returns a partial result instead of
  throwing for a member without a feature.
- No use case imports from `src/app`, `src/components`, React or a client
  factory.

### 3.4 Hooks

`src/lib/use<Family>.ts` wraps `loadX(createClient(), selectedClubId, params,
{ isCurrent })` in `useClubQuery`, unchanged. Each new hook gets a test or an
`untested` entry in `scripts/coverage-floor.json`.

### 3.5 Enforcement

Guard test `src/lib/architecture.guard.test.ts`, modelled on
`src/lib/dateFormatting.guard.test.ts` (scan `src/**`, an `ALLOWED` map whose
counts may only go down):

- R1: `.from('` and `.rpc('` only under `src/lib/repositories/**`,
  `src/lib/supabase/**` and `src/app/api/**` (mutations).
- R2: in `src/app/api/**`, reading a finance ledger table outside a
  repository is flagged the same way.
- R3: the figure functions (`calculateSalaries`, `calculateDashboardTotals`,
  `calculateFinancialReportTotals`, `buildMoneyReport`, `reserveBalances`,
  `reserveHoldingsOn`, `collectedHeldNow`, `summarizeMoneyWhereabouts`,
  `calculateAvailableMoneyByMonth`, `debtsOpenAsOf`,
  `calculateInventoryValue*`) may be imported only by `src/lib/usecases/**`,
  `src/lib/calculations/**` and tests.
- R4: `src/lib/usecases/**` and `src/lib/repositories/**` never import a
  Supabase client factory. No allow-list.

The last slice empties the maps and adds an ESLint `no-restricted-imports`
error for the R3 list in `src/app/**/*.tsx` and `src/components/**`.

### 3.6 Cross-surface agreement test

- Level 1, pure (`src/lib/calculations/agreement.test.ts`, slice 0): one
  in-memory month of rows; every formula that claims the same figure returns
  the same number.
- Level 2, database (`src/lib/usecases/agreement.test.ts`, from slice 2): one
  seeded club in PGlite with the full migration chain (reuse
  `e2e/fake-supabase.mjs` / `src/lib/supabase/__tests__/snapshotDatabase.ts`),
  every surface's entry point called on it, asserted as a table of
  `figure -> [surface values]`, all equal. Known differences (section 5) sit
  in a `KNOWN_DIFFERENCES` table with their decision id, asserted as
  different, so closing one means touching the test.

## 4. Slices

Every slice: lands on `main` green; reviewer required; no migration; no
figure changes value, proven by a golden test written before the move (the
old reducer copied into the test as the oracle, then deleted from the page);
the touched `docs/modules/*.md` requirement IDs re-verified.

### Slice 0: guard rails (about 250 lines)

Create `src/lib/architecture.guard.test.ts` (R1-R4, today's offenders in
`ALLOWED`, generated from a grep), `src/lib/calculations/agreement.test.ts`
(level 1, current disagreements as known differences), a "Repositories and
use cases" section in `docs/agents/architecture.md`. Migrates nothing.

### Slice 1a: salaries repository and use case (about 500 lines)

- `src/lib/repositories/salaries.ts` by `git mv` of
  `src/lib/supabase/salaries.ts` and its tests: `fetchSalaryLedger(db,
  clubId, throughDate)`, `fetchSalaryEntries(db, clubId, ...)`, client
  injected, selects and fail-closed behaviour unchanged.
- `src/lib/calculations/salaryOverview.ts`: `buildSalaryOverview(ledger,
  { throughDate, month }): SalaryOverview` = `calculateSalaries` +
  `combineSalaryMonths` + totals `{ earned, kpi, paid, balanceDue, activeDue,
  inactiveDue, loans, advances }` per employee and for the club.
- `src/lib/usecases/salaries.ts`: `loadSalaryOverview(db, clubId, params,
  opts)`. `src/lib/useSalaryOverview.ts`.
- Migrate `SalaryManager.tsx:146,205,158,174-176,180,514-519`;
  `EmployeesView.tsx:87,128`; `PayrollGlance.tsx:50,62-66`;
  `HistoryView.tsx:107`. After an optimistic change the page calls
  `buildSalaryOverview(applySalaryPaymentChanges(ledger, ...))`.
- Tests: golden test (active, inactive, future and deleted employees, KPI on
  both bases, loans, advances, repayments, reserve- and collected-paid
  payments) asserting the new totals equal the copied page reducers;
  repository query-shape test; `loadSalaryOverview` with a non-browser fake
  client.
- The KPI calculation is not changed.

### Slice 1b: one salary definition for every surface (about 300 lines)

- `salaryCashOutForMonth(expenseRows, month)` in `calculations/salaries.ts`;
  `cashOut` added to `SalaryOverview`, so V1's three meanings are three named
  fields of one result.
- Migrate Telegram `dailyFinanceReport.ts:459-461`; `ReportsPage.tsx:349,359`
  and `api/salaries/route.ts` reads go through repository functions.
- Tests: Telegram `cashOut` equals the cash-paying salary entries of the
  month; KPI base vs Owner Profit earned on one fixture (level 2 once slice 2
  lands; a known difference if they disagree).
- Owner Profit and the Dashboard count salaries only as `salary` expenses
  today. After this slice either can show `earned`, `paid` or `balanceDue` by
  calling `loadSalaryOverview`; adding such a card is a product change.

### Slice 2: one period-ledger repository (about 550 lines)

`src/lib/repositories/periodLedgers.ts`: `fetchMoneyReportRows(db, clubId,
range, { dollarAmounts, collectedPaid })` with the single table fallback,
built from `ReportsPage.tsx:523-612,701` and `assistant/loaders.ts:103-155`;
the level-2 harness. Migrate `ReportsPage.tsx:530,732` and the assistant (it
passes both options false so its numbers do not move until D4).

### Slice 3a: one totals formula (about 400 lines, pure)

`calculateFinancialReportTotals` and `calculateDashboardTotals` delegate to
one core `buildClubMoney(rows, range): ClubMoney` in
`calculations/clubMoney.ts`; `moneyReport.ts:414-416` uses
`calculateBarMoneyLeft`; `buildPaymentMethods` delegates the shared part.
Property test old vs new; both boundary days (2026-07-01, 2026-07-02) in the
fixture.

### Slice 3b: club money use case for report pages (about 500 lines)

`src/lib/usecases/clubMoney.ts` `loadClubMoney`;
`calculations/monthlyReport.ts`; `useClubMoney.ts`. Migrate
`DailyReportPage.tsx:79-112`, `MonthlyReportPage.tsx`, `DailyCashPage.tsx`
reads, `DailyCashMonthGlance.tsx:75`, `TestChecklistPage.tsx`.

### Slice 3c: money details and analysis ledgers (about 400 lines) — done

Money-details pages and `fetchAnalysisLedgers` callers go through
`loadClubMoney` / `periodLedgers.ts`; page fallbacks deleted in favour of the
repository fallback.

Built as (with slice 9): `repositories/moneyDetails.ts` holds both pages'
reads (the snapshot with their sections, the reserve moves, and the table
fallback before 049, moved verbatim, so the fallback still leaves out
`paid_from_reserve` as before: finding S2 of 30 November is not fixed here)
and `usecases/moneyDetails.ts` (`loadGameClubMoneyDetails`,
`loadBarMoneyDetails`) builds the rows. `fetchAnalysisLedgers` already sits in
the repository layer (`src/lib/supabase/analysisLedgers.ts`) and its callers
were moved in slices 5a and 8a.

### Slice 4a: reserve (about 450 lines)

`src/lib/usecases/reserve.ts` `loadReserve(db, clubId, { asOf, month })`
computed by `reserveHoldingsOn` only; `fetchReserveLedgers` /
`fetchReserveLedgersLenient`. Migrate Dashboard, Reserve page, Owner Profit
card, assistant, Telegram, Reports' display figure. Agreement with
`get_owner_reserve_balances` and `get_owner_reserve_sums_on`.

### Slice 4b: collected money and the till (about 550 lines)

`src/lib/usecases/moneyWhereabouts.ts` `loadMoneyWhereabouts(db, clubId,
asOf)`; one fetch window. Migrate Reports, Collected, Telegram,
`useMoneySourceHoldings`. Agreement with `get_collection_balances`,
`get_bar_till_breakdown` and Telegram's "У администратора".

### Slice 5a: owner profit derivation out of the page (about 550 lines)

`src/lib/calculations/ownerProfitView.ts` `buildOwnerProfitMonth(...)`
holding the `MoneyTakenPage.tsx` memo chain; `usecases/ownerProfit.ts`
`loadOwnerProfit`; `useOwnerProfit.ts`. Migrate `MoneyTakenPage`,
`WithdrawalHistory`, `OverallAnalysis`, the assistant. Golden test covering
OWN-R05, R07, R10, R24, R25, R61. Runs after QA-fix slice 4 so the corrected
collected-money rules are what gets extracted.

### Slice 5b: owner profit reads (about 300 lines)

`repositories/ownerProfit.ts` for write-offs and `owner_withdrawals`;
Telegram uses the same function and the use-case result (TG-R58).

### Slice 6: debts (about 350 lines)

`repositories/debts.ts`, `usecases/debts.ts` `loadDebts(db, clubId,
{ asOf })` using `debtsOpenAsOf`; migrate Debts, Dashboard, Telegram,
assistant, command search.

### Slice 7: inventory value (about 300 lines)

`usecases/inventory.ts` `loadInventoryValue(db, clubId, { asOf, basis:
'live' | 'counted' })`; one `productsNeedingEarlierCounts`. Each surface
passes the basis it uses today (D3).

Built as: the basis is chosen in the pure `buildInventoryValue`
(`calculations/inventoryView.ts`), because both surfaces already hold the rows
(the Dashboard snapshot, the Telegram window) and a `loadInventoryValue` would
read them again; the use case gives what they lacked, `loadEarlierInventoryCounts`.
The slice also moved the other stock reads that sat in pages, components and
the report (the write-off ledger, saved adjustments, Stock Purchase's history,
spending and filter catalog, the assistant's stock list, Telegram's low-stock,
giveaway and write-off rows) into `repositories/inventory.ts`.

### Slices 8a and 8b: Telegram and owner bot ledger reads

Replace `windowed()` table reads and `ownerBot/day.ts:60-63` with
`periodLedgers.ts` on the service client; report text and image snapshots
unchanged. Check first whether the snapshot RPCs refuse the service role; if
so the repository's table path is the service-role path.

### Slice 9: close the ratchet (about 300 lines) — done

Remaining page reads move or are documented as non-finance exemptions;
`ALLOWED` maps emptied; the ESLint rule on.

Built as: every read an allowance held moved into the repository layer, each
proven by a golden test against the old code copied verbatim
(`repositories/slice9Reads.golden.test.ts`, `usecases/moneyDetails.golden.test.ts`):
the money-details pages (slice 3c), the expense plan's terms lock, the closed
days `closedDayCollect.ts` collects again, Settings' internet payment day, the
Team page's rows, the Team badge's count, the shell's own profile, the
assistant's access check, the API routes' lookups around their writes
(`repositories/entryLookups.ts`, so R2 has no allowance) and the shortage
charge notice's rows. The Telegram report's figure builder
(`buildDailyFinanceReportInput`) moved to `usecases/telegramReportFigures.ts`,
held by the Telegram golden test with the old builder as its oracle, and
`sendDailyFinanceReport.ts` no longer re-exports the use case's getters. The
guard's R1 is now an exact list of the writes outside the repository layer
(file by file, call by call) plus three kept reads (the test checklist's
cross-check, TCHK-R09; the Google integration's digest store and access
checks); R3 adds `debtsStillOwed`, `calculateOutstandingDebtsAsOf`,
`buildInventoryValue`, `lowStockAlertCount`, `buildOwnerProfitBalances` and
`buildMoneyWhereabouts` and keeps Daily Cash (CASH-R08) and the test checklist.
The view builders pages re-derive from rows they hold (`buildDebtsView`,
`buildReserveView`, `buildOwnerProfitMonth`, `buildOwnerProfitHistory`,
`buildPeriodMoneyWhereabouts`, `periodCollectedMoney`, `buildCollectedView`,
`buildSalaryOverview`) and `namedDebtors` and `salaryCashOutForMonth` stay
off the list (adding them would need new allowances). ESLint
(`eslint.config.mjs`) flags a `.from().select()` chain, a read RPC and an R3
figure import outside the allowed layers, with the guard's exceptions. The
closing sheet, opening balances, product lists, command palette and Dashboard
snapshot (with its table fallback) already read through `src/lib/supabase`
readers, which count as repositories.

## 5. Decisions for the owner (each changes a displayed number)

| Id | Question | Surfaces |
|---|---|---|
| D1 | Telegram "Зарплаты за месяц": cash paid (incl. loans and advances) or the Salaries page's "paid"? **Closed 14 Dec 2026:** the Salaries page's paid (`SalaryMonthMoney.paid`: payments and advances, no loans, plus debt repaid from salary), read by `loadSalaryMonthPayments` (`usecases/salaries.ts`, over `fetchSalaryPaymentLedger`: employees and entries, no profit snapshot, so the service role can read it); the month's loans (`SalaryMonthMoney.loans`) on their own line "🤝 Займы сотрудникам" under it, only when above 0; an unreadable salary ledger drops both lines. `cashOut` stays a named figure no surface shows as "salaries". | Telegram vs Salaries |
| D2 | A day's per-method figure: with that day's exchanges and reserve moves (Reports) or without (Telegram, owner bot)? **Closed 14 Dec 2026:** Reports' day, with that day's exchanges, through one function, `calculateGameClubDayByPaymentMethod` (`dashboardMetrics.ts`), which Reports' day rows (`buildMoneyReport`), Telegram's "Оплаты за день" and the owner bot's day message all call; each method shows what exchanges moved (`exchanged`). Reserve deposits and returns are not part of Reports' day (they are on the period's method cards), so no day counts them. The owner bot reads the day's exchanges through `fetchMoneyExchanges`; its balances (`get_collection_balances`, B1) are unchanged. | Reports vs Telegram |
| D3 | Inventory value for today: live stock (Dashboard) or last closing count (Telegram)? **Closed 14 Dec 2026:** one rule, `inventoryValueBasis(asOf, businessToday)` / `inventoryValueOn` (`inventoryView.ts`): a day in the club's running business month is live stock at current cost, a day in a past month the latest saved count on or before it. The Dashboard and Telegram both call it; Telegram is live only for its last closed day, the day before business today (`liveDays: 'lastClosedDay'`), so a catch-up or a resend for an earlier day reads that day's counts; Telegram reads the live catalog through `loadLiveStockValueProducts` (`usecases/inventory.ts`) and stays on the counts when it or the business today cannot be read. | Dashboard vs Telegram |
| D4 | Assistant money report: apply dollar amounts and collected-paid marking like Reports? **Closed 14 Dec 2026:** yes, the assistant calls `loadMoneyReport` with Reports' options. | Assistant vs Reports |
| D5 | Reserve page: fail when a reserve ledger cannot be read, as Dashboard and Telegram do, instead of a partial figure? **Closed 14 Dec 2026:** yes, one strict reader (`fetchReserveLedgers`, `reserveLedgersFromRows`) for every surface; the Reserve page and Owner Profit show their load error with Retry; `fetchReserveLedgersLenient` and the `strict` option are gone; a database without a part is still read as empty. | Reserve, Owner Profit |
| D6 | One rounding rule for money (2 decimals vs whole sums)? **Closed 14 Dec 2026:** each money figure is rounded to the tiyin once, at its end, by `roundMoney` (`calculations/roundMoney.ts`, the salaries helper made shared): `buildClubMoney`, `calculateDashboardTotals`, `buildMoneyReport` and the Telegram month money; a period's total is one pass over its rows, never rounded days added up (the Monthly Report's totals, MR-R06); `wholeSums` of forms and limits stay. | all |
| D7 | A debt row read twice: `debtsOpenAsOf` counts it once, Telegram's `calculateOutstandingDebtsAsOf` twice (latent, no such rows today). One rule? **Closed 14 Dec 2026:** once, through the shared `oncePerDebt`. | 6 |
| D8 | A day's Game Club income: the Dashboard day sheet counts a debt written that day, Reports' day counts the debt payments received. Which should a day show? **Closed 14 Dec 2026:** both, as two named figures from one day function, `dayIncomeAndReceived` (`calculations/dayIncome.ts`): income (earned: methods + PlayStation + debts written that day) and received (money in: methods + PlayStation + debt payments received that day). The Dashboard's day sheet keeps Income and adds "Received" (with "Debts paid back" in it, DASH-R49); Reports' day header shows "Received" (it was labelled Income) and "On debt" when a debt was written (REP-R92, REP-R93), reading the period's `new_debts` through `fetchMoneyReportRows` (`debtsWritten`). No month total or period card changes. | 3, 6 |
| D9 | Low stock: the Dashboard's alert count (`lowStockAlertCount`: `current_stock <= low_stock_threshold ?? 5`) and the low-stock list (`listLowStockProducts`: Telegram, the assistant, the restock list; any product at or below zero, an unreadable threshold read as 5) agree on every threshold of 0 and up, but not for an out-of-stock product with a negative threshold or a non-numeric threshold (latent, no such rows today). One rule? **Closed 14 Dec 2026:** the list's rule; `lowStockAlertCount` is the length of `listLowStockProducts`. | 7 |

## 6. Cross-cutting risks

- Everything lands on production `main`; the golden test per slice is the
  control, and the reviewer rejects a slice without one.
- Feature grants differ per RPC; test each use case as owner, admin and
  viewer in the level-2 harness.
- Keep `isCurrent` threaded through every `loadX` (latest request wins) and
  mind the 15 s browser read cache.
- The coverage floor only rises: new `src/lib` files need tests or an
  `untested` entry in the same change.
