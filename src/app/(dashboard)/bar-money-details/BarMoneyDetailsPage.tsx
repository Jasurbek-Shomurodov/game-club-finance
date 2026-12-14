'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import MoneyDetailsPage from '@/components/money-details/MoneyDetailsPage';
import { reportsHref, type DateRange } from '@/lib/detailLinks';
import { createClient } from '@/lib/supabase/client';
import { loadBarTillNow } from '@/lib/usecases/bar';
import { loadBarMoneyDetails } from '@/lib/usecases/moneyDetails';

export default function BarMoneyDetailsPage({ requestedFrom, requestedTo }: { requestedFrom?: string; requestedTo?: string }) {
  const t = useTranslations('dashboard');

  // Rows carry keys, not translated text, so switching language never refetches.
  // The headline is the range's totals in one pass (MD-R08), carried beside the rows.
  const loadDetails = useCallback(
    async (clubId: string, from: string, to: string) => loadBarMoneyDetails(createClient(), clubId, from, to),
    [],
  );
  // "In the bar till now" (MD-R23): the same figure as Reports' card (REP-R78), whose breakdown lives there.
  // The loader keeps its identity across languages, so switching language never refetches it either.
  const loadTillNow = useCallback(
    async (clubId: string, today: string) => loadBarTillNow(createClient(), clubId, today),
    [],
  );
  const tillNow = useMemo(
    () => ({ label: t('barTillNow'), load: loadTillNow, href: (range: DateRange) => reportsHref(range) }),
    [loadTillNow, t],
  );

  return (
    <MoneyDetailsPage
      variant="bar"
      requestedFrom={requestedFrom}
      requestedTo={requestedTo}
      loadDetails={loadDetails}
      tillNow={tillNow}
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
