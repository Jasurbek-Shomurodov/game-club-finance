import { ChartCardHeadingSkeleton, DonutCardSkeleton, HeadingSkeleton, InOutChartCardSkeleton, InOutChartSkeleton, MetricGridSkeleton, Skeleton, SkeletonCard, TableSkeleton, metricGridClassName } from '@/components/PresentationFoundation';
import { TopProductsSkeleton } from '@/components/stock-adjustments/TopProductsSkeleton';
import { cn } from '@/lib/utils';
import type { ReportsView } from './ReportsTabs';

/** Tiles per row from `sm` up follow how many there are, so a row never ends in a lone tile or an empty cell. */
const WIDE_COLUMNS: Record<number, string> = {
  1: 'sm:grid-cols-1',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-4',
  // Five: three to a row then two wider ones until there is room for all five.
  5: 'sm:grid-cols-6 sm:[&>*]:col-span-2 sm:[&>*:nth-last-child(-n+2)]:col-span-3 lg:grid-cols-5 lg:[&>*]:col-span-1 lg:[&>*:nth-last-child(-n+2)]:col-span-1',
};

/** Grid of money tiles: two to a line on phones (an odd last one full width), then by count. */
export function moneyTilesGridClassName(count: number): string {
  return cn(metricGridClassName, WIDE_COLUMNS[Math.min(Math.max(count, 1), 5)]);
}

/**
 * The where-the-money tiles on a phone: one to a line, since each holds a list of method lines
 * (name and amount) that two to a line would squeeze to nothing.
 */
export const whereaboutsStackClassName = 'max-sm:grid-cols-1 max-sm:[&>*]:!col-span-1';

/** `count` soft stat tiles in the money-tile grid. */
export function MoneyTilesSkeleton({ count, tall = false, className }: {
  count: number;
  /**
   * The where-the-money tiles: a label with a second line over the figure (about 80px), then up to
   * six 36px lines under it ("With the admin"'s Game Club line, each payment method's tappable line
   * and its Bar till line): about 315px, so `h-80`.
   */
  tall?: boolean;
  className?: string;
}) {
  return (
    <div className={cn(moneyTilesGridClassName(count), tall && whereaboutsStackClassName, className)} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => <Skeleton key={index} className={cn('rounded-xl bg-gray-100', tall ? 'h-80' : 'h-16')} />)}
    </div>
  );
}

/** A card with a small heading over a row of money tiles (where the money is). */
function MoneyTilesCardSkeleton({ count, description = false, tall = false, action = false }: {
  count: number;
  description?: boolean;
  /** The where-the-money tiles (see `MoneyTilesSkeleton`). */
  tall?: boolean;
  /** The heading has a button (the owner's "Put in"). */
  action?: boolean;
}) {
  return (
    <SkeletonCard>
      <HeadingSkeleton description={description} action={action} />
      <MoneyTilesSkeleton count={count} tall={tall} className="mt-3" />
    </SkeletonCard>
  );
}

/**
 * The closeout card: heading with export, the search and filter line (on phones the search, then
 * the category and method menus side by side, then the open/closed chips), then day-grouped entries.
 */
export function CloseoutTableSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-surface shadow-card" aria-hidden="true">
      <div className="space-y-3 p-5">
        <HeadingSkeleton action />
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <Skeleton className="h-10 rounded-xl lg:w-72" />
          <div className="grid grid-cols-2 gap-2 lg:flex">
            <Skeleton className="h-10 rounded-xl lg:w-52" />
            <Skeleton className="h-10 rounded-xl lg:w-48" />
          </div>
          <Skeleton className="h-8 rounded-full lg:ml-auto lg:w-72" />
        </div>
      </div>
      <TableSkeleton bare rows={8} columns={6} />
    </div>
  );
}

/**
 * Reports while the route loads, in the shape of the view being opened.
 * Closeout: the four period totals and the bar's money now, where the money is (its method lines open
 * each method's breakdown), the day-by-day chart beside the spending donut and
 * the closeout table.
 * Write-offs: the owner's ledger (five figures with "Charged to staff", the
 * chart beside the top products, the table). Keep it in step with ReportsPage and
 * StockAdjustmentsLedger. Collected money is a page of its own (CollectedSkeleton).
 */
export function ReportsSkeleton({ view = 'closeout', whereabouts = 3 }: {
  view?: ReportsView;
  /** Places shown in "where the money is": three for an owner (with the reserve and its "Put in"), two for everyone else. */
  whereabouts?: 2 | 3;
}) {
  if (view === 'writeOffs') {
    // The owner's ledger: losses, shortage, expired, corrections and "Charged to staff" (215),
    // the day chart (filling its card) beside the products it keeps happening to, then the table
    // under its heading: product, date, reason, charged to staff, quantity, value at cost.
    return (
      <div className="space-y-5">
        <MetricGridSkeleton count={5} className={cn(metricGridClassName, 'lg:grid-cols-5')} />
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
          <TableSkeleton bare rows={8} columns={6} />
        </SkeletonCard>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {/* Collected, Game Club expenses, Game Club left, Bar sales and Bar money now, each with room for the two lines under the last one's figure. */}
      <MetricGridSkeleton count={5} className={moneyTilesGridClassName(5)} />
      <MoneyTilesCardSkeleton count={whereabouts} description tall action={whereabouts === 3} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <InOutChartCardSkeleton />
        {/* The spending donut: three categories is the usual month, each row opening its expenses. */}
        <DonutCardSkeleton rows={3} chevron />
      </div>
      <CloseoutTableSkeleton />
    </div>
  );
}
