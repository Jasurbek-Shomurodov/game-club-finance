'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import MoneyDetailsPage, { type TillBridgeRead } from '@/components/money-details/MoneyDetailsPage';
import { reportsHref, type DateRange } from '@/lib/detailLinks';
import { createClient } from '@/lib/supabase/client';
import { loadBarTillBridge, loadBarTillNow } from '@/lib/usecases/bar';
import { loadBarMoneyDetails } from '@/lib/usecases/moneyDetails';

export default function BarMoneyDetailsPage({ requestedFrom, requestedTo }: { requestedFrom?: string; requestedTo?: string }) {
  const t = useTranslations('dashboard');
  const tb = useTranslations('bar');

  // Rows carry keys, not translated text, so switching language never refetches.
  // The headline is the range's totals in one pass (MD-R08), carried beside the rows.
  const loadDetails = useCallback(
    async (clubId: string, from: string, to: string) => loadBarMoneyDetails(createClient(), clubId, from, to),
    [],
  );
  // "In the bar till now" (MD-R23): the same till as on Reports' "Bar money now" card (REP-R78), whose breakdown lives there.
  // The loader keeps its identity across languages, so switching language never refetches it either.
  const loadTillNow = useCallback(
    async (clubId: string, today: string) => loadBarTillNow(createClient(), clubId, today),
    [],
  );
  // The bridge to it from the range's bar left (MD-R25): the range's figures the rows came with
  // (`loadBarMoneyDetails`' `bar`) and the till above; only the till's flows and collected money are read.
  const loadTillBridge = useCallback(
    async (clubId: string, today: string, { range, details, tillNow }: TillBridgeRead) => (details.bar
      ? loadBarTillBridge(createClient(), clubId, { range, ...details.bar, tillNow }, today)
      : null),
    [],
  );
  const tillNow = useMemo(
    () => ({ label: tb('tillNow'), load: loadTillNow, href: (range: DateRange) => reportsHref(range), bridge: loadTillBridge }),
    [loadTillBridge, loadTillNow, tb],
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
        // One name on every screen: "Bar left for {period}" (docs/plans/one-bar-use-case.md).
        resultLabel: (period) => tb('leftForPeriod', { period }),
        collectedLabel: t('barSales'),
        deductionsLabel: t('totalDeductions'),
        deductionsHint: `${t('stockPurchases')} + ${t('expenses')}`,
        emptyLabel: t('noBarMoneyData'),
      }}
    />
  );
}
