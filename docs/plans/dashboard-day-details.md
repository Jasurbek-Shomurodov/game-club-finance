# Dashboard chart day details

## Goal and user flow

On the dashboard, a tap or click on a day in the "Daily sales" chart or the
"Income trend" chart opens a dialog with that day's figures instead of leaving
the page. Today a phone tap already opens a small sheet (the visible series'
values and "Open day report"), while a desktop click navigates straight to the
daily report. After this change both phone and desktop open the same dialog,
and the dialog says much more about the day. "Open day report" stays as the
dialog's footer button (only for members who can open `/daily-report`).

## Placement

Dashboard page, the two trend charts at the bottom (DASH-R05, R06). Nothing
moves; no other page links change. The day's home stays the daily report; the
dialog is a preview of it built from data the dashboard already holds.
Other charts that use `useDayChart` (money details, reports, daily cash,
glance heatmaps) keep their behaviour.

## Architecture

No route, API, query or migration. Everything comes from `data.ledgers`
(`AnalysisLedgers`) already in `DashboardPage` state, the same in-range rows
the cards and Sankeys read (DASH-R08).

1. `src/lib/calculations/dashboardDay.ts` (new, pure, tested):
   `buildDashboardDaySummary(ledgers, date)` returns
   - `gameClub`: `recorded` (a daily cash row or a new debt exists that day),
     `cash`, `terminal`, `card`, `playstation` (from `sumGameClubRows` over
     the day's cash rows), `debtIncome` (`sumDebtIncome` of the day's
     `debtRows`), `income`, `expenses`, `profit`;
   - `bar`: `recorded` (a stock row exists that day), `sales`, `cost`,
     `expenses`, `profit`.
   Income, expenses and profit come from `calculateFinancialReportTotals`
   (`dailyReport.ts`) fed with the day's rows (`manualIncome` = the
   `gameClubIncome` of `sumGameClubRows`, `purchaseRows: []`): `gameClubIncome`,
   `gameClubExpenses`, `gameClubProfit`, `barSales`, `barCost`, `barExpenses`,
   `barProfit`. Do not write a new formula. Do not use `barCashLeft`. The two
   sides are never added together.
   Check: `gameClub.income` for a day must equal that day's
   `trend.gameClubIncome` (see `buildPeriodTrend`), and `bar.sales` its
   `trend.barSales`. Add a test that proves both on one fixture.

2. `src/components/dashboard/DashboardDayDetails.tsx` (new): renders the
   summary as two blocks, each headed by the side's icon and name
   (`SIDE_ICONS`, tones from the system, club and bar colours from
   `chartColors`):
   - Game club: one row per club-enabled payment method (Cash, Terminal, Card;
     `paymentMethods` from `useClub()`, a disabled method still shows when its
     amount is not zero), PlayStation, New debts (only when not zero), then
     Income (emphasised), Expenses, Profit (emphasised; red tone when
     negative).
   - Bar: Sales, Cost of goods, Expenses, Profit (same emphasis).
   A side with `recorded === false` shows one line with the existing
   `charts.noEntry` text instead of zeros (its expenses, when not zero, still
   show). Money through `formatCurrency` plus the currency unit, like
   `DayDetailsList`. Reuse existing message keys where the label already
   exists; new keys go under `dashboard.dayDetails.*` in en, ru and uz.

3. `ChartDayDetails` (`src/components/charts/ChartDayDetails.tsx`): add an
   optional `summary?: ReactNode` rendered above the rows; do not render the
   rows list when `rows` is empty; add an optional `size` passed to `Modal`
   (default stays `sm`).

4. `useDayChart`: new option `detailsOnClick?: boolean`. When true, `dayClick`
   opens the day's details (`setOpenDay`) on desktop as well, and `clickable`
   is true. Default false, so every other chart is unchanged.

