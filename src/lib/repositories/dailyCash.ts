import type { SupabaseClient } from '@supabase/supabase-js';
import type { DailyCashGlanceEntry } from '@/lib/calculations/pageGlance';
import type { DailyCashEntry } from '@/types';

/**
 * Daily cash entries as the Daily Cash page reads them
 * (docs/plans/unified-repositories-use-cases.md, slice 3b). The caller passes
 * its own client; each read is scoped to the club and throws the database's
 * error as it came. Writes stay where they are (the page's insert, the
 * `/api/daily-cash` route).
 */
export type DailyCashDb = Pick<SupabaseClient, 'from'>;

const DAILY_CASH_COLUMNS = 'id,club_id,date,cash_income,terminal_income,card_income,playstation_income,comment,created_by,created_at,updated_at';

/** The club's entry for one date, or null when there is none (one entry per club and date). */
export async function fetchDailyCashEntry(db: DailyCashDb, clubId: string, date: string): Promise<DailyCashEntry | null> {
  const { data, error } = await db
    .from('daily_cash_entries')
    .select(DAILY_CASH_COLUMNS)
    .eq('club_id', clubId)
    .eq('date', date)
    .maybeSingle();
  if (error) throw error;
  return data as DailyCashEntry | null;
}

const GLANCE_COLUMNS = 'date,cash_income,terminal_income,card_income,playstation_income';

/**
 * The entries' amounts between two dates, oldest first, for the month glance
 * (the picked month and the one before it). Two months are at most 62 rows:
 * well inside one response, so no paging.
 */
export async function fetchDailyCashGlanceRows(db: DailyCashDb, clubId: string, from: string, to: string): Promise<DailyCashGlanceEntry[]> {
  const { data, error } = await db
    .from('daily_cash_entries')
    .select(GLANCE_COLUMNS)
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true });
  if (error) throw error;
  return (data ?? []) as DailyCashGlanceEntry[];
}
