'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchTerminalReportDay, type TerminalReportDay } from '@/lib/repositories/terminalReports';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery } from '@/lib/useClubQuery';
import { withTimeout } from '@/lib/withTimeout';

/** A read that still hangs after this has failed, so the field offers to read again. */
const READ_TIMEOUT_MS = 8_000;

interface Answer {
  key: string;
  day: TerminalReportDay;
}

/**
 * What the approved report photos give the picked day, before it is saved
 * (docs/plans/terminal-report-photos.md, CASH-R79). Read beside the day's entry
 * and on its own, so nothing in the form waits for it, and again when the page is
 * looked at again: a photo is approved in Telegram. `clubId` null reads nothing.
 */
export function useTerminalReportDay(clubId: string | null, date: string) {
  const key = `${clubId}:${date}`;
  /** The club's day whose last finished read failed; a read that is running does not clear it. */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const load = useCallback(async (isCurrent: () => boolean): Promise<Answer> => {
    try {
      const day = await withTimeout(fetchTerminalReportDay(createClient(), clubId!, date), READ_TIMEOUT_MS);
      if (isCurrent()) setFailedKey(null);
      return { key, day };
    } catch (failure) {
      if (isCurrent()) setFailedKey(key);
      throw failure;
    }
  }, [clubId, date, key]);
  const { data, refreshing, reload } = useClubQuery<Answer | null>(clubId ? load : null, null);
  const refresh = useCallback(() => reload({ silent: true }), [reload]);

  useEffect(() => {
    if (!clubId) return;
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [clubId, refresh]);

  return {
    /** Null until this club's and this date's answer is there. */
    day: data?.key === key ? data.day : null,
    /** The day could not be read, and has not been since. */
    unread: failedKey === key,
    refreshing,
    refresh,
  };
}
