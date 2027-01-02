'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchIsMonthClosed } from '@/lib/supabase/monthCloses';

/**
 * Whether the picked date's month was closed by an owner (278), so a form can
 * say so before saving. A failed check returns false: the database still
 * refuses the write.
 */
export function useClosedMonth(clubId: string | null | undefined, date: string | null | undefined): boolean {
  const month = date ? date.slice(0, 7) : null;
  const key = clubId && month ? `${clubId}:${month}` : null;
  const [closed, setClosed] = useState<{ key: string; value: boolean } | null>(null);

  useEffect(() => {
    if (!clubId || !month) return;
    let current = true;
    const settle = (value: boolean) => { if (current) setClosed({ key: `${clubId}:${month}`, value }); };
    fetchIsMonthClosed(createClient(), clubId, [`${month}-01`]).then(settle, () => settle(false));
    return () => { current = false; };
  }, [clubId, month]);

  return key !== null && closed?.key === key && closed.value;
}
