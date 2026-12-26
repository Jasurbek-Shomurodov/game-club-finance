import type { SupabaseClient } from '@supabase/supabase-js';
import {
  COLLECTIONS_MARKED_FROM,
  parseCollectedMoneyMoves,
  parseCollectionBalances,
  type CollectedLine,
  type CollectedMoneyMove,
  type CollectionBalances,
} from '@/lib/calculations/collectedMoney';
import { parseBarDayFlows, type BarDayFlows } from '@/lib/calculations/barDayMoney';
import { parseDayCloseLedger, type DayCloseLedger } from '@/lib/calculations/dayCloseMoney';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from './errors';
import { fetchAllRows } from './pagination';

/**
 * Collections and what collected money paid between two dates (169). Before
 * migration 169 nothing has been collected.
 */
export async function fetchCollectedMoneyMoves(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<CollectedMoneyMove[]> {
  const { data, error } = await supabase.rpc('get_collected_money_moves', { p_club_id: clubId, p_from: from, p_to: to });
  if (error) {
    if (isMissingDatabaseFunction(error, 'get_collected_money_moves')) return [];
    throw new Error(error.message);
  }
  return parseCollectedMoneyMoves(data);
}

/**
 * `fetchCollectedMoneyMoves` with each collect that is its day's own marked
 * (`ownDay`): what `listUncollectedDays` needs to tell which day's money a
 * collection took. One made before `COLLECTIONS_MARKED_FROM` is its day's own
 * without the mark, as in `get_day_close_ledger` (250). Before migration 249
 * none is.
 */
export async function fetchCollectedMoneyMovesWithOwnDays(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<CollectedMoneyMove[]> {
  const [moves, own] = await Promise.all([
    fetchCollectedMoneyMoves(supabase, clubId, from, to),
    fetchAllRows<{ request_id: string }>(() => supabase
      .from('money_collections')
      .select('request_id')
      .eq('club_id', clubId)
      .or(`own_day.eq.true,created_at.lt.${COLLECTIONS_MARKED_FROM}`)
      .gte('date', from)
      .lte('date', to)
      .order('id')),
  ]);
  if (own.error && !isMissingDatabaseColumn(own.error, 'own_day')) throw new Error(own.error.message);
  const ownIds = new Set((own.data ?? []).map((row) => row.request_id));
  return moves.map((move) => (move.kind === 'collect' && ownIds.has(move.id) ? { ...move, ownDay: true } : move));
}

/** What the till and collected money can give per method, and the bar's line (201), on a day; null before migration 169. */
export async function fetchCollectionBalances(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<CollectionBalances | null> {
  const { data, error } = await supabase.rpc('get_collection_balances', { p_club_id: clubId, p_date: date });
  if (error) {
    if (isMissingDatabaseFunction(error, 'get_collection_balances')) return null;
    throw new Error(error.message);
  }
  return parseCollectionBalances(data);
}

/** The bar's flows on one day (205), for the Collect form's Bar row; null before migration 205. */
export async function fetchBarDayFlows(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<BarDayFlows | null> {
  const { data, error } = await supabase.rpc('get_bar_day_money', { p_club_id: clubId, p_date: date });
  if (error) {
    if (isMissingDatabaseFunction(error, 'get_bar_day_money')) return null;
    throw new Error(error.message);
  }
  return parseBarDayFlows(data);
}

/**
 * Every day's own till money and collections around a day's close (249), read
 * at once: what `planDayClose` works from. Throws on any failure, a database
 * without the function and a malformed reply included: a close then collects
 * nothing rather than guess (never the whole till, as before 26 Dec 2026).
 */
export async function fetchDayCloseLedger(supabase: SupabaseClient, clubId: string, date: string): Promise<DayCloseLedger> {
  const { data, error } = await supabase.rpc('get_day_close_ledger', { p_club_id: clubId, p_date: date });
  if (error) throw new Error(error.message);
  const ledger = parseDayCloseLedger(data);
  if (!ledger) throw new Error('get_day_close_ledger gave an unreadable reply.');
  return ledger;
}

/** Owner: give a collection back to the till. */
export async function deleteMoneyCollection(supabase: SupabaseClient, clubId: string, requestId: string) {
  return supabase.rpc('delete_money_collection', { p_club_id: clubId, p_request_id: requestId });
}

/** Owner: move collected money into the reserve on a day; `bar` moves collected bar money as a bar deposit (201). */
export async function moveCollectedToReserve(
  supabase: SupabaseClient,
  input: { clubId: string; id: string; date: string; method: CollectedLine; amount: number; comment: string | null },
) {
  return supabase.rpc('move_collected_to_reserve', {
    p_club_id: input.clubId,
    p_id: input.id,
    p_date: input.date,
    p_payment_method: input.method,
    p_amount: input.amount,
    p_comment: input.comment,
  });
}

/** The 169 refusal: collected money does not hold that much. */
export function isCollectedInsufficientError(error: { hint?: string | null; message?: string | null } | null | undefined): boolean {
  return Boolean(error) && (error?.hint === 'COLLECTED_INSUFFICIENT' || /insufficient collected money/i.test(error?.message ?? ''));
}

/**
 * The 201 refusal of a request id already stored for a different reserve entry: a retry whose
 * amount, line or date differs from the move that was saved under the id. The earlier move stands.
 */
export function isReserveRequestReusedError(error: { hint?: string | null; message?: string | null } | null | undefined): boolean {
  return Boolean(error) && (error?.hint === 'reserve_request_reused' || /already been used for a different reserve entry/i.test(error?.message ?? ''));
}

/** Ids per request: an `in` filter rides in the URL. */
const EXPENSE_CATEGORY_CHUNK = 150;

/**
 * Which of these club expenses collected money paid (`paid_from_collected`,
 * 169), for lists that name the money an expense came from (Financial
 * analysis' largest payments) from rows that do not carry the column. Before
 * 169 nothing was paid from collected money: an empty set. Throws the Supabase
 * error of any other failed read.
 */
export async function fetchCollectedPaidExpenseIds(
  supabase: Pick<SupabaseClient, 'from'>,
  clubId: string,
  ids: Iterable<string>,
): Promise<Set<string>> {
  const wanted = Array.from(new Set(ids));
  const paid = new Set<string>();
  for (let start = 0; start < wanted.length; start += EXPENSE_CATEGORY_CHUNK) {
    const { data, error } = await supabase
      .from('expenses')
      .select('id')
      .eq('club_id', clubId)
      .eq('paid_from_collected', true)
      .in('id', wanted.slice(start, start + EXPENSE_CATEGORY_CHUNK));
    if (isMissingDatabaseColumn(error, 'paid_from_collected')) return new Set();
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ id: string }>) paid.add(row.id);
  }
  return paid;
}

/**
 * The category of each of these club expenses, by id (collected money's
 * "where it went" donut, 169). Ids the club does not own are simply absent.
 * Throws the Supabase error of a failed read.
 */
export async function fetchExpenseCategories(
  supabase: Pick<SupabaseClient, 'from'>,
  clubId: string,
  ids: Iterable<string>,
): Promise<Map<string, string>> {
  const wanted = Array.from(new Set(ids));
  const categories = new Map<string, string>();
  for (let start = 0; start < wanted.length; start += EXPENSE_CATEGORY_CHUNK) {
    const { data, error } = await supabase
      .from('expenses')
      .select('id,category')
      .eq('club_id', clubId)
      .in('id', wanted.slice(start, start + EXPENSE_CATEGORY_CHUNK));
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ id: string; category: string }>) categories.set(row.id, row.category);
  }
  return categories;
}
