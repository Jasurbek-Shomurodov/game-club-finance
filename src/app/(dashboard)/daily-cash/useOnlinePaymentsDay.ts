'use client';

import { useCallback, useEffect } from 'react';
import { requestOnlinePaymentsDay } from '@/lib/dailyCashApi';
import { useClubQuery } from '@/lib/useClubQuery';
import type { OnlinePaymentsDay } from '@/lib/usecases/onlinePayments';

interface Answer {
  clubId: string;
  day: OnlinePaymentsDay;
}

/**
 * The picked day's online payments for the card on Daily Cash
 * (docs/plans/daily-cash-online-payments.md), read beside the day's entry and
 * on their own, so a failed or slow read never holds the form. Read again when
 * the page is looked at again; `refresh` does it after a save. `clubId` null
 * reads nothing.
 */
export function useOnlinePaymentsDay(clubId: string | null, date: string) {
  const load = useCallback(async (): Promise<Answer> => ({ clubId: clubId!, day: await requestOnlinePaymentsDay(clubId!, date) }), [clubId, date]);
  const { data, error, refreshing, reload } = useClubQuery<Answer | null>(clubId ? load : null, null);
  const refresh = useCallback(() => reload({ silent: true }), [reload]);

  useEffect(() => {
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [refresh]);

  return {
    /** Null until this club's and this date's answer is there: another one's is never shown in its place. */
    day: data && data.clubId === clubId && data.day.date === date ? data.day : null,
    error,
    refreshing,
    refresh,
  };
}

export type OnlinePaymentsDayState = ReturnType<typeof useOnlinePaymentsDay>;
