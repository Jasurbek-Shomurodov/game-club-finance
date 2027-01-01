'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { PackageX } from 'lucide-react';
import { Disclosure, DonutSkeleton, ProductImage, ProductImageSkeleton, Skeleton, SkeletonCard, StatTile, focusRingClassName, type MetricTone } from '@/components/PresentationFoundation';
import { ChartCard, colorWithAlpha, chartColors } from '@/components/dashboard/ChartCard';
import { toDonutSlices } from '@/components/charts/donutSlices';
import { loadChart } from '@/components/charts/lazyChart';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { stockGlance, type StockGlanceRow } from '@/lib/calculations/pageGlance';
import { formatCurrency, formatNumber } from '@/lib/formatters';
import { cn } from '@/lib/utils';

const DonutBreakdown = dynamic(() => loadChart(() => import('@/components/charts/DonutBreakdown').then((module) => module.DonutBreakdown)), {
  ssr: false,
  loading: () => <DonutSkeleton />,
});

const LIST_SHOWN = 6;

/** A figure of the day that is not a headline: shown as a tile above the glance cards. */
export interface StockGlanceFigure {
  label: string;
  /** Already formatted. */
  value: string;
  unit?: string;
  tone?: MetricTone;
  /** The records behind the figure. */
  href?: string;
}

const FIGURE_GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2';

export interface NamedStockGlanceRow extends StockGlanceRow {
  /** The product's name in the app's language, when it differs from `name`; its picture goes by `name`. */
  label?: string;
}

/**
 * The bar's stock for the selected day in three reads: where the stock value
 * sits, what sold best, and what has run out or is about to. Tapping a product
 * finds it in the table; tapping a category filters to it.
 */
