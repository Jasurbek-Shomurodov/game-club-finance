import { ChartCardHeadingSkeleton, HeadingSkeleton, InOutChartSkeleton, MetricGridSkeleton, SkeletonCard, TableSkeleton, metricGridClassName } from '@/components/PresentationFoundation';
import { TopProductsSkeleton } from '@/components/stock-adjustments/TopProductsSkeleton';
import { cn } from '@/lib/utils';

/**
 * Write-offs while the route loads: today's card, then the month ledger
 * (heading with the month picker, the figures, the day chart beside the
 * product list, and the table). Keep it in step with WriteOffsPage and
 * StockAdjustmentsLedger. `owner` adds what only the owner sees: the fifth
 * figure and the column "Charged to staff" (215), and the cost columns.
 * A note's column comes only with a note, so none is drawn.
 */
export function WriteOffsSkeleton({ owner = false }: { owner?: boolean }) {
  return (
    <div className="space-y-5" aria-hidden="true">
      <SkeletonCard padded={false} className="overflow-hidden">
        <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
          <HeadingSkeleton />
        </div>
        <TableSkeleton bare rows={2} columns={owner ? 4 : 3} />
      </SkeletonCard>

      <HeadingSkeleton action />
      <MetricGridSkeleton count={owner ? 5 : 4} className={cn(metricGridClassName, owner ? 'lg:grid-cols-5' : 'lg:grid-cols-4')} />
      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <SkeletonCard className="flex flex-col">
          <ChartCardHeadingSkeleton descriptionLines={1} />
          <InOutChartSkeleton fill height={280} className="mt-3" />
        </SkeletonCard>
        <SkeletonCard>
          <ChartCardHeadingSkeleton descriptionLines={1} />
          <TopProductsSkeleton />
        </SkeletonCard>
      </div>
      <SkeletonCard padded={false} className="overflow-hidden">
        <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
          <HeadingSkeleton />
        </div>
        <TableSkeleton bare rows={6} columns={owner ? 6 : 4} />
      </SkeletonCard>
    </div>
  );
}
