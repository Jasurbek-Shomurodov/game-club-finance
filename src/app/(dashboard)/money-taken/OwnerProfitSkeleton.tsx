import { FormSkeleton, HeadingSkeleton, SkeletonCard, TableSkeleton } from '@/components/PresentationFoundation';
import { BarWriteOffsSectionSkeleton } from './BarWriteOffsSection';
import { CashShortagesSectionSkeleton } from './CashShortagesSection';
import { OwnerMoneyPoolsSkeleton } from './OwnerMoneyPools';
import { ProfitSideCardSkeleton } from './ProfitSideCard';
import { ReserveSectionSkeleton } from './ReserveSection';

/** The breakdown table's rows inside its card, while the month or its collected money loads. */
export function BreakdownTableSkeleton() {
  return <TableSkeleton bare rows={6} columns={5} />;
}

/**
 * Owner Profit while the route loads, in the page's layout (OWN-R01): the
 * "where the money is" row (month profit, collected money, the reserve), then
 * the withdrawal form (first on small screens, a sticky side column from 1440px)
 * beside the left column: the Game Club and Bar cards, the breakdown card, the
 * reserve, shortages and write-off cards. The trend and the history are on the
 * History tab. Keep it in step with MoneyTakenPage.
 */
export function OwnerProfitSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <OwnerMoneyPoolsSkeleton />
      <div className={OWNER_PROFIT_COLUMNS}>
        <FormSkeleton className={FORM_COLUMN} />
        <div className={LEFT_COLUMN}>
          <div className={SIDE_CARDS_GRID}>
            <ProfitSideCardSkeleton />
            <ProfitSideCardSkeleton />
          </div>
          <SkeletonCard padded={false} className="overflow-hidden">
            <HeadingSkeleton className="px-4 py-4 sm:px-5" />
            <BreakdownTableSkeleton />
          </SkeletonCard>
          <ReserveSectionSkeleton />
          <CashShortagesSectionSkeleton />
          <BarWriteOffsSectionSkeleton />
        </div>
      </div>
    </div>
  );
}

/*
 * The page's two columns for the owner, shared with MoneyTakenPage so the
 * skeleton cannot drift. They start at 1440px, not `xl`: at 1280 the sidebar
 * and a 32rem form leave the left column about 430px, too narrow for the two
 * side cards or the breakdown table, so below 1440 the page is one column.
 */
export const OWNER_PROFIT_COLUMNS = 'grid gap-5 min-[1440px]:grid-cols-[minmax(0,1fr)_32rem] min-[1440px]:items-start 2xl:grid-cols-[minmax(0,1fr)_36rem]';
/** The form's place: the right column from 1440px. */
export const FORM_COLUMN = 'min-[1440px]:col-start-2 min-[1440px]:row-start-1';
/** The real form also sticks under the top bar there and scrolls on its own when taller than the screen. */
export const FORM_STICKY = 'h-fit min-[1440px]:sticky min-[1440px]:top-20 min-[1440px]:max-h-[calc(100dvh-6rem)] min-[1440px]:overflow-y-auto min-[1440px]:overscroll-contain';
/** Everything else: the left column from 1440px. */
export const LEFT_COLUMN = 'min-w-0 space-y-5 min-[1440px]:col-start-1 min-[1440px]:row-start-1';

/** The Game Club and Bar cards: side by side while each keeps 18rem, one under the other below that; rows share their height. */
export const SIDE_CARDS_GRID = 'stagger grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3';
