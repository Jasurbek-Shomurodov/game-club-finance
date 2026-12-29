'use client';

import { HandCoins } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Field, InlineAlert, SegmentedControl } from '@/components/PresentationFoundation';
import { SIDE_ICONS } from '@/components/sideIcons';
import type { PurchasePaidFrom as PaidFrom } from '@/lib/calculations/purchaseMoneySource';
import { formatCurrency } from '@/lib/formatters';

const BarIcon = SIDE_ICONS.bar;

export interface PurchasePaidFromProps {
  paidFrom: PaidFrom;
  onChange: (paidFrom: PaidFrom) => void;
  /** Offer collected bar money too (203); else only the till's line shows. */
  choice: boolean;
  /** What the chosen source can pay on the day; null while unknown: no figure shows. */
  held: number | null;
  loading: boolean;
  disabled: boolean;
  /** What collected bar money can pay when the till holds nothing and the form did not move there itself. */
  suggested: number | null;
}

/** Where a purchase's money comes from and what is in it: the bar till, or collected bar money for whoever may pay from it. */
export function PurchasePaidFrom({ paidFrom, onChange, choice, held, loading, disabled, suggested }: PurchasePaidFromProps) {
  const t = useTranslations('stockPurchase');
  const te = useTranslations('expenses');
  const tc = useTranslations('common');
  const amount = held === null || loading ? null : { amount: formatCurrency(Math.max(0, held)), currency: tc('currency') };
  const tillLine = amount ? t('paidFromTillHint', amount) : undefined;

  // Nothing to choose: what the till holds, on its own.
  if (!choice) return tillLine ? <p className="text-sm tabular-nums text-gray-600 md:col-span-2">{tillLine}</p> : null;
  return (
    <div className="space-y-3 md:col-span-2">
      <Field
        label={t('paidFrom')}
        hint={paidFrom === 'till' ? tillLine
          : loading ? t('paidFromCollectedLoading')
          : amount ? t('paidFromCollectedHint', amount) : undefined}
      >
        <SegmentedControl
          variant="soft"
          label={t('paidFrom')}
          value={paidFrom}
          onChange={onChange}
          disabled={disabled}
          options={[
            { value: 'till', label: t('paidFromTill'), icon: <BarIcon size={16} aria-hidden="true" /> },
            { value: 'collected', label: t('paidFromCollected'), icon: <HandCoins size={16} aria-hidden="true" /> },
          ]}
        />
      </Field>
      {suggested !== null && (
        <InlineAlert
          variant="info"
          size="sm"
          action={<Button type="button" size="sm" variant="outline" onClick={() => onChange('collected')}>{te('heldElsewhereSwitch')}</Button>}
        >
          {te('heldElsewhere', { source: t('paidFromCollected'), method: tc('paymentMethods.cash'), amount: `${formatCurrency(suggested)} ${tc('currency')}` })}
        </InlineAlert>
      )}
    </div>
  );
}
