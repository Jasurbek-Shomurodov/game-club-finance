import { MetricGridSkeleton, TableSkeleton, metricGridClassName } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { CollectedGlanceSkeleton, CollectedSplitSkeleton } from './CollectedGlance';
import { CollectedBarCardSkeleton } from './CollectedBarCard';
import { CollectedNowCardSkeleton } from './CollectedNowCard';

/**
 * The Collected page while it loads: what the collector holds now (the total,
 * three methods and the bar, with the heading's buttons), the bar's five figures
 * for the period, the period's four totals, the split bar, its chart and two donuts and the list (date, person, three
 * methods, the bar and the total). Keep it in step with CollectedPage and
 * CollectedTab.
 */
export function CollectedSkeleton({ nowTiles = 5 }: {
  /** Tiles in "With the collector now": the total, each method shown and the bar. */
  nowTiles?: number;
}) {
  return (
    <div className="space-y-5">
      <CollectedNowCardSkeleton count={nowTiles} />
      <CollectedBarCardSkeleton />
      <MetricGridSkeleton count={4} className={cn(metricGridClassName, 'sm:grid-cols-2 xl:grid-cols-4')} />
      <CollectedSplitSkeleton />
      <CollectedGlanceSkeleton />
      <TableSkeleton rows={6} columns={7} />
    </div>
  );
}
