'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import MoneyDetailsPage from '@/components/money-details/MoneyDetailsPage';
import { createClient } from '@/lib/supabase/client';
import { loadBarMoneyDetails } from '@/lib/usecases/moneyDetails';

export default function BarMoneyDetailsPage({ requestedFrom, requestedTo }: { requestedFrom?: string; requestedTo?: string }) {
  const t = useTranslations('dashboard');

  // Rows carry keys, not translated text, so switching language never refetches.
  const loadRows = useCallback(
    async (clubId: string, from: string, to: string) => loadBarMoneyDetails(createClient(), clubId, from, to),
    [],
  );

  return (
    <MoneyDetailsPage
      variant="bar"
      requestedFrom={requestedFrom}
      requestedTo={requestedTo}
      loadRows={loadRows}
      labels={{
        title: t('barMoneyCalculation'),
        resultLabel: t('barMoneyLeft'),
        resultDescription: t('barMoneyLeftDesc'),
        collectedLabel: t('barSales'),
        deductionsLabel: t('totalDeductions'),
        deductionsHint: `${t('stockPurchases')} + ${t('expenses')}`,
        emptyLabel: t('noBarMoneyData'),
      }}
    />
  );
}
