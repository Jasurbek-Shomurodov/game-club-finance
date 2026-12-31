'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { ButtonLink, DetailList, InlineAlert, Skeleton, SkeletonStatus } from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { amountsByUnit } from '@/lib/calculations/units';
import { writeOffsDayHref } from '@/lib/detailLinks';
import { formatDateOnly, formatNumber } from '@/lib/formatters';
import { createClient } from '@/lib/supabase/client';
import { fetchShortageChargeOfEntry, type ShortageChargeOfEntry } from '@/lib/supabase/shortageCharges';
import { useClubQuery } from '@/lib/useClubQuery';
import type { ProductUnit } from '@/types';
import { useSalaryText } from './shared';

/** Lines listed in the sheet; a charge of a hundred products says how many more there are. */
const SHOWN_LINES = 5;

/**
 * What a bar shortage charged to an employee (migration 215) covers, inside
 * the salary entry's details sheet: the price basis, units and products, the
 * largest lines, and a link to the write-off day. The charge tables are the
 * owner's, so only the owner sees this; everyone else sees the entry alone.
 */
export function ShortageChargeEntryDetails({ clubId, salaryEntryId }: { clubId: string; salaryEntryId: string }) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { currency } = useSalaryText();
  const load = useCallback(() => fetchShortageChargeOfEntry(createClient(), clubId, salaryEntryId), [clubId, salaryEntryId]);
  const { data: charge, loading, error } = useClubQuery<ShortageChargeOfEntry | null>(load, null);

  if (loading) {
    return (
      <SkeletonStatus className="mt-4 space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </SkeletonStatus>
    );
  }
  if (error) return <InlineAlert variant="danger" className="mt-4">{t('shortageCharge.loadError')}</InlineAlert>;
  if (!charge || charge.lines.length === 0) return null;

  const dates = charge.lines.map((line) => line.date).sort();
  const lastDay = dates[dates.length - 1];
  // Pieces, grams and millilitres apart (263): they do not add up to one number.
  const amountText = (quantity: number, unit: ProductUnit = 'pcs') => `${formatNumber(quantity)} ${tc(`productUnits.${unit}`)}`;
  const units = amountsByUnit(charge.lines.map((line) => ({ quantity: line.units, unit: line.unit }))).map(({ quantity, unit }) => amountText(quantity, unit)).join(' + ');
  const products = new Set(charge.lines.map((line) => line.productId)).size;
  const largest = [...charge.lines].sort((a, b) => b.amount - a.amount).slice(0, SHOWN_LINES);
  const more = charge.lines.length - largest.length;
  const period = dates[0] === lastDay ? formatDateOnly(lastDay, locale) : `${formatDateOnly(dates[0], locale)} – ${formatDateOnly(lastDay, locale)}`;

  return (
    <div className="mt-4 space-y-3">
      <DetailList
        items={[
          { label: t('shortageCharge.basis'), value: t(`shortageCharge.basis_${charge.basis}`) },
          { label: t('shortageCharge.covers'), value: t('shortageCharge.coversValue', { units, products }) },
          { label: t('shortageCharge.days'), value: period },
        ]}
      />
      <DetailList
        items={[
          ...largest.map((line) => ({
            key: `${line.date}:${line.productId}`,
            label: line.productName || '—',
            value: t('shortageCharge.lineValue', { units: amountText(line.units, line.unit), amount: currency(line.amount) }),
          })),
          more > 0 ? { key: 'more', label: t('shortageCharge.moreLines', { count: more }), value: '' } : null,
        ]}
      />
      <ButtonLink href={writeOffsDayHref(lastDay)} variant="secondary" className="w-full">{t('shortageCharge.openWriteOffs')}</ButtonLink>
    </div>
  );
}
