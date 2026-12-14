import { Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { OwnerProfitTrendSkeleton } from './OwnerProfitTrend';

/**
 * The history card while it loads: the heading, the side filter chips, the row
 * of month cards and the collapsed month rows. Keep it in step with WithdrawalHistory.
 */
export function WithdrawalHistorySkeleton() {
  return (
    <SkeletonCard padded={false} className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-64 max-w-full bg-gray-100" />
          </div>
        </div>
        <div className="flex gap-2">
          {[12, 22, 12].map((width, index) => (
            <Skeleton key={index} className="h-8 shrink-0 rounded-full bg-gray-100" style={{ width: `${width * 4}px` }} />
          ))}
        </div>
        <div>
          <Skeleton className="h-3 w-32 bg-gray-100" />
          <div className="mt-2 flex gap-2 overflow-hidden">
            {[0, 1, 2].map((index) => (
              <div key={index} className="w-44 shrink-0 space-y-1.5 rounded-xl border border-gray-100 px-3 py-2">
                <Skeleton className="h-3 w-20 bg-gray-100" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-3 w-32 bg-gray-100" />
                <Skeleton className="h-3 w-32 bg-gray-100" />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="divide-y divide-gray-100">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-16 bg-gray-100" />
            </div>
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-5 w-8 bg-gray-100" />
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}

/**
 * Owner Profit's history tab while it loads (route and in-page): the six-month
 * trend card, then the history card. Keep it in step with OwnerProfitHistoryPage.
 */
export function OwnerProfitHistorySkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <OwnerProfitTrendSkeleton />
      <WithdrawalHistorySkeleton />
    </div>
  );
}
