'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import MoneyDetailsPage from '@/components/money-details/MoneyDetailsPage';
import { useClub } from '@/components/layout/DashboardShell';
import { createClient } from '@/lib/supabase/client';
import { loadGameClubMoneyDetails } from '@/lib/usecases/moneyDetails';

export default function GameClubMoneyDetailsPage({ requestedFrom, requestedTo }: { requestedFrom?: string; requestedTo?: string }) {
  const t = useTranslations('dashboard');
  const { enabledPaymentMethods } = useClub();

  // Rows carry keys, not translated text, so switching language never refetches.
  const loadRows = useCallback(
    async (clubId: string, from: string, to: string) => loadGameClubMoneyDetails(createClient(), clubId, from, to, enabledPaymentMethods),
    [enabledPaymentMethods],
  );

  return (
    <MoneyDetailsPage
      variant="gameClub"
      requestedFrom={requestedFrom}
      requestedTo={requestedTo}
      loadRows={loadRows}
      labels={{
        title: t('gameClubMoneyCalculation'),
        resultLabel: t('totalMoneyLeft'),
        resultDescription: t('totalMoneyLeftDesc'),
        collectedLabel: t('totalCollected'),
        deductionsLabel: t('expensesAndReserveMoves'),
        emptyLabel: t('noGameClubMoneyData'),
      }}
    />
  );
}
