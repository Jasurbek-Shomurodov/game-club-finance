import { MetricGridSkeleton, Skeleton, SkeletonCard, metricGridClassName } from '@/components/PresentationFoundation';
import { ClosingStockGallerySkeleton } from './ClosingStockGallery';
import { StockGlanceSkeleton } from './StockGlance';

/**
 * Closing stock while the day loads: the five headline figures, the stock glance
 * (its three tiles over the three cards), then the
 * products card with its view switch, search, category chips and the picture
 * cards (the default view; a browser that chose the table gets its own
 * placeholder once the page is up). Keep it in step with ClosingStockPage.
 */
export function ClosingStockSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <MetricGridSkeleton count={5} className={`${metricGridClassName} sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-5`} />
      <StockGlanceSkeleton />
      <SkeletonCard padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 px-4 py-4 sm:px-5 md:flex-row md:items-center md:justify-between">
          <Skeleton className="h-6 w-32" />
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            <Skeleton className="h-11 w-44 rounded-xl max-sm:w-full" />
            <Skeleton className="h-9 w-full rounded-lg md:w-72" />
          </div>
        </div>
        <div className="flex gap-2 overflow-hidden border-b border-gray-100 px-4 py-3 sm:px-5">
          {[16, 24, 20, 28, 20].map((width, index) => <Skeleton key={index} className="h-8 shrink-0 rounded-full bg-gray-100" style={{ width: `${width * 4}px` }} />)}
        </div>
        <ClosingStockGallerySkeleton />
      </SkeletonCard>
    </div>
  );
}
