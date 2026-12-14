import { Skeleton } from '@/components/PresentationFoundation';
import { BarWriteOffsSectionSkeleton } from './BarWriteOffsSection';
import { CashShortagesSectionSkeleton } from './CashShortagesSection';
import { MonthSummaryCardSkeleton } from './MonthSummaryCard';
import { OwnerMoneyPoolsSkeleton } from './OwnerMoneyPools';
import { ReserveSectionSkeleton } from './ReserveSection';

/**
 * The owner's lower row (reserve, shortages, write-offs): one column, then all
 * of them in one row from `xl`. Shared with MoneyTakenPage so the skeleton
 * cannot drift; a card that is not there leaves no empty column.
 */
export function lowerRowClassName(count: number) {
  return count >= 3 ? 'grid gap-3 xl:grid-cols-3' : count === 2 ? 'grid gap-3 xl:grid-cols-2' : 'grid gap-3';
}

/**
 * Owner Profit while the route loads, in the page's layout (OWN-R01, OWN-R51):
 * the month card (both sides' line, then the Game Club and Bar panels), "Where
 * the money is now" (two groups of two tiles), then the reserve, shortages and
 * write-off cards in one row. The role is not known yet, so every card shows.
 * The withdrawal form is a dialog and the trend and the history are on the
 * History tab, so none of them is here. Keep it in step with MoneyTakenPage.
 */
export function OwnerProfitSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <MonthSummaryCardSkeleton />
      <OwnerMoneyPoolsSkeleton />
      <div className={lowerRowClassName(3)}>
        <ReserveSectionSkeleton />
        <CashShortagesSectionSkeleton />
        <BarWriteOffsSectionSkeleton />
      </div>
    </div>
  );
}

/** The withdrawal dialog's body while owner profit loads: the pool and source pickers, amount, note and the two other moves. */
export function WithdrawFormSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      {[0, 1].map((picker) => (
        <div key={picker} className="space-y-2">
          <Skeleton className="h-3 w-24 bg-gray-100" />
          <Skeleton className="h-11 w-full rounded-xl bg-gray-100" />
        </div>
      ))}
      <div className="space-y-2">
        <Skeleton className="h-3 w-32 bg-gray-100" />
        <div className="flex gap-2">
          <Skeleton className="h-12 flex-1 rounded-xl bg-gray-100" />
          <Skeleton className="h-12 w-24 rounded-xl bg-gray-100" />
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-20 bg-gray-100" />
        <Skeleton className="h-20 w-full rounded-xl bg-gray-100" />
      </div>
      <div className="space-y-2 border-t border-gray-100 pt-4">
        <Skeleton className="h-11 w-full rounded-xl bg-gray-100" />
        <Skeleton className="h-11 w-full rounded-xl bg-gray-100" />
      </div>
    </div>
  );
}
