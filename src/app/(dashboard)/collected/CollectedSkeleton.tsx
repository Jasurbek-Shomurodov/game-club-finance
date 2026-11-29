import { MetricGridSkeleton, TableSkeleton, metricGridClassName } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { CollectedGlanceSkeleton, CollectedSplitSkeleton } from './CollectedGlance';
import { CollectedNowCardSkeleton } from './CollectedNowCard';

/**
 * The Collected page while it loads: what the collector holds now (the total
 * and three methods, with the heading's buttons), the period's four totals,
 * the split bar, its two charts and the list. Keep it in step with
 * CollectedPage and CollectedTab.
 */
export function CollectedSkeleton({ nowTiles = 4 }: {
  /** Tiles in "With the collector now": the total and each method shown. */
  nowTiles?: number;
}) {
  return (
    <div className="space-y-5">
      <CollectedNowCardSkeleton count={nowTiles} />
      <MetricGridSkeleton count={4} className={cn(metricGridClassName, 'sm:grid-cols-2 xl:grid-cols-4')} />
      <CollectedSplitSkeleton />
      <CollectedGlanceSkeleton />
      <TableSkeleton rows={6} columns={6} />
    </div>
  );
}
