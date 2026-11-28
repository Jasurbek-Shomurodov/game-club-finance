'use client';

import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Avatar,
  Badge,
  ButtonLink,
  Card,
  CardHeader,
  EmptyState,
  LoadErrorAlert,
  Money,
  SectionHeading,
  TappableSurface,
} from '@/components/PresentationFoundation';
import { formatCurrency, formatDate, formatDateRange, formatDateShort } from '@/lib/formatters';
import { debtsHref } from '@/lib/detailLinks';
import { getDebtStatus } from '@/lib/calculations/debt';
import type { DebtsPeriodFilter, DebtsPeriodView } from '@/lib/calculations/debtPeriod';
import type { NewDebt } from '@/types';
import { cn } from '@/lib/utils';
import { DebtPeriodRowsSkeleton } from './DebtsSkeleton';

function statusVariant(status: string): 'danger' | 'warning' | 'success' {
  if (status === 'paid') return 'success';
  if (status === 'partial') return 'warning';
  return 'danger';
}

/**
 * The dated view a link asked for, above the whole list: the debts added in a
 * period (with what each still owes now) or the debts open on a day (with what
 * each owed then). The figure the link came from is this card's total.
 */
export function DebtsPeriodCard({ filter, view, loading, error, onRetry, onOpen, locale }: {
  filter: DebtsPeriodFilter;
  view: DebtsPeriodView<NewDebt>;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onOpen: (debtId: string) => void;
  locale: string;
}) {
  const t = useTranslations('debts');
  const added = filter.kind === 'added';
  const title = added
    ? t('period.added', { period: formatDateRange(filter.from, filter.to, locale) })
    : t('period.openOn', { date: formatDateShort(filter.asOf, locale) });
  const summary = t(added ? 'period.addedSummary' : 'period.openSummary', {
    count: view.rows.length,
    amount: formatCurrency(view.total),
  });

  return (
    <Card as="section" padding="none" aria-label={title} className="overflow-hidden">
      <CardHeader>
        <SectionHeading
          size="sm"
          title={title}
          description={loading || error ? undefined : <span role="status">{summary}</span>}
          action={(
            <ButtonLink href={debtsHref()} variant="ghost" size="sm">
              {t('period.clear')}
            </ButtonLink>
          )}
        />
      </CardHeader>
      {error ? (
        <div className="px-4 pb-4 sm:px-5">
          <LoadErrorAlert retrying={loading} onRetry={onRetry}>{t('period.loadError')}</LoadErrorAlert>
        </div>
      ) : loading ? (
        <DebtPeriodRowsSkeleton rows={2} />
      ) : view.rows.length === 0 ? (
        <EmptyState compact title={t(added ? 'period.emptyAdded' : 'period.emptyOpen')} />
      ) : (
        <ul className="divide-y divide-gray-100">
          {view.rows.map(({ debt, remaining }) => {
            const status = getDebtStatus(debt.amount, debt.paid_amount);
            return (
              <li key={debt.id} className="px-4 py-2 sm:px-5">
                <TappableSurface chevron={false} onClick={() => onOpen(debt.id)} className="rounded-lg py-1">
                  <span className="flex items-center gap-3">
                    <Avatar name={debt.person_name} size="sm" tone={status === 'paid' ? 'neutral' : 'primary'} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="break-words font-medium text-gray-900">{debt.person_name}</span>
                        <Badge variant={statusVariant(status)} size="sm">{t(status)}</Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-gray-500" title={debt.comment ?? undefined}>
                        {formatDate(debt.date, locale)}
                        {debt.comment ? ` · ${debt.comment}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="sr-only">{t(added ? 'period.remainingNow' : 'period.remainingThen')}: </span>
                      <span className={cn('block font-semibold tabular-nums', remaining > 0 ? 'text-danger-600' : 'text-gray-500')}>
                        <Money amount={remaining} />
                      </span>
                      <span className="block whitespace-nowrap text-xs text-gray-500">
                        {t('period.ofAmount', { amount: formatCurrency(debt.amount) })}
                      </span>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-gray-300" />
                  </span>
                </TappableSurface>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
