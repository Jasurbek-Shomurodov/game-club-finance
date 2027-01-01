'use client';

import { ArrowDownToLine, ChartColumn, PiggyBank } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, ButtonLink, HeadingSkeleton, IconChip, SectionHeading, Skeleton } from '@/components/PresentationFoundation';
import { reserveHref } from '@/lib/detailLinks';
import { formatCurrency } from '@/lib/formatters';
import { OWNER_WITHDRAWAL_SOURCES, type OwnerWithdrawalSource } from '@/types';
import { SOURCE_ICONS, SOURCE_TONES } from '@/components/owner-money/profitIcons';

interface ReserveSectionProps {
  /** What "put all into reserve" would move from the selected month, per side: what is not collected yet. */
  depositAllAmounts: Record<OwnerWithdrawalSource, number>;
  /** Collected money is loading or its read failed, so those amounts are not known: never shown as zero. */
  amountsUnknown: 'loading' | 'error' | null;
  /** The selected month, e.g. "November 2026". */
  monthLabel: string;
  busyId: string | null;
  disabled: boolean;
  onDepositAll: (source: OwnerWithdrawalSource) => void;
}

/**
 * The owner reserve on Owner Profit: the one thing that belongs to this page,
 * putting what is left of the month into it, and the way to its own page. What
 * it holds (its UZS and USD accounts) is the Reserve card of the pool row
 * (`OwnerMoneyPools`, OWN-R61). Returning, paying, charts and history live on /reserve.
 */
export function ReserveSection({ depositAllAmounts, amountsUnknown, monthLabel, busyId, disabled, onDepositAll }: ReserveSectionProps) {
  const t = useTranslations('ownerReserve');
  const tc = useTranslations('common');
  const amountLabel = (source: OwnerWithdrawalSource) => (amountsUnknown ? '—' : formatCurrency(depositAllAmounts[source]));

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex min-w-[min(100%,14rem)] flex-1 items-start gap-3">
          <IconChip icon={PiggyBank} tone="reserve" />
          <SectionHeading title={t('sectionTitle')} description={t('sectionDescription')} />
        </div>
        <ButtonLink href={reserveHref()} variant="ghost" size="sm" className="shrink-0 self-start" icon={<ChartColumn size={15} aria-hidden="true" />}>
          {t('openPage')}
        </ButtonLink>
      </div>

      <ul className="divide-y divide-gray-100">
        {OWNER_WITHDRAWAL_SOURCES.map((source) => (
          <li key={source} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <IconChip icon={SOURCE_ICONS[source]} tone={SOURCE_TONES[source]} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">{t(`sources.${source}`)}</p>
                {amountsUnknown === 'loading' ? (
                  <div role="status" aria-label={tc('loading')}><Skeleton className="mt-1 h-3 w-40 max-w-full bg-gray-100" /></div>
                ) : (
                  <p className="text-xs text-gray-500">{t('notCollectedInMonth', { month: monthLabel, amount: amountLabel(source) })}</p>
                )}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled || amountsUnknown !== null || depositAllAmounts[source] <= 0}
              loading={busyId === `all:${source}`}
              onClick={() => onDepositAll(source)}
              icon={<ArrowDownToLine size={15} aria-hidden="true" />}
            >
              {t('depositAllShort', { amount: amountLabel(source) })}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The reserve card while owner profit loads: its heading and one row per side. */
export function ReserveSectionSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-surface shadow-card" aria-hidden="true">
      <div className="flex items-start gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
        <HeadingSkeleton action className="min-w-0 flex-1" />
      </div>
      <div className="divide-y divide-gray-100">
        {OWNER_WITHDRAWAL_SOURCES.map((source) => (
          <div key={source} className="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Skeleton className="h-7 w-7 shrink-0 rounded-lg" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-40 max-w-full bg-gray-100" />
              </div>
            </div>
            <Skeleton className="h-8 w-32 rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
