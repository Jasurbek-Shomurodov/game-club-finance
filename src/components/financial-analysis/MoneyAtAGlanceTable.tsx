'use client';

import { useMemo } from 'react';
import {
  Banknote,
  CalendarArrowUp,
  Coins,
  PiggyBank,
  Receipt,
  Scale,
  Table2,
  TrendingUp,
  TriangleAlert,
  Users,
  Wallet,
  ArrowUpFromLine,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  DataTable,
  HeadingSkeleton,
  IconChip,
  LoadErrorAlert,
  Skeleton,
  SkeletonCard,
  TappableSurface,
  metricToneClassName,
  type DataTableColumn,
  type Tone,
} from '@/components/PresentationFoundation';
import { ChartCard } from '@/components/dashboard/ChartCard';
import { useClub } from '@/components/layout/DashboardShell';
import { canAccessPath } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { capitalizeFirst, formatCurrency, formatDate, formatDollars, formatYearMonth } from '@/lib/formatters';
import type { DateRange } from '@/lib/detailLinks';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import type { AnalysisIndicators } from '@/lib/calculations/financialAnalysis';
import { buildOwnerProfitHistory, buildOwnerProfitMonth } from '@/lib/calculations/ownerProfitView';
import { buildReserveView } from '@/lib/calculations/reserveView';
import {
  buildMoneyAtAGlance,
  investedBySide,
  ownerGlanceFromMonth,
  ownerGlanceFromTotals,
  reserveGlanceFromView,
  type GlanceCell,
  type GlanceGroup,
  type GlanceRow,
  type GlanceRowKey,
  type GlanceSide,
  type MoneyAtAGlance,
} from '@/lib/calculations/moneyAtAGlance';
import type { OpenDebtsRead, OwnerMoneyRead } from './useOwnerMoney';

/** What each row is about, on its icon tile (`tone.ts`): money in and left green, money out red, the reserve purple, an overdrawn month yellow. */
const ROW_ICONS: Record<GlanceRowKey, { icon: LucideIcon; tone: Tone }> = {
  moneyIn: { icon: Banknote, tone: 'success' },
  spent: { icon: Receipt, tone: 'danger' },
  invested: { icon: TrendingUp, tone: 'neutral' },
  profit: { icon: Scale, tone: 'success' },
  earned: { icon: Coins, tone: 'success' },
  withdrawn: { icon: ArrowUpFromLine, tone: 'danger' },
  reserved: { icon: PiggyBank, tone: 'reserve' },
  carried: { icon: CalendarArrowUp, tone: 'info' },
  overdrawn: { icon: TriangleAlert, tone: 'warning' },
  left: { icon: Wallet, tone: 'success' },
  reserveHeld: { icon: PiggyBank, tone: 'reserve' },
  openDebts: { icon: Users, tone: 'danger' },
};

/** The table bleeds to the card's edges, so its outer cells take the card's padding. */
const FIRST_CELL = 'pl-4 sm:pl-5';
const LAST_CELL = 'pr-4 sm:pr-5';
const AMOUNT_CELL = 'w-px whitespace-nowrap';

/** One side's figure: right-aligned with its unit, tappable when a page stands behind it, "—" when the side has none. */
function GlanceAmount({ row, side, cell, rowLabel, sideLabel, currency, result }: {
  row: GlanceRow;
  side: GlanceSide;
  cell: GlanceCell | null;
  rowLabel: string;
  sideLabel: string;
  currency: string;
  result: boolean;
}) {
  const t = useTranslations('financialAnalysis.glance');
  if (row.pending) return <Skeleton className="ml-auto h-4 w-20 sm:w-28" />;
  if (!cell) {
    return (
      <>
        <span aria-hidden="true" className="text-gray-400">—</span>
        <span className="sr-only">{t('noFigure')}</span>
      </>
    );
  }
  const amount = formatCurrency(cell.amount);
  const figure = (
    <span className={cn('tabular-nums', result ? 'font-semibold' : 'font-medium', metricToneClassName[cell.tone])}>
      {amount}
      <span className="text-xs font-medium text-gray-500 max-sm:hidden"> {currency}</span>
    </span>
  );
  const dollars = side === 'gameClub' && row.usdHeld !== undefined
    ? <span className="block text-xs text-gray-500">{t('dollarsHeld', { amount: formatDollars(row.usdHeld) })}</span>
    : null;
  if (cell.href) {
    return (
      <TappableSurface
        href={cell.href}
        fit
        chevron={false}
        label={t('cellLabel', { row: rowLabel, side: sideLabel, amount: `${amount} ${currency}` })}
        className="-my-1 -mr-2 ml-auto rounded-lg px-2 py-1 text-right hover:bg-gray-100"
      >
        {figure}
        {dollars}
      </TappableSurface>
    );
  }
  return <span className="block text-right">{figure}{dollars}</span>;
}

