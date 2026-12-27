'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge, CategoryIcon, focusRingClassName } from '@/components/PresentationFoundation';
import { ChartEmpty, chartColors } from '@/components/dashboard/ChartCard';
import { DonutBreakdown, type DonutSlice } from '@/components/charts/DonutBreakdown';
import { formatCurrency, formatDateShort } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { moneyInParts } from '@/lib/calculations/financialAnalysis';
import type {
  CategoryAmount,
  CategoryComparisonRow,
  PaymentMethodFlowRow,
} from '@/lib/calculations/financialAnalysis';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import { expenseMoneySource } from '@/lib/calculations/expenseMoneySource';
import { methodNameWithQr } from '@/lib/calculations/qrMoney';
import { formatCompactMoney, formatShare } from './analysisFormat';

interface CommonProps {
  locale: string;
  currency: string;
}

/** Donut of expense categories with a hover-linked legend; a slice or a row opens the category. */
export function CategoryDonut({
  categories,
  colors,
  total,
  labelFor,
  locale,
  currency,
  onSelect,
}: CommonProps & {
  categories: CategoryAmount[];
  colors: Record<string, string>;
  total: number;
  labelFor: (category: string) => string;
  onSelect: (category: string) => void;
}) {
  const t = useTranslations('financialAnalysis');
  if (!total) return <ChartEmpty title={t('noExpenses')} className="mt-4" />;

  // Every category keeps the colour it has in the other charts of the page; shares keep one decimal under 10%.
  const slices: DonutSlice[] = categories.map((row) => ({
    key: row.category,
    label: labelFor(row.category),
    value: row.amount,
    share: row.share / 100,
    color: colors[row.category] ?? chartColors.gray,
    onSelect: () => onSelect(row.category),
  }));
  const shareByRatio = new Map(categories.map((row) => [row.share / 100, row.share]));

  return (
    <div className="mt-4">
      <DonutBreakdown
        slices={slices}
        total={total}
        totalLabel={t('spentTotal')}
        currency={currency}
        locale={locale}
        rowFrom="xl"
        formatShare={(share) => formatShare(shareByRatio.get(share) ?? share * 100, locale)}
      />
    </div>
  );
}

