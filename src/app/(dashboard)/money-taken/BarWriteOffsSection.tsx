'use client';

import { ArrowRight, PackageMinus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { ButtonLink, EmptyState, HeadingSkeleton, IconChip, SectionHeading, Skeleton, SkeletonCard, StatTile } from '@/components/PresentationFoundation';
import { monthShortageChargeTotals, type ShortageChargeTotals } from '@/lib/calculations/shortageCharges';
import type { ShortageChargeLedger } from '@/lib/supabase/shortageCharges';
import { amountsByUnit } from '@/lib/calculations/units';
import { reportsHref, writeOffsHref } from '@/lib/detailLinks';
import { capitalizeFirst, formatCurrency, formatNumber, formatYearMonth } from '@/lib/formatters';
import type { StockWriteOffSummary } from '@/lib/stockWriteOffs';
import { monthRange } from '@/lib/utils';

/**
 * The card's charge row from the month's charges (215): null, so no row, when
 * nothing was charged, before 215, or when the charges could not be read. A
 * failed charge read never hides the write-offs themselves.
 */
export function barWriteOffChargeRow(ledger: ShortageChargeLedger, failed: boolean, shortageCost: number): ShortageChargeTotals | null {
  if (!ledger.supported || failed) return null;
  const parts = ledger.rows.flatMap((row) => row.charges.map((part) => ({ salaryEntryId: part.salaryEntryId, amount: part.amount, chargeAmount: part.chargeAmount })));
  return parts.length > 0 ? monthShortageChargeTotals(shortageCost, parts, ledger.recovered) : null;
}

interface BarWriteOffsSectionProps {
  /** YYYY-MM shown on the page. */
  month: string;
  /** The club's business month (YYYY-MM): Write-offs shows only this month. */
  currentMonth: string;
  summary: StockWriteOffSummary;
  /**
   * The month's shortages charged to staff (migration 215,
   * `monthShortageChargeTotals`); null when none were charged or before 215.
   */
  charges?: ShortageChargeTotals | null;
  /**
   * What those charges took off bar cost (228): the month's saved `charge_credit`
   * (`writeOffChargeCredit`), the charged money capped at each row's cost.
   */
  chargeCredit?: number;
}

/**
 * The month's bar write-offs at cost: already taken off bar profit, shown here
 * as the month's loss only. The entries themselves live in the write-offs
 * ledger (Reports), which the link opens for this month.
 *
 * When some of the month's shortages were charged to staff, one more row says
 * what the charges took off bar cost, what is left in bar cost (the loss at
 * cost less that) and how much of the charged money staff repaid so far
 * (repayments, oldest debt first); each opens Write-offs, where the charges are
 * made (a past month opens that month's write-offs on Reports, which show the
 * same charges read-only, since Write-offs opens on the current month). Nothing
 * here is taken off owner money again: bar cost already holds the write-offs
 * less the charges (228), and a repayment from salary is salary with no cash.
 */
export function BarWriteOffsSection({ month, currentMonth, summary, charges = null, chargeCredit = 0 }: BarWriteOffsSectionProps) {
  const t = useTranslations('moneyTaken');
  const tcs = useTranslations('closingStock');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const monthWriteOffsHref = reportsHref(monthRange(month), { view: 'writeOffs' });
  const chargesHref = month === currentMonth ? writeOffsHref() : monthWriteOffsHref;
  const kinds = (['shortage', 'expired'] as const).flatMap((kind) => {
    const entries = summary.entries.filter((entry) => entry.kind === kind);
    // Grams and millilitres of ingredients (263) stand beside the pieces, never in them.
    const amount = amountsByUnit(entries).map(({ quantity, unit }) => `${formatNumber(quantity)} ${unit === 'pcs' ? tcs('pcs') : tc(`productUnits.${unit}`)}`).join(' + ');
    return entries.length > 0 ? [{ kind, amount }] : [];
  });

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex min-w-[min(100%,14rem)] flex-1 items-start gap-3">
          <IconChip icon={PackageMinus} tone="danger" />
          <SectionHeading
            title={t('writeOffsTitle', { month: capitalizeFirst(formatYearMonth(month, locale), locale) })}
            description={t('writeOffsDescription')}
          />
        </div>
        <ButtonLink
          href={monthWriteOffsHref}
          variant="ghost"
          size="sm"
          className="shrink-0 self-start"
          iconRight={<ArrowRight size={15} aria-hidden="true" />}
        >
          {t('writeOffsAll')}
        </ButtonLink>
      </div>

      {summary.entries.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState compact title={t('writeOffsEmpty')} />
        </div>
      ) : (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 px-4 py-4 sm:px-5">
          <div>
            <dt className="text-xs text-gray-500">{t('writeOffsLoss')}</dt>
            <dd className="mt-0.5 whitespace-nowrap font-bold tabular-nums text-danger-600">
              {formatCurrency(summary.total.cost)}
              <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
            </dd>
          </div>
          {kinds.map(({ kind, amount }) => (
            <div key={kind}>
              <dt className="text-xs text-gray-500">{tcs(`writeOffKinds.${kind}`)}</dt>
              <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-gray-900">
                {formatCurrency(summary.byKind[kind].cost)}
                <span className="ml-1 text-xs font-normal text-gray-500">· {amount}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {summary.entries.length > 0 && charges && charges.charged > 0 && (
        <section className="border-t border-gray-100 px-4 py-4 sm:px-5" aria-label={t('writeOffsChargedTitle')}>
          <p className="micro-label">{t('writeOffsChargedTitle')}</p>
          <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 sm:gap-3">
            <StatTile variant="soft" size="sm" label={t('writeOffsCharged')} value={formatCurrency(chargeCredit > 0 ? -chargeCredit : 0)} unit={tc('currency')} href={chargesHref} />
            <StatTile variant="soft" size="sm" label={t('writeOffsLeftInBarCost')} value={formatCurrency(Math.max(0, summary.total.cost - chargeCredit))} unit={tc('currency')} tone="danger" href={chargesHref} />
            <StatTile
              variant="soft"
              size="sm"
              label={t('writeOffsRecovered')}
              value={formatCurrency(charges.recovered)}
              unit={tc('currency')}
              detail={t('writeOffsRecoveredOf', { amount: `${formatCurrency(charges.charged)} ${tc('currency')}` })}
              tone="success"
              href={chargesHref}
            />
          </div>
        </section>
      )}
    </>
  );
}

/** The write-offs card while it loads: its heading and link, then the loss and the two kinds. */
export function BarWriteOffsSectionSkeleton() {
  return (
    <SkeletonCard padded={false} className="overflow-hidden">
      <div className="flex items-start gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
        <HeadingSkeleton action className="min-w-0 flex-1" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 px-4 py-4 sm:px-5">
        {[0, 1, 2].map((figure) => (
          <div key={figure} className="space-y-1.5">
            <Skeleton className="h-3 w-20 bg-gray-100" />
            <Skeleton className="h-5 w-28 max-w-full" />
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}
