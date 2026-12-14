'use client';

import { useTranslations } from 'next-intl';
import { formatCurrency } from '@/lib/formatters';
import type { OwnerReserveMethod, OwnerWithdrawal } from '@/types';

/** The labels Owner Profit and its history tab both name money and its sources with. */
export function useOwnerMoneyLabels() {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const currency = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const methodLabel = (method: OwnerReserveMethod) => (
    method === 'playstation' ? t('playstation') : method === 'usd' ? t('dollars') : tc(`paymentMethods.${method}`)
  );
  /** "Game Club · Cash", or the side alone when no method was named. */
  const withdrawalSourceLabel = (row: Pick<OwnerWithdrawal, 'source' | 'payment_method'>) => {
    const source = t(`sources.${row.source}`);
    return row.payment_method ? `${source} · ${methodLabel(row.payment_method)}` : source;
  };
  return { currency, methodLabel, withdrawalSourceLabel };
}
