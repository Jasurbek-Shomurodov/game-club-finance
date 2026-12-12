'use client';

import { useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchCollectedPaidExpenseIds } from '@/lib/supabase/moneyCollections';
import { useClubQuery } from '@/lib/useClubQuery';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';

const NONE: ReadonlySet<string> = new Set();

/**
 * Which of these expenses collected money paid (169), so a list can name the
 * money each came from as Reports does. The analysis rows come from a
 * snapshot without that column; this reads only the rows shown, in the club.
 * While it loads, or if the read fails, none is marked (the till's or the
 * bar's money is named, as before).
 */
export function useCollectedPaidExpenseIds(clubId: string, rows: readonly Pick<ExpenseRow, 'id'>[]): ReadonlySet<string> {
  const idsKey = rows.map((row) => row.id).join(',');
  const load = useCallback(
    () => fetchCollectedPaidExpenseIds(createClient(), clubId, idsKey.split(',')) as Promise<ReadonlySet<string>>,
    [clubId, idsKey],
  );
  return useClubQuery(clubId && idsKey ? load : null, NONE).data;
}
