'use client';

import { useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery, type ClubQuery } from '@/lib/useClubQuery';
import { EMPTY_OWNER_MONEY, loadOwnerProfit, type OwnerMoneyData } from '@/lib/usecases/ownerProfit';

export interface OwnerProfitQuery extends ClubQuery<OwnerMoneyData> {
  /**
   * Changes exactly when the club or the business today does (a new read): a
   * mutation or confirm dialog that started under an older one is stale.
   */
  loadKey: unknown;
}

/**
 * Every month's owner profit of a club through the business today
 * (`loadOwnerProfit` in `useClubQuery`): only the latest request lands, a
 * failed load shows the error with no figures, a silent reload after a save
 * keeps the screen. No club reads nothing and gives the empty value.
 */
export function useOwnerProfit(clubId: string, businessToday: string): OwnerProfitQuery {
  const load = useCallback(async (isCurrent: () => boolean): Promise<OwnerMoneyData> => (
    clubId ? loadOwnerProfit(createClient(), clubId, { businessToday }, { isCurrent }) : EMPTY_OWNER_MONEY
  ), [businessToday, clubId]);
  const query = useClubQuery(load, EMPTY_OWNER_MONEY);
  return { ...query, loadKey: load };
}
