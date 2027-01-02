import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseFunction, isMissingDatabaseTable } from './errors';
import { fetchProfileNames } from './profileNames';

type DatabaseErrorLike = { code?: string | null; message?: string | null; hint?: string | null };

/** The 278 refusal: the row's month was closed by an owner, for everyone and from every source. */
export function isMonthClosedError(error: DatabaseErrorLike | null | undefined): boolean {
  return error?.hint === 'month_closed';
}

/** A month an owner closed (278). */
export interface MonthClose {
  closedAt: string;
  /** Null when the person's name cannot be read. */
  closedByName: string | null;
}

export interface MonthCloseState {
  /** Null while the month is open. */
  close: MonthClose | null;
  /** Migration 278 is applied: a month can be closed. */
  supported: boolean;
}

export const MONTH_CLOSE_UNKNOWN: MonthCloseState = { close: null, supported: false };

/** Whether a club's month (YYYY-MM) is closed, and by whom. Before 278 no month is. */
export async function fetchMonthClose(supabase: SupabaseClient, clubId: string, month: string): Promise<MonthCloseState> {
  const { data, error } = await supabase
    .from('month_closes')
    .select('closed_by,closed_at')
    .eq('club_id', clubId)
    .eq('month', `${month}-01`)
    .maybeSingle();
  if (error) {
    if (isMissingDatabaseTable(error, 'month_closes')) return MONTH_CLOSE_UNKNOWN;
    throw error;
  }
  if (!data) return { close: null, supported: true };
  const names = await fetchProfileNames(supabase, [data.closed_by]);
  return { close: { closedAt: data.closed_at, closedByName: names.get(data.closed_by) ?? null }, supported: true };
}

/** The club's closed months (YYYY-MM) from `from`'s month to `to`'s. None before 278. */
export async function fetchClosedMonths(supabase: Pick<SupabaseClient, 'from'>, clubId: string, from: string, to: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('month_closes')
    .select('month')
    .eq('club_id', clubId)
    .gte('month', `${from.slice(0, 7)}-01`)
    .lte('month', to)
    .order('month', { ascending: true });
  if (error) {
    if (isMissingDatabaseTable(error, 'month_closes')) return [];
    throw error;
  }
  return (data ?? []).map((row) => String(row.month).slice(0, 7));
}

/** Whether one of the dates is in a closed month. */
export async function fetchIsMonthClosed(supabase: Pick<SupabaseClient, 'from'>, clubId: string, dates: readonly string[]): Promise<boolean> {
  const months = new Set(dates.map((date) => date.slice(0, 7)));
  const sorted = [...months].sort();
  if (sorted.length === 0) return false;
  return (await fetchClosedMonths(supabase, clubId, `${sorted[0]}-01`, `${sorted[sorted.length - 1]}-01`)).some((month) => months.has(month));
}

/** `not_finished`: the month is not over on the club's business date. */
export type MonthCloseFailure = 'forbidden' | 'not_finished' | 'migration_required' | 'failed';

async function changeMonth(supabase: Pick<SupabaseClient, 'rpc'>, rpcName: 'close_month' | 'reopen_month', clubId: string, month: string): Promise<MonthCloseFailure | null> {
  const { error } = await supabase.rpc(rpcName, { p_club_id: clubId, p_month: `${month}-01` });
  if (!error) return null;
  if (isMissingDatabaseFunction(error, rpcName)) return 'migration_required';
  if (error.code === '42501') return 'forbidden';
  return error.hint === 'month_not_finished' ? 'not_finished' : 'failed';
}

/** Closes a finished month (owner). Closing one that is closed already changes nothing. */
export const closeMonth = (supabase: Pick<SupabaseClient, 'rpc'>, clubId: string, month: string) => changeMonth(supabase, 'close_month', clubId, month);

/** Reopens a closed month (owner). */
export const reopenMonth = (supabase: Pick<SupabaseClient, 'rpc'>, clubId: string, month: string) => changeMonth(supabase, 'reopen_month', clubId, month);
