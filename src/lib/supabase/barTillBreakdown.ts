import type { SupabaseClient } from '@supabase/supabase-js';
import { parseBarTillFlows, type BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { isMissingDatabaseFunction } from './errors';

/** The bar till's flows from 1 December 2026 (230), what was carried over into that day included (234), through `date` (217), for Reports' "Bar money now" (its dialog and the till's shortfall); null before migration 217. */
export async function fetchBarTillBreakdown(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<BarTillFlows | null> {
  const { data, error } = await supabase.rpc('get_bar_till_breakdown', { p_club_id: clubId, p_date: date });
  if (error) {
    if (isMissingDatabaseFunction(error, 'get_bar_till_breakdown')) return null;
    throw new Error(error.message);
  }
  return parseBarTillFlows(data);
}
