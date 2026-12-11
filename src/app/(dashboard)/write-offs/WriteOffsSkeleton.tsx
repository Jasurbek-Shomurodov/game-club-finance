import { HeadingSkeleton, InOutChartSkeleton, MetricGridSkeleton, Skeleton, SkeletonCard, TableSkeleton, metricGridClassName } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';

/**
 * Write-offs while the route loads: today's card, then the month ledger
 * (heading with the month picker, the figures, the day chart beside the
 * product list, and the table). Keep it in step with WriteOffsPage and
 * StockAdjustmentsLedger. `withCharged` adds the owner's fifth figure,
 * "Charged to staff" (215); admins and viewers have four.
 */
export function WriteOffsSkeleton({ withCharged = false }: { withCharged?: boolean }) {
  return (
    <div className="space-y-5" aria-hidden="true">
      <SkeletonCard padded={false} className="overflow-hidden">
        <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
          <HeadingSkeleton />
        </div>
        <TableSkeleton bare rows={2} columns={5} />
      </SkeletonCard>

      <HeadingSkeleton action />
      <MetricGridSkeleton count={withCharged ? 5 : 4} className={cn(metricGridClassName, withCharged ? 'lg:grid-cols-5' : 'lg:grid-cols-4')} />
      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <SkeletonCard>
          <HeadingSkeleton />
          <InOutChartSkeleton height={280} className="mt-3" />
        </SkeletonCard>
        <SkeletonCard>
          <HeadingSkeleton />
          <div className="mt-3 space-y-3">
            {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full rounded-lg bg-gray-100" />)}
          </div>
        </SkeletonCard>
      </div>
      <SkeletonCard padded={false} className="overflow-hidden">
        <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
          <HeadingSkeleton />
        </div>
        <TableSkeleton bare rows={6} columns={6} />
      </SkeletonCard>
    </div>
  );
}
