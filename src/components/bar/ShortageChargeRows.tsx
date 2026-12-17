'use client';

import { useTranslations } from 'next-intl';
import { Money, StatTileRow } from '@/components/PresentationFoundation';
import { formatCurrency } from '@/lib/formatters';

/**
 * The two lines that say why a profit is not sales minus cost minus expenses
 * (docs/plans/shortage-charge-bar-cost-credit.md): what bar shortages charged
 * to staff took off bar cost, and what staff repaid of them from salary, a
 * salary expense with no cash. Each is drawn only above zero and opens where
 * it is recorded (`writeOffsHref`, `salaryHistoryHref`, when the member may
 * open it). Amounts only: who was charged stays on the owner's pages.
 */
export function ChargedToStaffRow({ amount, href, nested }: { amount: number; href?: string; nested?: boolean }) {
  const t = useTranslations('bar.shortages');
  const tc = useTranslations('common');
  if (!(amount > 0)) return null;
  return (
    <StatTileRow
      label={t('chargedToStaff')}
      value={<Money amount={-amount} currency={null} />}
      href={href}
      nested={nested}
      ariaLabel={`${t('chargedToStaff')}: −${formatCurrency(amount)} ${tc('currency')}`}
    />
  );
}

export function SalaryRepaidShortagesRow({ amount, href, nested }: { amount: number; href?: string; nested?: boolean }) {
  const t = useTranslations('bar.shortages');
  const tc = useTranslations('common');
  if (!(amount > 0)) return null;
  return (
    <StatTileRow
      label={t('salaryRepaid')}
      value={<Money amount={amount} currency={null} />}
      href={href}
      nested={nested}
      ariaLabel={`${t('salaryRepaid')}: ${formatCurrency(amount)} ${tc('currency')}`}
    />
  );
}
