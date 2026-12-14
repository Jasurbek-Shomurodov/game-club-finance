'use client';

import { useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { loadOwnerProfit, type OwnerMoneyData } from '@/lib/usecases/ownerProfit';
import { loadOpenDebtsTotal } from '@/lib/usecases/debts';
import { useClubQuery } from '@/lib/useClubQuery';
import { useClub } from '@/components/layout/DashboardShell';

/** Owner Profit's own read (`loadOwnerProfit`) as Financial Analysis uses it: started only with `owner_profit`. */
export interface OwnerMoneyRead {
  /** The member may see owner money; without it nothing is read. */
  enabled: boolean;
  /** The selected club's owner money; null until it arrives (or after a failed read). */
  data: OwnerMoneyData | null;
  /** Nothing to show yet: a read is in flight, or none has landed. */
  loading: boolean;
  /** A read is in flight (a Retry spins while it runs). */
  retrying: boolean;
  error: boolean;
  reload: () => Promise<void>;
}

/**
 * The club's owner money through the business today (FA-R20, FA-R40), read
 * once per club and day whatever month is shown. Loaded data remembers its
 * club, so another club's owner money never renders as current.
 */
export function useOwnerMoney(businessToday: string, enabled: boolean): OwnerMoneyRead {
  const { selectedClubId } = useClub();
  const load = useCallback(async (isCurrent: () => boolean): Promise<OwnerMoneyData & { clubId: string } | null> => {
    if (!selectedClubId || !enabled) return null;
    const data = await loadOwnerProfit(createClient(), selectedClubId, { businessToday }, { isCurrent });
    return { ...data, clubId: selectedClubId };
  }, [businessToday, enabled, selectedClubId]);
  const query = useClubQuery(load, null);
  const data = query.data && query.data.clubId === selectedClubId ? query.data : null;
  return {
    enabled,
    data,
    loading: query.loading || !data,
    retrying: query.loading,
    error: query.error,
    reload: () => query.reload(),
  };
}

/** What customers still owe the club: `total` is null until it arrives. */
export interface OpenDebtsRead {
  total: number | null;
  retrying: boolean;
  error: boolean;
  reload: () => Promise<void>;
}

/**
 * What customers still owe the club (the Debts page's outstanding total,
 * `loadOpenDebtsTotal`), once per club. Held by the view, not the table, so a
 * remounted table does not read it again.
 */
export function useOpenDebtsTotal(): OpenDebtsRead {
  const { selectedClubId } = useClub();
  const load = useCallback(async () => {
    if (!selectedClubId) return null;
    return { clubId: selectedClubId, total: await loadOpenDebtsTotal(createClient(), selectedClubId) };
  }, [selectedClubId]);
  const query = useClubQuery<{ clubId: string; total: number } | null>(load, null);
  const total = query.data && query.data.clubId === selectedClubId ? query.data.total : null;
  return { total, retrying: query.loading, error: query.error, reload: () => query.reload() };
}
