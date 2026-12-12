'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildSalaryOverview, EMPTY_SALARY_LEDGER, withSalaryEntries, type SalaryOverview } from '@/lib/calculations/salaryOverview';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery, type ClubQueryLoadOptions } from '@/lib/useClubQuery';
import { loadSalaryEntryChanges, loadSalaryOverview } from '@/lib/usecases/salaries';

export interface SalaryOverviewQuery {
  /** Every salary figure, for `throughDate`. */
  overview: SalaryOverview;
  /** True while a non-silent load is in flight. */
  loading: boolean;
  /** The latest load failed: the figures are unknown, not zero. */
  error: boolean;
  reload: (options?: ClubQueryLoadOptions) => Promise<void>;
  /**
   * After an entry was recorded or deleted: re-reads the entries only and
   * re-derives the overview (`withSalaryEntries`). A newer full load wins; a
   * failed re-read falls back to a silent full reload.
   */
  reloadEntries: () => Promise<void>;
}

/** The Salaries page's figures for the club through its business date (`loadSalaryOverview` in `useClubQuery`). */
export function useSalaryOverview(clubId: string, { throughDate, employeeId }: { throughDate: string; employeeId?: string }): SalaryOverviewQuery {
  // The loader reads the day through a ref so a rollover does not make it a
  // new loader (which would show the skeleton and disable the forms).
  const throughDateRef = useRef(throughDate);
  useEffect(() => { throughDateRef.current = throughDate; }, [throughDate]);
  // Shared by full loads and the entries-only reload so only the latest lands.
  const generation = useRef(0);
  const load = useCallback((isCurrent: () => boolean) => {
    generation.current += 1;
    return loadSalaryOverview(createClient(), clubId, { throughDate: throughDateRef.current, employeeId }, { isCurrent });
  }, [clubId, employeeId]);
  const [initial] = useState(() => buildSalaryOverview(EMPTY_SALARY_LEDGER, { throughDate, employeeId }));
  const { data, setData, loading, error, reload } = useClubQuery(load, initial);
  // After a business-day rollover the loaded rows are re-derived for the new
  // day at once; the page then reloads them silently.
  const overview = useMemo(() => (data.throughDate === throughDate
    ? data
    : buildSalaryOverview(data.ledger, { throughDate, employeeId: data.employeeId })), [data, throughDate]);

  // An entry changes only entries and, for payments, the linked salary
  // expense; that expense's effect on earned profit is applied locally instead
  // of reloading employees, rates and the whole profit snapshot. The write
  // already succeeded, so a failed refresh falls back to a silent full reload
  // rather than a page-level load error that would disable the forms.
  const reloadEntries = useCallback(async () => {
    const request = ++generation.current;
    try {
      const changes = await loadSalaryEntryChanges(createClient(), clubId, throughDate);
      if (request === generation.current) setData((previous) => withSalaryEntries(previous, changes));
    } catch {
      if (request === generation.current) await reload({ silent: true });
    }
  }, [clubId, reload, setData, throughDate]);

  return { overview, loading, error, reload, reloadEntries };
}
