'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchPendingAccessCount } from '@/lib/repositories/team';
import { TEAM_CHANGED_EVENT } from '@/lib/team';

/** Focus and visibility re-counts are skipped while a recent count is this fresh. */
const FOCUS_REFRESH_MIN_INTERVAL_MS = 60_000;

const loadPendingCount = async () => fetchPendingAccessCount(createClient());

/**
 * Number of open access requests (people with no club access who were not
 * rejected). Owners see it as a badge on the Team item so a new employee's
 * request is noticed without opening the page. Non-owners cannot read
 * requests, so the hook stays idle for them.
 *
 * Re-counted when the club changes, when the team page reports a change, and
 * when the window regains focus (at most once a minute: the count changes a
 * few times a month) — not on every navigation.
 */
export function usePendingTeamCount(enabled: boolean, clubId: string) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    let cancelled = false;
    let latest = 0;
    let lastRefreshAt = 0;

    const refresh = () => {
      const request = ++latest;
      lastRefreshAt = Date.now();
      loadPendingCount()
        .then((next) => {
          if (!cancelled && request === latest && next !== null) setCount(next);
        })
        .catch(() => {
          // Badge only; a failed read keeps the last count.
        });
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefreshAt < FOCUS_REFRESH_MIN_INTERVAL_MS) return;
      refresh();
    };

    refresh();
    window.addEventListener(TEAM_CHANGED_EVENT, refresh);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      cancelled = true;
      window.removeEventListener(TEAM_CHANGED_EVENT, refresh);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [enabled, clubId]);

  return count;
}