/** Each category this period against the previous one, largest first. */
export function CategoryComparison({
  rows,
  colors,
  labelFor,
  locale,
  currency,
  onSelect,
}: CommonProps & {
  rows: CategoryComparisonRow[];
  colors: Record<string, string>;
  labelFor: (category: string) => string;
  onSelect: (category: string) => void;
}) {
  const t = useTranslations('financialAnalysis');
  if (!rows.length) return <ChartEmpty title={t('noExpenses')} className="mt-4" />;
  const max = Math.max(...rows.map((row) => Math.max(row.current, row.previous)), 1);

  return (
    <div className="mt-4">
      <div className="mb-3 flex items-center gap-4 text-xs font-medium text-gray-500">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm" style={{ backgroundColor: colors[rows[0].category] ?? chartColors.gray }} aria-hidden="true" />{t('current')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-gray-300" aria-hidden="true" />{t('previous')}</span>
      </div>
      <ul className="max-h-[340px] space-y-1 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]">
        {rows.map((row) => {
          const up = row.change > 0;
          const Icon = up ? ArrowUpRight : ArrowDownRight;
          return (
            <li key={row.category}>
              <button
                type="button"
                onClick={() => onSelect(row.category)}
                aria-label={`${labelFor(row.category)}: ${t('current')} ${formatCurrency(row.current)} ${currency}, ${t('previous')} ${formatCurrency(row.previous)} ${currency}`}
                className={cn('w-full rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-gray-100', focusRingClassName)}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <CategoryIcon category={row.category} tone="move" size="sm" />
                    <span className="truncate text-sm text-gray-700">{labelFor(row.category)}</span>
                  </span>
                  <Badge variant={row.change === 0 ? 'neutral' : up ? 'danger' : 'success'} className="shrink-0 tabular-nums">
                    {row.change !== 0 && <Icon size={11} aria-hidden="true" />}
                    {row.changePct === null ? t('newItem') : formatShare(Math.abs(row.changePct), locale)}
                    <span className="ml-1 opacity-80">
                      {row.change > 0 ? '+' : row.change < 0 ? '−' : ''}{formatCompactMoney(Math.abs(row.change), locale)}
                    </span>
                  </Badge>
                </div>
                <div className="space-y-0.5" aria-hidden="true">
                  <div className="h-2 rounded-r" style={{ width: `${Math.max(0.5, (row.current / max) * 100)}%`, backgroundColor: colors[row.category] ?? chartColors.gray }} />
                  <div className="h-2 rounded-r bg-gray-300" style={{ width: `${Math.max(0.5, (row.previous / max) * 100)}%` }} />
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Game Club money in, out and exchanged per payment method, with what is left; QR payments have their own "in" bar. */
export function PaymentMethodFlow({
  rows,
  methodLabel,
  locale,
  currency,
}: CommonProps & {
  rows: PaymentMethodFlowRow[];
  methodLabel: (method: PaymentMethodFlowRow['method']) => string;
}) {
  const t = useTranslations('financialAnalysis');
  const tc = useTranslations('common');
  const visible = rows.filter((row) => row.income > 0 || row.expenses > 0 || row.exchanged !== 0 || (row.reserved ?? 0) !== 0);
  if (!visible.length) return <ChartEmpty title={t('empty')} className="mt-4" />;
  const max = Math.max(...visible.flatMap((row) => [...moneyInParts(row).map(({ amount }) => amount), row.expenses]), 1);

  return (
    <div className="mt-4 space-y-3">
      {visible.map((row) => (
        <div key={row.method} className="rounded-xl border border-gray-200 bg-gray-50 p-3">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-gray-950">{methodNameWithQr(row.method, methodLabel(row.method), tc('paymentMethods.qr'), row.qr)}</span>
            <span className={cn('whitespace-nowrap text-sm font-semibold tabular-nums', row.left < 0 ? 'text-danger-600' : 'text-success-600')}>
              {formatCurrency(row.left)} <span className="text-xs font-medium text-gray-500">{currency}</span>
            </span>
          </div>
          {([
            // QR payments came in beside the method that holds them; what was spent and is left is one money.
            ...moneyInParts(row).map(({ method, amount }, _, parts) => [
              parts.length === 1 ? t('moneyIn') : `${t('moneyIn')} · ${method === 'qr' ? tc('paymentMethods.qr') : methodLabel(method)}`,
              amount,
              chartColors.success,
            ] as const),
            [t('spent'), row.expenses, chartColors.danger],
          ] as const).map(([label, amount, color]) => (
            <div key={label} className="mb-1.5" aria-label={`${label}: ${formatCurrency(amount)} ${currency}`}>
              <div className="mb-0.5 flex justify-between text-xs text-gray-500">
                <span>{label}</span>
                <span className="tabular-nums">{formatCompactMoney(amount, locale)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                <div className="h-full rounded-full" style={{ width: `${(amount / max) * 100}%`, backgroundColor: color }} />
              </div>
            </div>
          ))}
          {([
            [t('exchangedIn'), row.exchangedIn],
            [t('exchangedOut'), row.exchangedOut],
            // Money put into the owner reserve (156) left the method.
            [t('intoReserve'), row.reserved ?? 0],
          ] as const).filter(([, amount]) => amount !== 0).map(([label, amount]) => (
            <div key={label} className="flex justify-between text-xs text-gray-500" aria-label={`${label}: ${formatCurrency(amount)} ${currency}`}>
              <span>{label}</span>
              <span className="tabular-nums">{formatCompactMoney(amount, locale)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The biggest single payments of the period. */
export function LargestPayments({
  rows,
  colors,
  labelFor,
  locale,
  currency,
  onSelect,
  collectedIds,
}: CommonProps & {
  rows: ExpenseRow[];
  colors: Record<string, string>;
  labelFor: (category: string) => string;
  onSelect: (category: string) => void;
  /** The rows collected money paid (`useCollectedPaidExpenseIds`): the analysis rows do not carry the column. */
  collectedIds?: ReadonlySet<string>;
}) {
  const t = useTranslations('financialAnalysis');
  const tSources = useTranslations('expenses.paymentSources');
  if (!rows.length) return <ChartEmpty title={t('noExpenses')} className="mt-4" />;
  const max = Math.max(...rows.map((row) => Number(row.amount ?? 0)), 1);

  return (
    <ul className="mt-3 divide-y divide-gray-100">
      {rows.map((row) => {
        const amount = Number(row.amount ?? 0);
        // The money it came from, named as Reports and the expense form name it.
        const source = expenseMoneySource({
          paidFromReserve: row.paid_from_reserve,
          paymentMethod: row.payment_method,
          paymentSource: row.payment_source,
          paidFromCollected: collectedIds?.has(row.id) ?? false,
        });
        return (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onSelect(row.category)}
              className={cn('grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 rounded-lg px-1.5 py-2.5 text-left transition-colors hover:bg-gray-100', focusRingClassName)}
            >
              <CategoryIcon category={row.category} tone={row.payment_source === 'bar' ? 'bar' : 'expense'} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-950">
                  {labelFor(row.category)}
                  {row.comment && <span className="font-normal text-gray-500"> · {row.comment}</span>}
                </p>
                <p className="text-xs text-gray-500">
                  {formatDateShort(row.date, locale)} · {tSources(source)}
                </p>
              </div>
              <p className="text-right text-sm font-semibold tabular-nums text-gray-950">
                {formatCurrency(amount)} <span className="text-xs font-medium text-gray-500">{currency}</span>
              </p>
              <div className="col-span-2 col-start-2 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                <div className="h-full rounded-full" style={{ width: `${(amount / max) * 100}%`, backgroundColor: colors[row.category] ?? chartColors.gray }} />
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