export function StockGlance({ rows, stockValue, figures = [], onFindProduct, onSelectCategory }: {
  rows: readonly NamedStockGlanceRow[];
  stockValue: number;
  /** The day's secondary figures (product count, promotion cost, write-off cost). */
  figures?: readonly StockGlanceFigure[];
  onFindProduct: (name: string) => void;
  onSelectCategory: (category: string) => void;
}) {
  const t = useTranslations('glance.stock');
  const tg = useTranslations('glance');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const currency = tc('currency');
  const glance = useMemo(() => stockGlance(rows), [rows]);
  const slices = useMemo(() => toDonutSlices(
    glance.valueByCategory.map(({ category, value }) => ({ key: category, label: category || tc('uncategorized'), value })),
    { key: '__other', label: tg('other') },
    onSelectCategory,
  ), [glance.valueByCategory, onSelectCategory, tc, tg]);
  // The best sellers' pictures: the category picks the drawn tile of a product without one.
  const categoryById = useMemo(() => new Map(rows.map((row) => [row.id, row.category])), [rows]);
  const labelById = useMemo(() => new Map(rows.map((row) => [row.id, row.label])), [rows]);
  const shownName = (product: { id: string; name: string }) => labelById.get(product.id) || product.name;
  const bestIncome = glance.topSellers[0]?.income ?? 0;
  const attention = [...glance.outOfStock.map((product) => ({ ...product, out: true })), ...glance.lowStock.map((product) => ({ ...product, out: false }))];

  if (!rows.length) return null;

  return (
    <Disclosure
      defaultOpen
      summary={(
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {t('title')}
          {glance.outOfStock.length > 0 && <span className="font-medium text-danger-600">{t('outCount', { count: glance.outOfStock.length })}</span>}
          {glance.lowStock.length > 0 && <span className="font-medium text-warning-600">{t('lowCount', { count: glance.lowStock.length })}</span>}
        </span>
      )}
    >
      {figures.length > 0 && (
        <div className={cn(FIGURE_GRID, 'mt-2')}>
          {figures.map((figure) => (
            <StatTile key={figure.label} size="sm" href={figure.href} label={figure.label} value={figure.value} unit={figure.unit} tone={figure.tone} />
          ))}
        </div>
      )}
      <div className={cn('grid gap-4 lg:grid-cols-3', figures.length > 0 ? 'mt-4' : 'mt-2')}>
        <ChartCard title={t('valueTitle')}>
          <div className="mt-3">
            {slices.length ? (
              <DonutBreakdown size="sm" slices={slices} total={stockValue} totalLabel={t('stockValue')} currency={currency} locale={locale} />
            ) : <p className="text-sm text-gray-500">{t('noStock')}</p>}
          </div>
        </ChartCard>

        <ChartCard title={t('topTitle')}>
          {glance.topSellers.length ? (
            <ol className="mt-3 space-y-2">
              {glance.topSellers.map((product, index) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => onFindProduct(shownName(product))}
                    className={cn('tappable flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-50', focusRingClassName)}
                  >
                    <span className="w-4 shrink-0 text-xs tabular-nums text-gray-500">{index + 1}</span>
                    <ProductImage name={product.name} category={categoryById.get(product.id)} size="sm" />
                    <span className="block min-w-0 flex-1">
                      {/* In a narrow card the amount goes under the name instead of squeezing it out. */}
                      <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                        <span className="min-w-[5rem] flex-1 truncate font-medium text-gray-800">{shownName(product)}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-gray-950">
                          {formatCurrency(product.income)}
                          <span className="ml-1 font-normal text-gray-500">· {t('sold', { count: formatNumber(product.quantity) })}</span>
                        </span>
                      </span>
                      <span className="mt-1 block h-1 overflow-hidden rounded-full bg-gray-100">
                        <span
                          className="grow-x block h-full rounded-full"
                          style={{
                            width: `${bestIncome > 0 ? Math.max(4, (product.income / bestIncome) * 100) : 4}%`,
                            backgroundColor: index === 0 ? chartColors.orange : colorWithAlpha(chartColors.orange, 0.45),
                          }}
                        />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : <p className="mt-3 text-sm text-gray-500">{t('noSales')}</p>}
        </ChartCard>

        <ChartCard title={t('attentionTitle')}>
          {attention.length ? (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {attention.slice(0, LIST_SHOWN * 2).map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => onFindProduct(shownName(product))}
                    className={cn(
                      'tappable inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium max-sm:min-h-9',
                      focusRingClassName,
                      product.out
                        ? 'border-danger-100 bg-danger-50 text-danger-700 hover:bg-danger-100'
                        : 'border-warning-100 bg-warning-50 text-warning-700 hover:bg-warning-100',
                    )}
                  >
                    {product.out && <PackageX size={12} aria-hidden="true" />}
                    <span className="truncate">{shownName(product)}</span>
                    <span className="tabular-nums opacity-80">{product.out ? t('out') : t('left', { count: formatNumber(product.quantity) })}</span>
                  </button>
                </li>
              ))}
              {attention.length > LIST_SHOWN * 2 && (
                <li className="self-center text-xs text-gray-500">{tg('more', { count: attention.length - LIST_SHOWN * 2 })}</li>
              )}
            </ul>
          ) : <p className="mt-3 rounded-xl bg-success-50 px-3 py-2 text-sm font-medium text-success-700">{t('allStocked')}</p>}
        </ChartCard>
      </div>
    </Disclosure>
  );
}

/** The open glance while the day loads: its summary line over the value donut, top sellers and attention chips. */
export function StockGlanceSkeleton({ figures = 3 }: { figures?: number }) {
  return (
    <div aria-hidden="true">
      <Skeleton className="h-5 w-56 max-w-full" />
      {figures > 0 && (
        <div className={cn(FIGURE_GRID, 'mt-2')}>
          {Array.from({ length: figures }, (_, index) => <Skeleton key={index} className="h-16 rounded-xl bg-gray-100" />)}
        </div>
      )}
      <div className={cn('grid gap-4 lg:grid-cols-3', figures > 0 ? 'mt-4' : 'mt-2')}>
        <SkeletonCard>
          <Skeleton className="h-4 w-32" />
          <DonutSkeleton className="mt-3" />
        </SkeletonCard>
        <SkeletonCard>
          <Skeleton className="h-4 w-28" />
          <div className="mt-3 space-y-2">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-2 px-2 py-1.5">
                <Skeleton className="h-3 w-4 shrink-0 bg-gray-100" />
                <ProductImageSkeleton size="sm" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                  <Skeleton className="h-1 rounded-full bg-gray-100" />
                </div>
              </div>
            ))}
          </div>
        </SkeletonCard>
        <SkeletonCard>
          <Skeleton className="h-4 w-36" />
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[24, 32, 20, 28, 36, 24, 28, 20].map((width, index) => (
              <Skeleton key={index} className="h-6 rounded-full bg-gray-100" style={{ width: `${width * 4}px` }} />
            ))}
          </div>
        </SkeletonCard>
      </div>
    </div>
  );
}
