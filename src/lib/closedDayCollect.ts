import 'server-only';
import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { closedDaysToRecollect } from '@/lib/calculations/closedDayRecollect';
import { dayCloseCollectAmounts, hasMethodSums, type MethodSums } from '@/lib/calculations/dayReopen';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { isMissingDatabaseTable } from '@/lib/supabase/errors';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { actorName } from '@/lib/telegram/actorName';
import { buildMoneyCollectedNotice, sendClubNotice } from '@/lib/telegram/entryChangeNotification';
import { monthRange } from '@/lib/utils';

/** What closing a day collected, whole sums by method, and whether the collect was refused or failed. */
export interface DayCloseCollectResult {
  taken: MethodSums;
  collectFailed: boolean;
}

/**
 * Collects a closed day's Game Club money (169): what the till can still give
 * from that day on (`get_collection_balances`), cash, terminal, card and
 * PlayStation only, floored to whole sums, in one `collect_money` call with a
 * fresh request id dated that day. The bar's cash (201) is never taken.
 * Nothing in the till, or no balances (before 169), collects nothing.
 *
 * A balance refusal (`INSUFFICIENT_BALANCE`: another collect or an expense
 * took some of the money first) reads the till again: if nothing is left
 * there is nothing to collect and nothing failed; otherwise it tries once
 * more with the fresh sums and a new request id. A second refusal, 42501, any
 * other error, or an unreadable till leaves the day closed and reports
 * `collectFailed`; an unexpected error is logged.
 */
export async function collectClosedDay(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<DayCloseCollectResult> {
  const failed = { taken: {}, collectFailed: true };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let amounts: MethodSums;
    try {
      amounts = dayCloseCollectAmounts(await fetchCollectionBalances(supabase, clubId, date));
    } catch (lookupError) {
      console.error('[collections] till lookup failed', { clubId, date, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
      return failed;
    }
    if (!hasMethodSums(amounts)) return { taken: {}, collectFailed: false };

    const { error } = await supabase.rpc('collect_money', {
      p_club_id: clubId,
      p_request_id: crypto.randomUUID(),
      p_date: date,
      p_amounts: amounts,
      p_comment: null,
    });
    if (!error) return { taken: amounts, collectFailed: false };
    if (error.hint === 'INSUFFICIENT_BALANCE') continue;
    if (error.code !== '42501') {
      console.error('[collections] collecting the closed day failed', { clubId, date, code: error.code, error: error.message });
    }
    return failed;
  }
  return failed;
}

/** A closed day that collected money which came back to its till, and what it took. */
export interface RecollectedDay {
  date: string;
  taken: MethodSums;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The club's closed days (096) from the 1st of each month of `dates` through
 * the latest of those dates in it. Before migration 096 nothing is closed.
 */
async function fetchClosedDaysUpTo(supabase: SupabaseClient, clubId: string, dates: string[]): Promise<string[]> {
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

/**
 * Collects money that came back to the Game Club till on `dates` (a deleted
 * or corrected expense, salary payment, exchange or reserve deposit, or
 * raised or moved income) into every closed day on or before each date in
 * its month, the same way closing that day does (`collectClosedDay`): a
 * closed day's Game Club money is collected right away. Each collect is capped
 * by that day's own running balance, so an earlier capped day takes back its
 * own leftover and the later days take the rest. Each day collects once,
 * earliest first, and only if it is still closed just before its collect (a
 * day reopened in between is skipped).
 *
 * Never throws: the caller's own change has already succeeded. An unreadable
 * list of closed days or a failed check or collect is logged and skipped; a
 * member without collect rights (42501) is skipped silently. Returns the days
 * that took money and what each took.
 */
export async function recollectClosedDays(
  supabase: SupabaseClient,
  clubId: string,
  dates: readonly string[],
): Promise<RecollectedDay[]> {
  const valid = [...new Set(dates.filter((date) => ISO_DATE.test(date)))];
  if (valid.length === 0) return [];

  let days: string[];
  try {
    days = closedDaysToRecollect(valid, await fetchClosedDaysUpTo(supabase, clubId, valid));
  } catch (lookupError) {
    console.error('[collections] closed days lookup failed', { clubId, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
    return [];
  }

  const recollected: RecollectedDay[] = [];
  for (const date of days) {
    try {
      if (!(await fetchIsDateCollected(supabase, clubId, date))) continue;
      const { taken } = await collectClosedDay(supabase, clubId, date);
      if (hasMethodSums(taken)) recollected.push({ date, taken });
    } catch (collectError) {
      const message = collectError instanceof Error ? collectError.message
        : typeof (collectError as { message?: unknown } | null)?.message === 'string' ? (collectError as { message: string }).message : String(collectError);
      console.error('[collections] collecting a closed day again failed', { clubId, date, error: message });
    }
  }
  return recollected;
}

/**
 * `recollectClosedDays`, then, after the response, one "money collected"
 * notice per day that took money, as closing a day sends. For every route
 * whose change can put Game Club money back into a till; it never throws and
 * never changes the route's own reply.
 */
export async function recollectClosedDaysAndNotify(
  supabase: SupabaseClient,
  user: User,
  clubId: string,
  dates: readonly string[],
): Promise<RecollectedDay[]> {
  const recollected = await recollectClosedDays(supabase, clubId, dates);
  if (recollected.length > 0) {
    after(async () => {
      const actor = await actorName(supabase, user);
      for (const { date, taken } of recollected) {
        await sendClubNotice(clubId, buildMoneyCollectedNotice(date, taken, actor, null), { date, action: 'money_collected' });
      }
    });
  }
  return recollected;
}
