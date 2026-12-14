# Money details (game club and bar): requirements

| | |
|---|---|
| Routes | `/game-club-money-details?from=YYYY-MM-DD&to=YYYY-MM-DD` and `/bar-money-details?from&to`. Picking a range here rewrites `?from&to` with `history.replaceState` |
| Area and nav | Overview drill-down; no nav item on purpose, reached only by tapping a figure |
| Who | Anyone with the `dashboard` feature (`featureForPath` maps both paths to `dashboard`; owner, admin, viewer by default). Read-only. Each line links only to pages the member may open |
| Code | `src/app/(dashboard)/game-club-money-details/` (`GameClubMoneyDetailsPage.tsx`, `page.tsx`, `loading.tsx`); `src/app/(dashboard)/bar-money-details/` (same); shared `src/components/money-details/MoneyDetailsPage.tsx`, `MoneyDetailsSkeleton.tsx`; `src/lib/calculations/moneyDetails.ts`, `moneyDetailsSummary.ts`, `moneyReport.ts`, `clubMoney.ts`, `barMoney.ts`; `src/lib/usecases/moneyDetails.ts` (`loadGameClubMoneyDetails`, `loadBarMoneyDetails`: the pages' only read and build); `src/lib/usecases/moneyWhereabouts.ts` (`loadBarTillNow`: the bar page's "In the bar till now" line, MD-R23) over `src/lib/repositories/moneyDetails.ts` (the period's snapshot rows and reserve moves, with the table fallback before 049) and `src/lib/supabase/financeReportSnapshot.ts`, `reserveMoves.ts`; `src/lib/detailLinks.ts` (`moneyDetailsHref`, `moneyDetailLineHref`, `rangeThrough`) |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

How was this side's money left (cash left, not profit) made, day by day: what came in, what went out, and what stayed, for the period behind the figure that was tapped.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R01 | `PageHeader` with a back control, the title ("Total Money Left calculation" / "Bar left calculation", renamed 14 Dec 2026 with the bar's one name), and a `DateRangePicker` (From, To). | `MoneyDetailsPage.tsx` | `e2e: MD-001` |
| MD-R02 | Headline row: a result card (money left, with period and "N days", and a share bar of left vs deductions; titled "Total Money Left" on the game club page and "Bar left for {period}" on the bar page, the picked range named by `formatPeriodName`: the month's name for one whole month, else its days), a collected `MetricCard` (game club "Total collected", bar "Bar Sales") with "collected per day", and a deductions `MetricCard` (game club "Expenses and reserve moves", bar "Total deductions"). They are the range's figures (MD-R08), explained by the days below, so they stay plain. | `MoneyDetailsPage.tsx` | `e2e: MD-001` |
| MD-R23 | Bar page only: under the result card's range a line "In the bar till now: Y" (`bar.tillNow`) shows the bar till today, `loadBarTillNow(club, businessToday)`, the same use case and figure as Reports' "In the bar till now" card (REP-R78), whatever range is picked. It is read beside the rows (`useClubQuery`); it is hidden while it loads, when the till is unknown (failed read, before 169, no bar activity) and on a failed read, never hiding the page. It opens Reports for the shown range (`reportsHref(range)`, where the till's breakdown lives, REP-R88) when the member may open `/reports` (`canAccessPath`, as MD-R15), else it is plain. The skeleton has its line (`MoneyDetailsSkeleton tillNow`). Added 14 Dec 2026 (owner's report: Reports and this page both said "bar money left" for two different figures). Game Club money details has no such line. | `MoneyDetailsPage.tsx` (`tillNow`), `bar-money-details/BarMoneyDetailsPage.tsx`, `bar-money-details/loading.tsx`, `MoneyDetailsSkeleton.tsx`, `src/lib/usecases/moneyWhereabouts.ts` (`loadBarTillNow`) | `src/lib/usecases/moneyWhereabouts.test.ts`, `src/lib/usecases/agreement.test.ts` (the bar till today) / gap for the page |
| MD-R24 | Bar page only: under the three headline cards, a card "From profit to money left" (`BarBridge`, 14 Dec 2026, docs/plans/one-bar-use-case.md): Bar profit, each amount that makes money left differ from it (stock bought and not sold yet, sold from earlier stock, bar expenses the reserve paid, put into the reserve; zero lines left out), then "Bar left for {period}", exactly the result card's figure. The lines are `loadBarMoneyDetails`' `bridge` (`buildBarSummary` over the whole range in one pass, the same call as the totals, MD-R08); the page computes nothing. Lines open their records for a member who may open the page (`barBridgeLinks`: profit the month's Financial Analysis when the range is within one month, the stock lines the range's purchases, reserve-paid expenses Reports' bar expenses, put into the reserve the reserve history); money left is this page's headline and stays plain. The table fallback reads `bar_cost` so the profit line is right before migration 049 too. Game Club money details has no bridge. | `MoneyDetailsPage.tsx`, `src/components/bar/BarBridge.tsx`, `calculations/moneyDetails.ts` (`buildBarMoneyDetails`), `repositories/moneyDetails.ts` | `src/lib/calculations/moneyDetails.test.ts` (the bridge ends in the headline), `src/components/bar/BarBridge.test.tsx` |
| MD-R03 | "Day by day" card: Best day, Weakest day (hidden when it is the same day) and money left per day tiles, then a daily in/out chart (`DailyInOutChart`) when there is more than one day. | `MoneyDetailsPage.tsx` | `e2e: MD-001` |
| MD-R04 | Days list (oldest first): each day is a collapsible card showing day number and weekday, date, collected and deducted totals, and "Left for day" (red with a down arrow when negative). An "Expand all / Collapse all" button toggles every day. | `MoneyDetailsPage.tsx` | `e2e: MD-001` |
| MD-R05 | An open day shows two sections: collected lines (icon, label, share bar of the day, amount) and deduction lines (category icon or purchase/reserve icon, label, kind on the bar page, share bar, "− amount"); no deductions shows "No deductions for this day". | `MoneyDetailsPage.tsx` | `e2e: MD-001` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R06 | Game club rows: `buildGameClubMoneyDetailRows`. Collected = cash, terminal, card, PlayStation and debt payments of the day (a method row shows when it has money or is enabled for the club; PlayStation and debt payments always). Deductions = game-club-paid expenses (bar-paid and reserve-paid excluded) plus net money put into the reserve. Day money left = the money report's day total minus money into the reserve, so the days sum to the dashboard's Total Money Left. | `moneyDetails.ts`, `usecases/moneyDetails.ts` (`loadGameClubMoneyDetails`) | `src/lib/calculations/moneyDetails.test.ts`, `e2e: MD-001` |
| MD-R07 | Bar rows: `buildBarMoneyDetailRows`. Collected = bar sales from closing counts. Deductions = stock purchases on or after `STOCK_PURCHASE_DEDUCTION_START_DATE` ("name × qty", at cost), bar-paid expenses (reserve-paid excluded) and Bar money put into the reserve. Each day's figures are `buildBarSummary` over that day's rows (the period rule), each rounded to the tiyin, so the day column may differ from the headline (MD-R08) by a tiyin. A purchase before the cutoff never creates a day. `loadBarMoneyDetails` returns the rows and the range's totals (`buildBarMoneyDetails`): `buildBarSummary` over the whole range's rows in one pass (D6). Changed 14 Dec 2026 (one bar function). | `moneyDetails.ts` (`buildBarMoneyDetailRows`, `buildBarMoneyDetails`), `usecases/moneyDetails.ts` (`loadBarMoneyDetails`) | `src/lib/calculations/moneyDetails.test.ts`, `e2e: MD-001` |
| MD-R08 | Summary figures (`summarizeMoneyDetailRows`). Headline (collected, deductions and its parts, money left): on the bar page the range in one pass (`loadBarMoneyDetails`' totals: sales, money left, deductions = sales − money left, parts = stock bought, bar-paid expenses, net reserve moves), equal to the Dashboard's and Reports' Bar Money Left to the tiyin; on the game club page the sum of the listed rows. Best and weakest day, mean money left per listed day and collected per day (MD-R09) always come from the rows. Game club deductions card names its two parts: expenses and net reserve moves (`deductionsByKind`). Changed 14 Dec 2026: the bar headline was the sum of the days, which could miss the range by a tiyin. | `moneyDetailsSummary.ts`, `moneyDetails.ts` (`buildBarMoneyDetails`), `MoneyDetailsPage.tsx` (`loadDetails`) | `src/lib/calculations/moneyDetailsSummary.test.ts`, `src/lib/calculations/moneyDetails.test.ts` (two-day case), `src/lib/usecases/agreement.test.ts` (bar block) |
| MD-R09 | Collected per day uses the dashboard's day rule (`getAverageIncomeDayCounts`, `calculateAverageDailyIncome`): days from the range start through the latest day with money in, the whole range when nothing came in. | `moneyDetailsSummary.ts` | `src/lib/calculations/moneyDetailsSummary.test.ts` |
| MD-R10 | Money left is cash left, never accounting profit; game club and bar are separate pages and never combined. | both pages | `qa: REP-003` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R11 | The range comes from `?from&to` (ISO dates); a missing, malformed or impossible bound (`2026-02-30`, `isoDateParam`) becomes the club's business today (`useBusinessToday`); reversed bounds are swapped; a range running past today is cut at today (`rangeThrough`), so a running month shows through today. | `MoneyDetailsPage.tsx` | `src/lib/detailLinks.test.ts` (rangeThrough), `src/lib/utils.test.ts` (isoDateParam) / gap for the page |
| MD-R12 | The picker's max is the business today. A range picked here wins and rewrites `?from&to` without a server round trip; new URL props reset it. An untouched page follows the business day as it rolls over. | `MoneyDetailsPage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R13 | Tapping a day card toggles it (`aria-expanded`, `aria-controls`). Tapping Best or Weakest day, or a day in the chart, opens that day, scrolls it into view and outlines it for 1.6 s. The page has no writes. | `MoneyDetailsPage.tsx` | `e2e: MD-001` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R14 | Each line links via `moneyDetailLineHref`: cash, terminal, card, PlayStation → `reportsHref(day, { category: 'income' })`; debt payments → `reportsHref(day, { category: 'debt_payment' })`; an expense → `reportsHref(day, { category: 'expense:<cat>', source: side })`; bar sales and a purchase → `closingStockHref(date)`; money into reserve → `/reserve?view=history`. | `detailLinks.ts`, `MoneyDetailsPage.tsx` | `src/lib/detailLinks.test.ts`, `e2e: MD-001` (Cash line) |
| MD-R15 | A line whose target the member cannot open (`canAccessPath`) renders as a plain row without a chevron. | `MoneyDetailsPage.tsx` | gap |
| MD-R16 | Back returns to the page that opened it; opened directly (no history) the back control says "Back to dashboard" and goes to `/dashboard`. | `MoneyDetailsPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R17 | Rows load for the selected `club_id` with `get_finance_report_snapshot` (game club: `cash`, `debt_payments`, `expenses`; bar: `stock_totals`, `purchases`, `expenses`) and `get_reserve_moves`; when the snapshot RPC is missing, a table fallback reads the same ledgers with `fetchAllRows` (no 1,000-row cap), filtered by `club_id`. RLS is the boundary. | both page files | `src/lib/supabase/financeReportSnapshot.test.ts` / gap for the fallback |
| MD-R18 | Switching club reloads the rows (`useClubQuery`); rows carry keys, not translated text, so switching language never refetches. | `MoneyDetailsPage.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MD-R19 | Route placeholder and in-page loading are `MoneyDetailsSkeleton` (inside `SkeletonStatus`; the bar page's with its till line and its bridge card, `tillNow bridge`); the chart has its own `InOutChartSkeleton` while its chunk loads. | `loading.tsx`, `MoneyDetailsSkeleton.tsx` | gap |
| MD-R20 | A failed load shows `LoadErrorAlert` with Retry and no figures. | `MoneyDetailsPage.tsx` | gap |
| MD-R21 | A range with no days shows an `EmptyState` card ("noGameClubMoneyData" / "noBarMoneyData"). | `MoneyDetailsPage.tsx` | gap |
| MD-R22 | Money uses `Money`/`MetricMoney`/`formatCurrency` with thousands separators and the currency label; day totals in the row use `formatNumber`; dates with `formatDateShort` and translated weekdays; negative totals red; copy in en, ru, uz. | `MoneyDetailsPage.tsx` | `e2e: MD-001` |

## Links into this page

All use `moneyDetailsHref(side, range)` → `?from&to`:

- Dashboard: Bar Sales card, both money-flow "View details" links, Total Money Left and Bar left for {period} tiles, the bar bridge's last line, glance card titles (month range).
- Financial Analysis: bar scorecard money in; Sankey drill modal side links (`drillDetailsHref`).
- Reports: the "Game club left" card; the bar card only while the bar till is unknown ("Bar left for {period}"), and the bar till breakdown's period part (its bridge's last line, or the period link while the bridge is unknown; picked range).
- Daily Report (bar, that day), Monthly Report (bar, that month), Closing Stock (bar, that day), Owner Profit (each side, that month), Products (bar, the sales period).
- AI Assistant answers (`links.ts`).

## Test coverage gaps

1. MD-R20 and MD-R21 error and empty states: e2e that opens a range with no entries (empty card) and one with a failed RPC (alert, Retry).
2. MD-R15 line permissions: component test with a role that cannot open `/reports` or `/closing-stock`, asserting plain rows.
3. MD-R12 picked range rewrites the URL and survives until new props: component test of `updateRange`.
4. MD-R11 page-level range rules: component test for a malformed `from`, reversed bounds and a range past today.
5. MD-R16 back control without history goes to `/dashboard`.
6. MD-R17 fallback path: unit test that the table fallback yields the same rows as the snapshot path (note it selects no `payment_method` or `paid_from_reserve` for expenses).
7. MD-R18, MD-R19: club switch reload and skeleton shape tests.
8. MD-R23 page line: component test that the bar page shows "In the bar till now" with the use case's figure, hides it when the read is null or fails, and renders it plain for a member who cannot open `/reports`.
