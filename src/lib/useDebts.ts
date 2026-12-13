'use client';

import { useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery, type ClubQuery } from '@/lib/useClubQuery';
import { loadDebts } from '@/lib/usecases/debts';
import type { NewDebt } from '@/types';

const NO_DEBTS: NewDebt[] = [];

/**
 * The club's whole debt ledger (`loadDebts` in `useClubQuery`): only the
 * latest request lands, a failed load shows the error with no debts, a
 * silent reload after a save keeps the screen. With no club it reads nothing.
 */
export function useDebts(clubId: string): ClubQuery<NewDebt[]> {
  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!clubId) return NO_DEBTS;
    try {
      return await loadDebts(createClient(), clubId);
    } catch (error) {
      if (isCurrent()) console.error('Failed to load debts', error);
      throw error;
    }
  }, [clubId]);
  return useClubQuery<NewDebt[]>(load, NO_DEBTS);
}
