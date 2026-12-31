import { HeadingSkeleton, Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { DailyCashMonthGlanceSkeleton } from './DailyCashMonthGlance';
import { OnlinePaymentsCardSkeleton } from './OnlinePaymentsCard';
import { PAYMENT_GRID } from './paymentGrid';

/**
 * Daily cash while the day loads, in one column like the page: the entry form
 * (date line, a row of amount fields with Terminal's button under it, a comment several lines high, the total beside
 * the buttons), the day's summary tiles in a row, its online payments, then the month at a glance.
 * The QR field with its lines, the line under a Terminal that comes from reports, Terminal's button and the online payments are there only when the page already
 * knows that the club has them: a card that comes is calmer than one that goes
 * away (CASH-R70). Keep it in step with DailyCashPage.
 */
export function DailyCashSkeleton({ showSummary = true, showOnlinePayments = false, showCount = false, showQr = false, showReports = false, showMonth = true }: { showSummary?: boolean; showOnlinePayments?: boolean; showCount?: boolean; showQr?: boolean; showReports?: boolean; showMonth?: boolean }) {
  return (
    <div className="space-y-4" aria-hidden="true">
      <SkeletonCard>
        <div className="flex items-center gap-3">
          <Skeleton className="h-3 w-10 bg-gray-100" />
          <Skeleton className="h-11 w-full max-w-56 rounded-xl" />
        </div>
        <div className={cn('mt-5 grid gap-4', PAYMENT_GRID[showQr ? 5 : 4])}>
          {(showQr ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]).map((index) => (
            <div key={index} className="space-y-2">
              <Skeleton className="h-3 w-24 bg-gray-100" />
              <Skeleton className="h-11 w-full rounded-xl" />
              {/* Terminal's button that counts the online payments. */}
              {showCount && index === 1 && <Skeleton className="h-9 w-28 rounded-xl bg-gray-100" />}
              {((showQr && (index === 1 || index === 2)) || (showReports && index === 1)) && <Skeleton className="h-3 w-40 max-w-full bg-gray-100" />}
              {showQr && index === 2 && <Skeleton className="h-3 w-48 max-w-full bg-gray-100" />}
            </div>
          ))}
        </div>
        <div className="mt-5 space-y-2">
          <Skeleton className="h-3 w-32 bg-gray-100" />
          <Skeleton className="h-24 w-full rounded-xl bg-gray-100" />
        </div>
        <div className="mt-5 flex flex-col gap-4 border-t border-gray-200 pt-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <Skeleton className="h-3 w-40 bg-gray-100" />
            <Skeleton className="h-9 w-48 max-w-full rounded-lg" />
          </div>
          <Skeleton className="h-12 w-full rounded-xl sm:w-40" />
        </div>
      </SkeletonCard>
      {showSummary && (
        <SkeletonCard>
          <HeadingSkeleton />
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[0, 1, 2].map((index) => <Skeleton key={index} className="h-16 rounded-xl bg-gray-100" />)}
          </div>
        </SkeletonCard>
      )}
      {showOnlinePayments && <OnlinePaymentsCardSkeleton />}
      {showMonth && <DailyCashMonthGlanceSkeleton />}
    </div>
  );
}
