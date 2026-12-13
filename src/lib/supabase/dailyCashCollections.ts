import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseTable } from './errors';
import { fetchAllRows } from './pagination';
import { fetchProfileNames } from './profileNames';
import { monthRange } from '@/lib/utils';

/** A business date a collector ticked as collected (096). */
export interface DailyCashCollection {
  date: string;
  collected_by: string;
  collected_at: string;
  collector_name: string | null;
}

/**
 * A club's collected dates within [from, to], with the collector's name.
 * Before migration 096 the table does not exist and nothing is collected.
 */
export async function fetchDailyCashCollections(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<DailyCashCollection[]> {
  const result = await fetchAllRows<Omit<DailyCashCollection, 'collector_name'>>(() => supabase
    .from('daily_cash_collections')
    .select('date,collected_by,collected_at')
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true }));
  if (result.error) {
    if (isMissingDatabaseTable(result.error, 'daily_cash_collections')) return [];
    throw result.error;
  }
  const rows = result.data ?? [];
  if (rows.length === 0) return [];
  const names = await fetchProfileNames(supabase, rows.map((row) => row.collected_by));
  return rows.map((row) => ({ ...row, collector_name: names.get(row.collected_by) ?? null }));
}

/** The 097 refusal: the date was ticked as collected, so its money is closed. */
export function isDayCollectedError(error: { code?: string | null; message?: string | null; hint?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.hint === 'day_collected' || /this day is closed/i.test(error.message ?? '');
}

/** Whether a club's business date has been ticked as collected. False before migration 096. */
export async function fetchIsDateCollected(supabase: SupabaseClient, clubId: string, date: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('daily_cash_collections')
    .select('date')
    .eq('club_id', clubId)
    .eq('date', date)
    .maybeSingle();
  if (error) {
    if (isMissingDatabaseTable(error, 'daily_cash_collections')) return false;
    throw error;
  }
  return Boolean(data);
}

/**
 * The club's closed days (096) from the 1st of each month of `dates` through
 * the latest of those dates in it. Before migration 096 nothing is closed.
 */
export async function fetchClosedDaysUpTo(supabase: SupabaseClient, clubId: string, dates: string[]): Promise<string[]> {
  const latestByMonth = new Map<string, string>();
  for (const date of dates) {
    const month = date.slice(0, 7);
    const latest = latestByMonth.get(month);
    if (!latest || date > latest) latestByMonth.set(month, date);
  }
  const closed: string[] = [];
  for (const [month, latest] of latestByMonth) {
    const { data, error } = await supabase
      .from('daily_cash_collections')
      .select('date')
      .eq('club_id', clubId)
      .gte('date', monthRange(month).from)
      .lte('date', latest)
      .order('date', { ascending: true });
    if (error) {
      if (isMissingDatabaseTable(error, 'daily_cash_collections')) return [];
      throw new Error(error.message);
    }
    for (const row of (data ?? []) as Array<{ date?: unknown }>) {
      if (typeof row.date === 'string') closed.push(row.date);
    }
  }
  return closed;
}
