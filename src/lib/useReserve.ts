'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery, type ClubQuery } from '@/lib/useClubQuery';
import { emptyReserve, loadReserve, type ClubReserve } from '@/lib/usecases/reserve';

export interface ReserveQuery extends Pick<ClubQuery<ClubReserve>, 'loading' | 'refreshing' | 'error' | 'reload'> {
  /** The reserve's ledgers and figures at `asOf`. */
  reserve: ClubReserve;
}

export interface UseReserveParams {
  /** The business today: the ledgers are read through it. */
  throughDate: string;
  /** The day the dated figures (`on`, `monthMoves`) are counted at. Another day re-derives them without reading again. */
  asOf: string;
  /** See `loadReserve`: the Dashboard reads strictly, the Reserve page leniently (D5). */
  strict?: boolean;
  /** False: nothing is read and nothing is loading (a member who may not see the reserve). */
  enabled?: boolean;
}

/**
 * The owner reserve of a club (`loadReserve` in `useClubQuery`): only the
 * latest request lands, a failed load shows the error with no figures, a
 * silent reload keeps the screen. With no club it reads nothing and gives the
 * empty reserve. A new `asOf` re-derives the figures from the loaded ledgers.
 */
export function useReserve(clubId: string, { throughDate, asOf, strict = false, enabled = true }: UseReserveParams): ReserveQuery {
  // The loader reads the day through a ref so picking another day is not a new loader (which would read again).
  const asOfRef = useRef(asOf);
  useEffect(() => { asOfRef.current = asOf; }, [asOf]);
  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!clubId) return emptyReserve(asOfRef.current);
    return loadReserve(createClient(), clubId, { throughDate, asOf: asOfRef.current }, { strict, isCurrent });
  }, [clubId, strict, throughDate]);
  const [initial] = useState(() => emptyReserve(asOf));
  const { data, loading, refreshing, error, reload } = useClubQuery<ClubReserve>(enabled ? load : null, initial);
  const reserve = useMemo(() => (data.asOf === asOf ? data : buildReserveView(data.ledgers, { asOf })), [data, asOf]);
  return { reserve, loading, refreshing, error, reload };
}
