'use client';

import { useCallback } from 'react';
import type { MonthlyReport } from '@/lib/calculations/monthlyReport';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery, type ClubQuery } from '@/lib/useClubQuery';
import {
  EMPTY_DAILY_REPORT,
  EMPTY_MONTHLY_REPORT,
  loadDailyReport,
  loadMonthlyReport,
  type ClubDailyReport,
} from '@/lib/usecases/clubMoney';
import { monthRange } from '@/lib/utils';

/**
 * The Daily Report page's figures for `date` (`loadDailyReport` in
 * `useClubQuery`): only the latest request lands, a failed load shows the
 * error with no figures, a silent reload keeps the screen. No club reads nothing.
 */
export function useDailyReport(clubId: string, date: string): ClubQuery<ClubDailyReport> {
  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!clubId) return EMPTY_DAILY_REPORT;
    return loadDailyReport(createClient(), clubId, date, { isCurrent });
  }, [clubId, date]);
  return useClubQuery<ClubDailyReport>(load, EMPTY_DAILY_REPORT);
}

/** The Monthly Report page's day rows and totals for `month` (YYYY-MM), with the same request rules. */
export function useMonthlyReport(clubId: string, month: string): ClubQuery<MonthlyReport> {
  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!clubId) return EMPTY_MONTHLY_REPORT;
    return loadMonthlyReport(createClient(), clubId, monthRange(month), { isCurrent });
  }, [clubId, month]);
  return useClubQuery<MonthlyReport>(load, EMPTY_MONTHLY_REPORT);
}