/**
 * Financial Analysis' "Money at a glance" (FA-R40 to FA-R42): one table, a
 * game club and a bar column (never added together), grouped into the
 * period, the owner money and today. Each figure opens the page behind it
 * where the member may open one. A failed owner or debts read shows its own
 * alert with Retry under the table; the other groups still show.
 */
export function MoneyAtAGlanceTable({ glance, periodLabel, description, owner, debts, currency, className }: {
  glance: MoneyAtAGlance;
  /** The first group's heading: the month's name, or "Since {date}". */
  periodLabel: string;
  description: string;
  owner?: { error: boolean; retrying: boolean; onRetry: () => void };
  debts?: { error: boolean; retrying: boolean; onRetry: () => void };
  currency: string;
  className?: string;
}) {
  const t = useTranslations('financialAnalysis.glance');
  const td = useTranslations('dashboard');
  const sideLabels: Record<GlanceSide, string> = { gameClub: td('gameClub'), bar: td('bar') };
  const groupLabels: Record<GlanceGroup, string> = { period: periodLabel, owner: t('groupOwner'), today: t('groupToday') };
  const rowLabel = (key: GlanceRowKey) => t(`rows.${key}.label`);
  // The owner rows should add up to Left to take; if a side's do not, say so rather than show a sum that silently misses.
  const ownerGaps = glance.ownerGap
    ? (['gameClub', 'bar'] as const).filter((side) => Math.round(glance.ownerGap?.[side] ?? 0) !== 0)
    : [];

  const amountColumn = (side: GlanceSide, last: boolean): DataTableColumn<GlanceRow> => ({
    key: side,
    align: 'right',
    className: cn(AMOUNT_CELL, last && LAST_CELL),
    header: (
      <>
        {sideLabels[side]}
        <span className="sm:hidden">, {currency}</span>
      </>
    ),
    render: (row) => (
      <GlanceAmount
        row={row}
        side={side}
        cell={row[side]}
        rowLabel={rowLabel(row.key)}
        sideLabel={sideLabels[side]}
        currency={currency}
        result={row.result}
      />
    ),
  });

  const columns: DataTableColumn<GlanceRow>[] = [
    {
      key: 'item',
      header: t('item'),
      className: FIRST_CELL,
      render: (row) => {
        const { icon, tone } = ROW_ICONS[row.key];
        return (
          <div className={cn('flex min-w-0 items-start gap-2.5', row.nested && 'pl-4 sm:pl-6')}>
            <IconChip icon={icon} tone={tone} size={row.nested ? 'xs' : 'sm'} className="mt-0.5 max-[380px]:hidden" />
            <div className="min-w-0">
              <p className={cn('text-sm text-gray-950 hyphens-auto', row.result ? 'font-semibold' : 'font-medium')}>{rowLabel(row.key)}</p>
              <p className="text-xs leading-4 text-gray-500 hyphens-auto">{t(`rows.${row.key}.sub`)}</p>
            </div>
          </div>
        );
      },
    },
    amountColumn('gameClub', false),
    amountColumn('bar', true),
  ];

  return (
    <ChartCard
      title={t('title')}
      description={description}
      help={t('help')}
      action={<IconChip icon={Table2} tone="neutral" size="sm" />}
      className={className}
    >
      <DataTable
        className="-mx-4 mt-3 sm:-mx-5"
        columns={columns}
        data={glance.rows}
        keyExtractor={(row) => row.key}
        groups={glance.groups.map((group) => ({
          key: group,
          header: groupLabels[group],
          rows: glance.rows.filter((row) => row.group === group),
          className: cn(FIRST_CELL, LAST_CELL),
        }))}
        rowClassName={(row) => (row.result ? 'bg-gray-50' : undefined)}
        // Two amount columns fit any width (labels wrap), so the table never scrolls and needs no scroll region of its own.
        minWidth={0}
        bare
        dense
      />
      {ownerGaps.length > 0 && (
        <div className="mt-3 space-y-1">
          {ownerGaps.map((side) => (
            <p key={side} data-glance="owner-gap" className="text-xs text-gray-500">
              {t('ownerGap', { amount: `${formatCurrency(glance.ownerGap?.[side] ?? 0)} ${currency}`, side: sideLabels[side] })}
            </p>
          ))}
        </div>
      )}
      {(owner?.error || debts?.error) && (
        <div className="mt-3 space-y-2">
          {owner?.error && (
            <LoadErrorAlert retrying={owner.retrying} onRetry={owner.onRetry}>{t('ownerLoadError')}</LoadErrorAlert>
          )}
          {debts?.error && (
            <LoadErrorAlert retrying={debts.retrying} onRetry={debts.onRetry}>{t('debtsLoadError')}</LoadErrorAlert>
          )}
        </div>
      )}
    </ChartCard>
  );
}

