import {
  ChartCardHeadingSkeleton,
  HeadingSkeleton,
  LegendPillsSkeleton,
  MetricGridSkeleton,
  PlotSkeleton,
  Skeleton,
  SkeletonCard,
} from '@/components/PresentationFoundation';
import { BarBridgeSkeleton } from '@/components/bar/BarBridge';
import { BarTillBridgeSkeleton } from '@/components/bar/BarTillBridge';
import { ChartHeadlineSkeleton } from '@/components/charts/ChartHeadline';
import { SideGlanceCardSkeleton } from '@/components/dashboard/SideGlanceCard';

/**
 * The five headline cards: one column on phones, two from `sm` (the fifth card
 * takes the full row), three incomes over the profit and the reserve from `xl`,
 * one row from `2xl`.
 */
export const HEADLINE_GRID_CLASS = 'grid gap-3 sm:grid-cols-2 sm:max-xl:[&>*:last-child]:col-span-2 xl:grid-cols-6 xl:max-2xl:[&>*]:col-span-2 xl:max-2xl:[&>*:nth-child(n+4)]:col-span-3 2xl:grid-cols-5';

/** The headline row without the reserve (a member who cannot open it): two by two, one row from `2xl`. */
export const HEADLINE_GRID_FOUR_CLASS = 'grid gap-3 sm:grid-cols-2 2xl:grid-cols-4';

/**
 * The dashboard's loading shape: the headline cards (five, or four without the
 * reserve), the two "at a glance" cards, the two money flows, then the two
 * trend charts. Keep it in step with DashboardPage.
 */
export function DashboardSkeleton({ withReserve = true }: { withReserve?: boolean }) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <MetricGridSkeleton count={withReserve ? 5 : 4} className={withReserve ? HEADLINE_GRID_CLASS : HEADLINE_GRID_FOUR_CLASS} />
      <GlanceSectionSkeleton />
      <div className="grid gap-3 2xl:grid-cols-2" aria-hidden="true">
        <FlowCardSkeleton />
        <FlowCardSkeleton bridge tillBridge />
      </div>
      <div className="space-y-4" aria-hidden="true">
        <TrendChartSkeleton chart="dailySales" />
        <TrendChartSkeleton chart="incomeTrend" />
      </div>
    </div>
  );
}

/** The "this month at a glance" heading, progress bar and both side cards. */
export function GlanceSectionSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3 w-44 bg-gray-100" />
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <SideGlanceCardSkeleton />
        <SideGlanceCardSkeleton />
      </div>
    </div>
  );
}

/**
 * One side's money flow card: heading with its details link, the Sankey, then four figures.
 * The bar's card (`bridge`) has its "From profit to money left" lines between the two, and
 * its first figure one line under it for "In the bar till now" (shown in the running month).
 * `tillBridge`: the bar card's "From bar left for {period} to the till now" under the figures
 * (DASH-R52, the running month only).
 */
export function FlowCardSkeleton({ bridge = false, tillBridge = false }: { bridge?: boolean; tillBridge?: boolean }) {
  return (
    <SkeletonCard>
      <HeadingSkeleton action />
      <Skeleton className="mt-4 h-64 w-full rounded-xl bg-gray-100" />
      {bridge && <BarBridgeSkeleton className="mt-4" />}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="space-y-2 rounded-2xl bg-gray-100 px-4 py-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-5 w-32 max-w-full" />
            {index === 0 && bridge && <Skeleton className="h-3 w-44 max-w-full" data-skeleton="till-now" />}
          </div>
        ))}
      </div>
      {tillBridge && <BarTillBridgeSkeleton className="mt-4" />}
    </SkeletonCard>
  );
}

/**
 * A trend chart card in its chart's shape: the title, each side's headline
 * figure under it (with its change line on the income trend), the legend
 * pills (series icon, swatch, name, total) and the full-screen button on the
 * right (the income trend also has its link to the analysis there), then the
 * plot, h-64 and h-72 from `sm`, with the lines' end labels on the right.
 * Daily sales: an area and two lines. Income trend: paired bars under the
 * two dashed daily averages.
 */
export function TrendChartSkeleton({ chart = 'incomeTrend' }: { chart?: 'dailySales' | 'incomeTrend' }) {
  const trend = chart === 'incomeTrend';
  return (
    <SkeletonCard>
      <ChartCardHeadingSkeleton
        descriptionLines={0}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <LegendPillsSkeleton count={3} icons totals={trend ? 2 : true} />
            {trend && <Skeleton className="h-9 w-32 rounded-xl bg-gray-100" />}
          </div>
        )}
      >
        <div className="mt-2 flex flex-wrap gap-x-8 gap-y-3">
          <ChartHeadlineSkeleton change={trend} />
          <ChartHeadlineSkeleton change={trend} />
        </div>
      </ChartCardHeadingSkeleton>
      <PlotSkeleton
        className="mt-3 h-64 sm:h-72"
        xLabels={5}
        endLabels
        {...(trend
          ? { kind: 'barsLine', paired: true, lines: 2, dashedLines: true, categoryGap: 25, maxBarSize: 28, columns: 14 } as const
          : { kind: 'area', lines: 3 } as const)}
      />
    </SkeletonCard>
  );
}
