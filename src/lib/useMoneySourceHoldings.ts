'use client';

import { useCallback, useMemo } from 'react';
import type { CollectionBalances } from '@/lib/calculations/collectedMoney';
import { moneySourceHoldingsOf, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import { createClient } from '@/lib/supabase/client';
import type { ExpenseMethodBalances } from '@/lib/supabase/expenseBalances';
import type { ReserveHoldings } from '@/lib/supabase/ownerReserve';
import { useClubQuery, type ClubQuery, type ClubQueryLoadOptions } from '@/lib/useClubQuery';
import { loadMoneySourceCollected, loadMoneySourceMethodBalances, loadMoneySourceReserve } from '@/lib/usecases/moneySources';

export interface MoneySourceHoldingsQueries {
  /** Game Club money left per method for the date's month, and the dollar rates (125, 184). */
  methodBalances: ClubQuery<ExpenseMethodBalances | null>;
  /** The till and collected money per line on the date, the bar's included (169, 201). */
  collected: ClubQuery<CollectionBalances | null>;
  /** What the reserve holds; owners only (136, 155). */
  reserve: ClubQuery<ReserveHoldings | null>;
  /** The three together, for `moneySourceHeld`. */
  holdings: MoneySourceHoldings;
  /** Any of the three failed to load. */
  error: boolean;
  /** Any of the three is loading with nothing on screen yet. */
  loading: boolean;
  /** Any of the three is re-reading silently (after a save): what is on screen may be out of date. */
  refreshing: boolean;
  /** Reloads all three, e.g. silently after a save. */
  reload: (options?: ClubQueryLoadOptions) => Promise<void>;
}

/**
 * What every "Paid from" source holds for a payment dated `date`: the reads
 * behind the expense form's, the salary record form's and Owner Profit's
 * balances, through the money sources use case (`usecases/moneySources.ts`).
 * Each read keeps its own loading and error state. Nothing is read while
 * `enabled` is false; the reserve is read for owners only.
 */
export function useMoneySourceHoldings({ clubId, date, isOwner, enabled = true }: {
  clubId: string | null | undefined;
  date: string;
  isOwner: boolean;
  enabled?: boolean;
}): MoneySourceHoldingsQueries {
  const loadBalances = useCallback(async (): Promise<ExpenseMethodBalances | null> => (
    clubId ? loadMoneySourceMethodBalances(createClient(), clubId, date) : null
  ), [clubId, date]);
  const methodBalances = useClubQuery<ExpenseMethodBalances | null>(enabled ? loadBalances : null, null);
  const loadCollected = useCallback(async (): Promise<CollectionBalances | null> => (
    clubId ? loadMoneySourceCollected(createClient(), clubId, date) : null
  ), [clubId, date]);
  const collected = useClubQuery<CollectionBalances | null>(enabled ? loadCollected : null, null);
  // The reserve is not the day's money: it is what it holds now.
  const loadReserve = useCallback(async (): Promise<ReserveHoldings | null> => (
    clubId ? loadMoneySourceReserve(createClient(), clubId, { isOwner }) : null
  ), [clubId, isOwner]);
  const reserve = useClubQuery<ReserveHoldings | null>(enabled ? loadReserve : null, null);

  const holdings = useMemo<MoneySourceHoldings>(() => moneySourceHoldingsOf(date, {
    methodBalances: methodBalances.data,
    collected: collected.data,
    reserve: reserve.data,
  }), [collected.data, date, methodBalances.data, reserve.data]);

  const reloadBalances = methodBalances.reload;
  const reloadCollected = collected.reload;
  const reloadReserve = reserve.reload;
  const reload = useCallback(async (options?: ClubQueryLoadOptions) => {
    await Promise.all([reloadBalances(options), reloadCollected(options), reloadReserve(options)]);
  }, [reloadBalances, reloadCollected, reloadReserve]);

  return {
    methodBalances,
    collected,
    reserve,
    holdings,
    error: methodBalances.error || collected.error || reserve.error,
    loading: methodBalances.loading || collected.loading || reserve.loading,
    refreshing: methodBalances.refreshing || collected.refreshing || reserve.refreshing,
    reload,
  };
}