/**
 * The table over figures the view already has: the period's indicators and
 * expense rows (null indicators while they load), the owner money read
 * (`useOwnerMoney`) and what customers owe (`useOpenDebtsTotal`), both held by
 * the view. In the monthly view
 * the owner rows are that month's (`buildOwnerProfitMonth`); in the overall
 * view all time (`buildOwnerProfitHistory`'s totals). The reserve and the
 * debts are as of the business today in both.
 */
export function MoneyAtAGlanceCard({ scope, range, businessToday, indicators, expenseRows, owner, debts, locale, currency, className }: {
  scope: 'month' | 'overall';
  range: DateRange;
  businessToday: string;
  indicators: AnalysisIndicators | null;
  expenseRows: ExpenseRow[];
  owner: OwnerMoneyRead;
  debts: OpenDebtsRead;
  locale: string;
  currency: string;
  className?: string;
}) {
  const t = useTranslations('financialAnalysis.glance');
  const { role, featureAccess } = useClub();
  const invested = useMemo(() => investedBySide(expenseRows), [expenseRows]);
  const ownerData = owner.data;
  const month = range.from.slice(0, 7);
  const ownerFigures = useMemo(() => {
    if (!ownerData) return null;
    const reserveView = buildReserveView(ownerData, { asOf: businessToday });
    const glance = scope === 'month'
      ? ownerGlanceFromMonth(buildOwnerProfitMonth(ownerData, { month, collected: null }))
      : ownerGlanceFromTotals(buildOwnerProfitHistory(ownerData, businessToday.slice(0, 7)).totals, reserveView.balances);
    return { glance, reserve: reserveGlanceFromView(reserveView) };
  }, [businessToday, month, ownerData, scope]);

  const glance = useMemo(() => {
    const ownerPending = owner.enabled && !owner.error && !ownerFigures;
    return buildMoneyAtAGlance({
      scope,
      range,
      indicators,
      invested,
      owner: ownerPending ? 'loading' : ownerFigures?.glance ?? null,
      reserve: ownerPending ? 'loading' : ownerFigures?.reserve ?? null,
      openDebts: debts.error ? null : debts.total ?? 'loading',
      canOpen: (path) => canAccessPath(role, featureAccess, path),
    });
  }, [debts.error, debts.total, featureAccess, indicators, invested, owner.enabled, owner.error, ownerFigures, range, role, scope]);

  const periodLabel = scope === 'month'
    ? capitalizeFirst(formatYearMonth(month, locale), locale)
    : t('groupOverall', { date: formatDate(range.from, locale) });

  return (
    <MoneyAtAGlanceTable
      glance={glance}
      periodLabel={periodLabel}
      description={t(scope === 'month' ? 'descMonth' : 'descOverall')}
      owner={owner.enabled ? { error: owner.error, retrying: owner.retrying, onRetry: () => void owner.reload() } : undefined}
      debts={{ error: debts.error, retrying: debts.retrying, onRetry: () => void debts.reload() }}
      currency={currency}
      className={className}
    />
  );
}

/**
 * Rows per group while the table loads: the period (money in, spent, invested,
 * profit), the owner money (earned, withdrawn, put in the reserve, moved, left)
 * and today (in the reserve, owed). Without `owner_profit` there is no owner
 * group and today holds only what customers owe.
 */
const SKELETON_GROUPS = { withOwner: [4, 5, 2], withoutOwner: [4, 1] } as const;

/** The table while it loads: heading, the column header, then each group's heading over its rows (a label over its note and two amounts). */
export function MoneyAtAGlanceTableSkeleton({ withOwner = true, className }: {
  /** The member sees owner money (`owner_profit`): the owner group and the reserve row. The route placeholder assumes it. */
  withOwner?: boolean;
  className?: string;
}) {
  const groups = withOwner ? SKELETON_GROUPS.withOwner : SKELETON_GROUPS.withoutOwner;
  return (
    <SkeletonCard className={className}>
      <div className="flex items-start gap-4">
        <HeadingSkeleton className="flex-1" />
        <Skeleton className="h-7 w-7 shrink-0 rounded-lg" />
      </div>
      <div className="mt-4 space-y-3" aria-hidden="true">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-3 w-12 bg-gray-100" />
          <div className="flex gap-6">
            <Skeleton className="h-3 w-20 bg-gray-100" />
            <Skeleton className="h-3 w-12 bg-gray-100" />
          </div>
        </div>
        {groups.map((rows, group) => (
          <div key={group} className="space-y-3">
            <Skeleton data-skeleton="glance-heading" className="h-3 w-24 bg-gray-100" />
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} data-skeleton="glance-row" className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Skeleton className="h-7 w-7 shrink-0 rounded-lg" />
                  <div className="min-w-0 space-y-1.5">
                    <Skeleton className="h-3 w-28 max-w-full" />
                    <Skeleton className="h-3 w-40 max-w-full bg-gray-100" />
                  </div>
                </div>
                <div className="flex gap-6">
                  <Skeleton className="h-4 w-20 sm:w-28" />
                  <Skeleton className="h-4 w-16 sm:w-24" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}
