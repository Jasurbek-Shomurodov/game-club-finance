import { FormSkeleton, TableSkeleton } from '@/components/PresentationFoundation';
import { OwnerMoneyPoolsSkeleton } from './OwnerMoneyPools';
import { OwnerProfitTrendSkeleton } from './OwnerProfitTrend';
import { ProfitSideCardSkeleton } from './ProfitSideCard';
import { ReserveSectionSkeleton } from './ReserveSection';

/**
 * Owner Profit while the route loads: the "where the money is" row (month
 * profit, collected money, the reserve), then the withdrawal form (first on
 * small screens, a side column on wide ones) beside the Game Club and Bar
 * cards, the breakdown table, the six-month trend, the reserve, shortages and
 * write-off cards and the history. Keep it in step with MoneyTakenPage.
 */
export function OwnerProfitSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <OwnerMoneyPoolsSkeleton />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_32rem] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_42rem]">
        <FormSkeleton className="xl:col-start-2 xl:row-start-1" />
        <div className="min-w-0 space-y-5 xl:col-start-1 xl:row-start-1">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
            <ProfitSideCardSkeleton />
            <ProfitSideCardSkeleton />
          </div>
          <TableSkeleton rows={6} columns={5} />
          <OwnerProfitTrendSkeleton />
          <ReserveSectionSkeleton />
          <TableSkeleton rows={2} columns={3} />
          <TableSkeleton rows={1} columns={3} />
          <TableSkeleton rows={5} columns={4} />
        </div>
      </div>
    </div>
  );
}
