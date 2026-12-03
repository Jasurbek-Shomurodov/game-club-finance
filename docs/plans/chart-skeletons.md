# Chart skeletons that match their charts

## Goal

While a chart loads, its shimmer has the chart's own shape, so nothing jumps
when the data arrives. Today the plots are stand-ins: `InOutChartSkeleton`
draws twelve tall single bars over the full height with no value-axis gutter,
no grid and no time axis; `DonutSkeleton` is a filled disc with rows shorter
than the real legend rows; `AnalysisChartCardSkeleton`, `TrendChartSkeleton`
and the generic `ChartSkeleton` (an `h-80` block) are one blank rounded box.
Seen on Reports ("O'yin klubi kunlar bo'yicha" beside "Game Club puli qayerga
ketdi"), and the same on the dashboard, financial analysis, collected money,
reserve, owner profit, write-offs, salaries, money details and the assistant.

No figures, filters, links or permissions change, so no `docs/modules/`
requirement changes. Every module whose skeleton changes keeps its file as is.

## Placement

Skeletons are shared UI, so they live in `src/components/PresentationFoundation`
beside `Skeleton.tsx`:

- Move `src/components/charts/ChartSkeletons.tsx` to
  `src/components/PresentationFoundation/ChartSkeletons.tsx`, import `Skeleton`
  from `./Skeleton` (not the barrel, to avoid a cycle), export everything from
  `PresentationFoundation/index.ts`, and update every importer to
  `@/components/PresentationFoundation`. Delete the old file (no re-export shim).
- Update the `Loading` row of `PresentationFoundation/README.md`.

## Shared pieces (new, in `ChartSkeletons.tsx`)

Each mirrors the real geometry from `chartLook.ts` and `ChartCard.tsx`:

1. `ChartCardHeadingSkeleton` (or extend `HeadingSkeleton` with a `chart`
   variant): the `ChartCard` heading, title line 24px tall (`text-base`), the
   description `mt-0.5` in `leading-5` lines (`descriptionLines`, default 2,
   the last shorter), optional action / full-screen button `h-10 w-10 rounded-lg`.
2. `LegendPillsSkeleton({ count, totals = true })`: `ChartLegendToggle` pills,
   `min-h-10 sm:min-h-9 rounded-full border border-gray-200` with inside a
   2.5 swatch, a label bar and (with totals) a bolder total bar; width follows
   the content (not a fixed `w-32`). Optional trailing full-screen button.
3. `PlotSkeleton({ height, kind, columns, yTicks = 4, xLabels = 3, rightAxis })`:
   the Recharts plot area. A left gutter `CHART_Y_AXIS_WIDTH` (60px) with
   `yTicks + 1` short tick-label bars right-aligned at the grid lines; dashed
   horizontal grid lines (`border-dashed border-gray-200`) across the plot; the
   plot starts 8px from the top (`chartMargin.top`); along the bottom a hairline
   and a ~20px band with `xLabels` short label bars spread evenly. `kind`:
   - `bars`: one column per slot, rounded top, `maxBarSize` respected
     (centred in its slot, not stretched to fill it).
   - `pairedBars`: two slim columns side by side per slot (`barGap` 2px,
     max 18px each), the second usually shorter.
   - `stackedBars`: one column per slot split into 2–3 tinted segments.
   - `barsLine`: `bars` or `pairedBars` with a soft line placeholder over them
     (an inline SVG path with `stroke` from a gray token, `vector-effect`
     non-scaling), for the composed charts.
   - `line` / `area`: just the soft line (area: with a faint fill under it).
   Heights come from a fixed pattern (deterministic, no `Math.random`) so
   server and client render alike. All parts use `Skeleton` so they shimmer
   with the motion system; nothing new in `globals.css`.
4. `DonutSkeleton` rebuilt: a ring, not a disc (a `rounded-full` with a thick
   border-style shimmer, or a `Skeleton` circle with a surface-coloured inner
   circle at 70%), with the three centre lines (label, figure, currency); the
   rows match `DonutBreakdown`'s rows exactly: `px-2 py-1.5`, swatch, a 16px
   line with label and amount, `mt-1` a 16px line with the share bar and a
   `w-10` percent, and optional chevron. Keep `size`, `stacked`, and add
   `rowFrom: 'sm' | 'xl' | 'never'` the same as `DonutBreakdown`.
5. Rebuild on these: `InOutChartSkeleton` (legend 2 pills with totals +
   full-screen button, then `PlotSkeleton kind="pairedBars"`, keep its
   `height`/`bars` props), `InOutChartCardSkeleton`, `DonutCardSkeleton`,
   `BalanceFlowChartSkeleton` (balance plot gets the gutter, grid and an area
   line; flow bars keep up/down around the zero line), and
   `AnalysisChartCardSkeleton` and `TrendChartSkeleton` (plot via
   `PlotSkeleton`, with the right `kind`, and the right pill count).
6. Remove the generic `ChartSkeleton` from `Skeleton.tsx` once nothing uses
   it; `FinancialAnalysisPage` and `OverallAnalysis` dynamic `loading` and
   in-page placeholders get the skeleton of the chart they stand for
   (`PlotSkeleton` of the right kind and height; the card heading is already
   real there, so only the inner part: legend pills + plot).

Chart → kind (check each component before choosing):

| Chart | Kind |
|---|---|
| `DailyInOutChart` (Reports, collected, owner profit, payroll, money details, write-offs ledger) | `pairedBars` |
| `IncomeTrendChart` | `barsLine` paired |
| `DailySalesLineChart` | `line` |
| `BalanceFlowChart` | `area` + up/down bars |
| `DailyFlowChart` | stacked bars + lines |
| `MonthlyTrendChart`, `SideFlowChart` | `barsLine` paired |
| `PlaystationDailyChart`, `WeeklyAverageChart`, `ProfitMonthsChart` | `bars` (+ line where the chart has one) |
| `IncomeMixChart`, `CategoryTrendChart` | `stackedBars` |
| `CumulativeProfitChart` | `area` / `line` |
| `WeekdayChart` | `pairedBars`, 7 slots |
| `AssistantChart` | `bars` or `line` by its type |

## Reports specifically

- Route skeleton (`ReportsSkeleton`): the day chart card and the spending
  donut card side by side at `xl` keep the same grid; the donut card uses the
  new `DonutCardSkeleton` with rows = 3 and the heading with 2 description
  lines; both cards get the chart heading.
- In-page (`ReportsPage` around the `loading ?` branches and the two `dynamic`
  loaders): `InOutChartSkeleton` and `DonutSkeleton` (new shapes).

## Tests

- Update `DailyInOutChart.test.tsx` and `charts.test.tsx` skeleton assertions
  to the new markup (bar count per slot, gutter present).
- Update `DashboardSkeleton.test.tsx` if `TrendChartSkeleton` markup changes.
- Add a small `ChartSkeletons.test.tsx` beside the new file: `PlotSkeleton`
  renders `columns` slots (two bars each for `pairedBars`), `yTicks + 1` tick
  labels, `xLabels` time labels, is `aria-hidden`; `DonutSkeleton` renders a
  ring and `rows` rows.
- No `e2e/` change (no route or flow change).

## Slices

1. Move the file, add the shared pieces, rebuild InOut / donut / balance-flow /
   card skeletons, update Reports and every importer, tests.
2. Financial analysis and overall analysis: replace `ChartSkeleton` with per-chart
   skeletons, rebuild `AnalysisChartCardSkeleton`; dashboard `TrendChartSkeleton`;
   assistant chart if it has a loader. Remove `ChartSkeleton`.

## Risks

- Dark mode: use only `Skeleton`, `bg-gray-*`, `border-gray-*` and surface
  tokens, which flip with the theme.
- Keep every skeleton `aria-hidden`; the page wrappers carry `SkeletonStatus`.
