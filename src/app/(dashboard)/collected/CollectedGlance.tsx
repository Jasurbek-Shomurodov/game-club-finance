'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { Card, DonutCardSkeleton, DonutSkeleton, InOutChartCardSkeleton, InOutChartSkeleton, SectionHeading, Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { ChartCard, ChartEmpty, chartColors } from '@/components/dashboard/ChartCard';
import { toDonutSlices, toPaymentMethodSlices } from '@/components/charts/donutSlices';
import { loadChart } from '@/components/charts/lazyChart';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import {
  COLLECTED_TAKEN_KEY,
  COLLECTED_TO_RESERVE_KEY,
  collectedSpendingByCategory,
  type CollectedMethod,
  type CollectedMoneyMove,
  type CollectedMoneySummary,
} from '@/lib/calculations/collectedMoney';
import { collectedFlowByDay } from '@/lib/calculations/pageGlance';
import { formatDateShort } from '@/lib/formatters';

const DailyInOutChart = dynamic(() => loadChart(() => import('@/components/charts/DailyInOutChart').then((module) => module.DailyInOutChart)), {
  ssr: false,
  loading: () => <InOutChartSkeleton height={200} />,
});
const DonutBreakdown = dynamic(() => loadChart(() => import('@/components/charts/DonutBreakdown').then((module) => module.DonutBreakdown)), {
  ssr: false,
  loading: () => <DonutSkeleton />,
});

/**
 * Collected money over time (taken in against paid out or moved to the
 * reserve, per day), then how it came in by payment method beside where it
 * went: the expense categories it paid and what moved to the reserve.
 */
export function CollectedGlance({ moves, summary, methods, methodLabel, expenseCategories, categoryLabel, onSelectSpending }: {
  /** The period's Game Club moves. */
  moves: readonly CollectedMoneyMove[];
  summary: CollectedMoneySummary;
  methods: readonly CollectedMethod[];
  methodLabel: (method: CollectedMethod) => string;
  /** Each paid expense's category, by expense id. */
  expenseCategories: ReadonlyMap<string, string>;
  categoryLabel: (category: string) => string;
  /** A "where it went" slice: an expense category, `COLLECTED_TO_RESERVE_KEY` or `COLLECTED_TAKEN_KEY`. */
  onSelectSpending: (key: string) => void;
}) {
  const t = useTranslations('glance.collected');
  const tg = useTranslations('glance');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const currency = tc('currency');
  const days = useMemo(
    () => collectedFlowByDay(moves).map((day) => ({ date: day.date, label: formatDateShort(day.date, locale), income: day.collected, expenses: day.out })),
    [locale, moves],
  );
  const slices = useMemo(
    // Each method keeps its own colour (cash teal, terminal magenta, card lime, PlayStation pink).
    () => toPaymentMethodSlices(methods.map((method) => ({ key: method, label: methodLabel(method), value: summary.collected[method] })), { key: 'other', label: tg('other') }),
    [methodLabel, methods, summary.collected, tg],
  );
  const spendingSlices = useMemo(
    () => toDonutSlices(
      collectedSpendingByCategory(moves, expenseCategories).map(({ category, value }) => ({
        key: category,
        label: category === COLLECTED_TO_RESERVE_KEY ? t('toReserve') : category === COLLECTED_TAKEN_KEY ? t('takenByOwner') : categoryLabel(category),
        value,
      })),
      { key: 'other', label: tg('other') },
      onSelectSpending,
    ),
    [categoryLabel, expenseCategories, moves, onSelectSpending, t, tg],
  );
  if (!summary.collected.total) return null;

  return (
    <div className="space-y-4">
      <ChartCard title={t('chartTitle')} description={t('chartDescription')}>
        <div className="mt-4">
          <DailyInOutChart
            data={days}
            incomeLabel={t('in')}
            expensesLabel={t('out')}
            legendLabel={t('chartTitle')}
            incomeColor={chartColors.success}
            expensesColor={chartColors.purple}
            currency={currency}
            locale={locale}
            height={200}
          />
        </div>
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card as="section">
          <SectionHeading size="sm" title={t('methodTitle')} description={t('methodDescription')} />
          <div className="mt-4">
            <DonutBreakdown size="sm" slices={slices} total={summary.collected.total} totalLabel={t('in')} currency={currency} locale={locale} />
          </div>
        </Card>
        <ChartCard title={t('spendingTitle')} description={t('spendingDescription')}>
          {spendingSlices.length === 0 ? <ChartEmpty className="mt-4" title={t('spendingEmpty')} /> : (
            <div className="mt-4">
              <DonutBreakdown
                size="sm"
                slices={spendingSlices}
                total={spendingSlices.reduce((sum, slice) => sum + slice.value, 0)}
                totalLabel={t('out')}
                currency={currency}
                locale={locale}
              />
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

/** The collected chart, then the payment-method and "where it went" donuts, while the period loads. */
export function CollectedGlanceSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <InOutChartCardSkeleton height={200} />
      <div className="grid gap-4 lg:grid-cols-2">
        <DonutCardSkeleton />
        <DonutCardSkeleton rows={3} chevron />
      </div>
    </div>
  );
}

/** The one-line "paid out / reserve / still held" split bar above the glance. */
export function CollectedSplitSkeleton() {
  return (
    <SkeletonCard padded={false} className="p-3 sm:p-4">
      <Skeleton className="h-2.5 w-full rounded-full bg-gray-100" />
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {[0, 1, 2].map((index) => <Skeleton key={index} className="h-4 w-28" />)}
      </div>
    </SkeletonCard>
  );
}
