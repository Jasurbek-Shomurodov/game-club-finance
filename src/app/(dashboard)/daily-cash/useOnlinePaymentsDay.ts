'use client';

import { useCallback, useEffect, useState } from 'react';
import { requestOnlinePaymentsDay } from '@/lib/dailyCashApi';
import { useClubQuery } from '@/lib/useClubQuery';
import type { OnlinePaymentsDay } from '@/lib/usecases/onlinePayments';

/**
 * What the server last said of each club (`OnlinePaymentsDay.use`), or `failed`
 * while it could not say anything yet. Kept while the app is open, so that another
 * day, club or visit starts with what the page had, and only the first one waits.
 */
const lastUse = new Map<string, OnlinePaymentsDay['use'] | 'failed'>();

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
  const key = `${clubId}:${date}`;
  /** The club's day whose last finished read failed; a read that is running does not clear it. */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const load = useCallback(async (isCurrent: () => boolean): Promise<Answer> => {
    try {
      const day = await requestOnlinePaymentsDay(clubId!, date);
      if (isCurrent()) {
        lastUse.set(clubId!, day.use);
        setFailedKey(null);
      }
      return { clubId: clubId!, day };
    } catch (failure) {
      if (isCurrent()) {
        if (!lastUse.has(clubId!)) lastUse.set(clubId!, 'failed');
        setFailedKey(key);
      }
      throw failure;
    }
  }, [clubId, date, key]);
  const { data, error, refreshing, reload } = useClubQuery<Answer | null>(clubId ? load : null, null);
  const refresh = useCallback(() => reload({ silent: true }), [reload]);

  useEffect(() => {
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [refresh]);

  return {
    /** Whether the club has any online payments (CASH-R70). Null until its first answer: nothing is shown that may have to go again. */
    use: clubId === null ? null : lastUse.get(clubId) ?? null,
    /** Null until this club's and this date's answer is there: another one's is never shown in its place. */
    day: data && data.clubId === clubId && data.day.date === date ? data.day : null,
    error,
    /** The day could not be read, and has not been since: unlike `error` it stays through every new try, until one succeeds. */
    unread: failedKey === key,
    refreshing,
    refresh,
  };
}

export type OnlinePaymentsDayState = ReturnType<typeof useOnlinePaymentsDay>;