5. `DailySalesLineChart` and `IncomeTrendChart`: new optional prop
   `renderDayDetails?: (iso: string) => ReactNode`. When given: the hook gets
   `detailsOnClick: true`; `ChartDayDetails` gets `summary={renderDayDetails(openDay)}`;
   the series rows the summary already covers are dropped (Daily sales passes
   no rows; Income trend passes only the two running-average rows, when
   shown). Without the prop both charts behave exactly as today.

6. `DashboardPage`: builds
   `renderDayDetails = (iso) => <DashboardDayDetails summary={buildDashboardDaySummary(data.ledgers, iso)} />`
   (memoised on `data.ledgers`) and passes it to both charts. `onSelectDay`
   stays as is and now only feeds the footer button.

Note the working tree has another thread's uncommitted colour edits in
`DashboardPage.tsx`, `DailySalesLineChart.tsx`, `IncomeTrendChart.tsx` and
other files. Leave those edits alone and keep your own hunks small and apart
from them.

## Data model

None.

## Design rules

`Modal` through `ChartDayDetails` (bottom sheet on a phone). Rows in the look
of `DayDetailsList`. No new colours, keyframes or hover effects. The dialog
has no loading state (the data is already on the page), so no skeleton
changes. Three locales together.

## Tests

- `src/lib/calculations/dashboardDay.test.ts`: a day with both sides; a day
  with only the game club; a day with a new debt and no cash row; expenses
  split by `payment_source`; income equals the trend row; other days' rows
  are ignored.
- `src/components/dashboard/DashboardDayDetails.test.tsx`: both blocks, a
  hidden disabled method, "No entry" for an unrecorded side, negative profit,
  the two sides never summed.
- `src/components/charts` or `dashboardCharts.test.tsx`: `useDayChart` with
  `detailsOnClick` opens details on desktop and does not call `onSelectDay`;
  without it a desktop click still calls `onSelectDay`.
- `e2e/`: check whether any spec clicks a day on these two dashboard charts
  and expects navigation; update it if so.

## Module requirements (`docs/modules/dashboard.md`)

- Keeps: DASH-R05, R06, R07, R08, R25, R37 and all others.
- Changes: DASH-R38 becomes "Tapping or clicking a day on either trend chart
  opens the day's details dialog; its 'Open day report' button opens
  `dailyReportHref(date)` for members who can open it."
- Adds: a new requirement (next free DASH-R id) describing the dialog's
  content and formulas (`buildDashboardDaySummary`), with its tests.

## Slices

1. Everything above (one slice; it is small and leaves `main` working).
2. The same dialog for the other day taps on the dashboard (the user asked
   for this after slice 1 started). In each `SideGlanceCard` a calendar
   heatmap day and the Best day and Weakest day facts stop navigating to the
   daily report and open the same day dialog. `DashboardPage` owns one
   dialog for these (state: the open day), rendered with `ChartDayDetails`
   (`summary` = `DashboardDayDetails`, `size` as in slice 1, description = the
   card's side title, `onOpenDay` = the existing `openDayReport`), and passes
   `SideGlanceCard` an `onOpenDay?: (date) => void` prop used by the heatmap's
   `onSelectDay` and by the two facts (through `onClick` on the fact's
   `TappableSurface`, not a hand-written button). The heatmap and the facts
   stay tappable for every member, since the dialog needs no other page; the
   footer button stays gated by `/daily-report` access. `links.dailyReport`
   in `glanceLinks` is removed if nothing else reads it. Module file:
   DASH-R37 changes (Best day, Weakest day and a calendar day open the day
   dialog; the rest of R37 is kept). Tests: `SideGlanceCard` renders the
   facts and heatmap days as buttons calling `onOpenDay`; update any `e2e/`
   spec that expects the daily report from these taps (R37 names
   `e2e: MD-001`, which goes through money details and should be unaffected;
   check).

## Risks

- A day's expenses are those dated that day, by `payment_source`, the same
  split the daily report uses.
- The Income trend sheet on a phone no longer repeats the two bar values as
  rows; the summary carries them.
