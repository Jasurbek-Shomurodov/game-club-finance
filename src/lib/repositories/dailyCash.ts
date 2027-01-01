import type { SupabaseClient } from '@supabase/supabase-js';
import type { TerminalKindRow } from '@/lib/calculations/terminalReports';
import type { DailyCashGlanceEntry } from '@/lib/calculations/pageGlance';
import { fetchAllRows, type PagedQueryResult } from '@/lib/supabase/pagination';
import type { DailyCashEntry } from '@/types';

/**
 * Daily cash entries as the Daily Cash page reads them
 * (docs/plans/unified-repositories-use-cases.md, slice 3b). The caller passes
 * its own client; each read is scoped to the club and throws the database's
 * error as it came. Writes stay where they are (the page's insert, the
 * `/api/daily-cash` route). Slice 8a added the Telegram report's two date
 * reads (which days are closed, which are ticked collected), sent as before.
 */
export type DailyCashDb = Pick<SupabaseClient, 'from'>;

const DAILY_CASH_COLUMNS = 'id,club_id,date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,qr_counted_from,qr_counted_until,qr_services,terminal_kind,comment,created_by,created_at,updated_at';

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

const GLANCE_COLUMNS = 'date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,terminal_kind';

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

/** A saved day's Terminal amount and where it comes from (265), or null when the day has no entry. */
export async function fetchDayTerminal(db: DailyCashDb, clubId: string, date: string): Promise<DayTerminal | null> {
  const { data, error } = await db
    .from('daily_cash_entries')
    .select('terminal_income,terminal_kind')
    .eq('club_id', clubId)
    .eq('date', date)
    .maybeSingle();
  if (error) throw error;
  return data && { terminal_kind: data.terminal_kind, amount: Number(data.terminal_income) };
}

/** The club's days between two dates that were saved without an approved terminal report (265), oldest first. */
export async function fetchTerminalMissingDates(db: DailyCashDb, clubId: string, from: string, to: string): Promise<string[]> {
  const { data, error } = await fetchAllRows<{ date: string }>(() => db
    .from('daily_cash_entries')
    .select('date')
    .eq('club_id', clubId)
    .eq('terminal_kind', 'missing')
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true }) as never);
  if (error) throw error;
  return (data ?? []).map(({ date }) => date);
}

export interface DayTerminal extends TerminalKindRow {
  amount: number;
}

/**
 * Which of `dates` the club has closed: those with a daily cash entry (an
 * all-zero entry counts), each as YYYY-MM-DD. The scheduled Telegram report
 * waits for it (`closedBusinessDates`). Throws a failed read.
 */
export async function fetchDailyCashEntryDates(db: DailyCashDb, clubId: string, dates: string[]): Promise<string[]> {
  const { data, error } = await db
    .from('daily_cash_entries')
    .select('date')
    .eq('club_id', clubId)
    .in('date', dates);
  if (error) throw error;
  return (data ?? []).map((row: { date: string }) => String(row.date).slice(0, 10));
}

/** A day ticked collected, and when. */
export interface CollectedDayRow {
  date: string;
  collected_at: string;
}

/**
 * The days ticked collected (096) between two dates, oldest first, as the
 * read's result: the Telegram report leaves its uncollected days out when it
 * fails (`getCollectedDays`), so the error is given, not thrown, and a
 * database before 096 gives its error too (never "nothing collected").
 */
export function fetchCollectedDayRows(
  db: DailyCashDb,
  clubId: string,
  from: string,
  to: string,
): Promise<PagedQueryResult<CollectedDayRow>> {
  return fetchAllRows<CollectedDayRow>(() => db
    .from('daily_cash_collections')
    .select('date,collected_at')
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true }) as never);
}
