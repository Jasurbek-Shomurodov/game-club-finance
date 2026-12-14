import { HeadingSkeleton, Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { AnalysisChartCardSkeleton, type AnalysisChartName } from './AnalysisChartCardSkeleton';
import { MoneyAtAGlanceTableSkeleton } from './MoneyAtAGlanceTable';

/** A card's row of stats (`ProfitStats`): two across on phones, four where they fit. */
export function ProfitStatsSkeleton() {
  return (
    <div aria-hidden="true" className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:max-xl:grid-cols-4 2xl:grid-cols-4">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="space-y-1.5">
          <Skeleton className="h-3 w-20 max-w-full bg-gray-100" />
          <Skeleton className="h-4 w-24 max-w-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * A section heading over a pair of chart cards, the unit the overall view
 * repeats, each card in its chart's shape: with its stats (the forecast, with
 * PlayStation's card across the row under the two sides, and profit by month)
 * or with its headline figure (each side's money flow).
 */
function ChartPairSkeleton({ chart, stats = false, wide = false }: {
  chart: AnalysisChartName;
  stats?: boolean;
  /** A third card across the full row under the pair (the forecast's PlayStation card). */
  wide?: boolean;
}) {
  return (
    <div className="space-y-3">
      <HeadingSkeleton />
      <div className="grid gap-4 xl:grid-cols-2">
        {(wide ? [0, 1, 2] : [0, 1]).map((index) => (
          <AnalysisChartCardSkeleton key={index} chart={chart} className={index === 2 ? 'xl:col-span-2' : undefined}>
            {stats && <ProfitStatsSkeleton />}
          </AnalysisChartCardSkeleton>
        ))}
      </div>
    </div>
  );
}

/** What the overall view shows under its summary while the history loads: forecast, profit by month, reports. */
export function OverallBodySkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <ChartPairSkeleton chart="forecast" stats wide />
      <ChartPairSkeleton chart="profitMonths" stats />
      <ChartPairSkeleton chart="sideFlow" />
    </div>
  );
}

/** Week columns of `CalendarHeatmap` that start a month and carry its name. */
const HEATMAP_MONTH_STARTS = new Set([0, 4, 9, 13, 17, 22]);

/**
 * `CalendarHeatmap` while its chunk loads: weekday initials (every other
 * row), `weeks` columns of seven day squares under their month names, and
 * the less-to-more key.
 */
export function CalendarHeatmapSkeleton({ weeks = 26 }: { weeks?: number }) {
  return (
    <div className="mt-4" aria-hidden="true">
      <div className="flex gap-1">
        <div className="grid shrink-0 grid-rows-7 gap-1 pr-1 pt-5">
          {Array.from({ length: 7 }, (_, index) => (
            <span key={index} className="flex items-center">{index % 2 === 0 && <Skeleton className="h-2.5 w-5 bg-gray-100" />}</span>
          ))}
        </div>
        <div className="grid min-w-0 flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
          {Array.from({ length: weeks }, (_, week) => (
            <div key={week} data-skeleton="heatmap-week" className="grid min-w-0 grid-rows-[1rem_repeat(7,minmax(0,1fr))] gap-1">
              <span className="flex items-center">{HEATMAP_MONTH_STARTS.has(week) && <Skeleton className="h-2.5 w-6 bg-gray-100" />}</span>
              {Array.from({ length: 7 }, (_, day) => <Skeleton key={day} className="aspect-square w-full max-w-6 rounded-[3px] bg-gray-100" />)}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5">
        <Skeleton className="h-2.5 w-8 bg-gray-100" />
        {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-3 w-3 rounded-[3px]" />)}
        <Skeleton className="h-2.5 w-8 bg-gray-100" />
      </div>
    </div>
  );
}

/** One side's all-time summary card: the margin ring beside its three figures. */
function SideSummarySkeleton() {
  return (
    <SkeletonCard>
      <HeadingSkeleton description={false} />
      <div className="mt-4 flex items-center gap-6">
        <Skeleton className="h-28 w-28 shrink-0 rounded-full sm:h-32 sm:w-32" />
        <div className="flex-1 space-y-3"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      </div>
    </SkeletonCard>
  );
}

/** The whole overall view before it arrives: section chips, the money table over the two side summaries, then the chart sections. */
export function OverallAnalysisSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <div className="flex gap-2 overflow-hidden py-2">
        {['w-20', 'w-24', 'w-28', 'w-20', 'w-24', 'w-28'].map((width, index) => (
          <Skeleton key={index} className={cn('h-10 shrink-0 rounded-full sm:h-9', width)} />
        ))}
      </div>
      <div className="space-y-3">
        <HeadingSkeleton />
        <MoneyAtAGlanceTableSkeleton />
        <div className="grid gap-4 lg:grid-cols-2">
          <SideSummarySkeleton />
          <SideSummarySkeleton />
        </div>
      </div>
      <OverallBodySkeleton />
    </div>
  );
}
