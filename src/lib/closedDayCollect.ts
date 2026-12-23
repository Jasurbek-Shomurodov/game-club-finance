import 'server-only';
import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { closedDaysToRecollect } from '@/lib/calculations/closedDayRecollect';
import { dayCloseBarAmounts, dayCloseCollectAmounts, hasMethodSums, type MethodSums } from '@/lib/calculations/dayReopen';
import { closeBarRequestId } from '@/lib/closeBarRequestId';
import { fetchClosedDaysUpTo, fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { fetchBarDayFlows, fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { actorName } from '@/lib/telegram/actorName';
import { buildMoneyCollectedNotice, sendClubNotice } from '@/lib/telegram/entryChangeNotification';

/** What closing a day collected, whole sums by method and the bar's cash as `bar`, and which side's collect was refused or failed. */
export interface DayCloseCollectResult {
  taken: MethodSums;
  /** The Game Club money could not be collected. */
  collectFailed: boolean;
  /** The bar's cash could not be collected. */
  barCollectFailed: boolean;
}

interface SideCollect {
  taken: MethodSums;
  failed: boolean;
}

/** Postgres unique_violation: `money_collections_request_method` when two closes save one request id at once. */
const UNIQUE_VIOLATION = '23505';

/** The bar money already collected and dated the day, for the bar's request id; null when it cannot be read (logged). */
async function barCollectedOnDay(supabase: SupabaseClient, clubId: string, date: string): Promise<number | null> {
  try {
    return (await fetchBarDayFlows(supabase, clubId, date))?.collected ?? null;
  } catch (lookupError) {
    console.error('[collections] bar day lookup failed', { clubId, date, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
    return null;
  }
}

/**
 * Collects one side of a closed day, the Game Club methods or the bar's cash:
 * its whole sums from what the tills can still give from that day on
 * (`get_collection_balances`), taken in one `collect_money` call dated that
 * day. Nothing in the till, or no balances (before 169), collects nothing.
 *
 * The Game Club's request id is random: the database refuses to take the same
 * till money twice. It would not for the bar, so the bar's id is derived from
 * the state read (`closeBarRequestId`), the day's collected bar money before
 * the tills: a close that runs in between then changes the sum or empties the
 * till, and never gives the same money a new id. When that money cannot be
 * read, the bar's cash stays in the till and the side is `failed`.
 *
 * An id already stored (`false`, or a unique violation) is another close that
 * took this money: it is not in `taken`, so it is announced once, and the
 * state is read again, which normally finds the till empty. The same id a
 * second time is money that came back to the till under a sum collected
 * before (a collection undone on Collected): `failed`, never passed over.
 *
 * A balance refusal (`INSUFFICIENT_BALANCE`: another collect or an expense
 * took some of the money first) reads the till again: if nothing is left
 * there is nothing to collect and nothing failed; otherwise it tries once
 * more with the fresh sums and a new request id. A second refusal, 42501, any
 * other error, or an unreadable till is `failed`; an unexpected error is
 * logged.
 */
async function collectSide(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
  side: 'gameClub' | 'bar',
): Promise<SideCollect> {
  const failed = { taken: {}, failed: true };
  let refused = false;
  let storedId: string | null = null;
  // One try, one more after a refusal and one after an id already stored.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const collectedOnDay = side === 'bar' ? await barCollectedOnDay(supabase, clubId, date) : null;
    let amounts: MethodSums;
    try {
      const balances = await fetchCollectionBalances(supabase, clubId, date);
      amounts = side === 'bar' ? dayCloseBarAmounts(balances, date) : dayCloseCollectAmounts(balances);
    } catch (lookupError) {
      console.error('[collections] till lookup failed', { clubId, date, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
      return failed;
    }
    if (!hasMethodSums(amounts)) return { taken: {}, failed: false };
    if (side === 'bar' && collectedOnDay === null) return failed;

    const requestId = collectedOnDay === null
      ? crypto.randomUUID()
      : await closeBarRequestId(clubId, date, collectedOnDay, amounts.bar ?? 0);
    if (requestId === storedId) {
      console.error('[collections] the bar\'s cash was collected under this id before', { clubId, date });
      return failed;
    }
    const { data, error } = await supabase.rpc('collect_money', {
      p_club_id: clubId,
      p_request_id: requestId,
      p_date: date,
      p_amounts: amounts,
      p_comment: null,
    });
    if (error ? error.code === UNIQUE_VIOLATION : data === false) {
      storedId = requestId;
      continue;
    }
    if (!error) return { taken: amounts, failed: false };
    if (error.hint === 'INSUFFICIENT_BALANCE' && !refused) {
      refused = true;
      continue;
    }
    if (error.code !== '42501' && error.hint !== 'INSUFFICIENT_BALANCE') {
      console.error('[collections] collecting the closed day failed', { clubId, date, lines: Object.keys(amounts), code: error.code, error: error.message });
    }
    return failed;
  }
  return failed;
}

/**
 * Collects what a closed day still holds: the Game Club money (169), then the
 * bar's cash (201), each its own collection (`collectSide`), so one side's
 * refusal, failure or thrown error never undoes, fails or stops the other's.
 * The bar's day and tills are read after the Game Club collect, just before
 * its own.
 */
export async function collectClosedDay(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<DayCloseCollectResult> {
  const settled = async (side: 'gameClub' | 'bar'): Promise<SideCollect> => {
    try {
      return await collectSide(supabase, clubId, date, side);
    } catch (collectError) {
      console.error('[collections] collecting the closed day failed', { clubId, date, error: collectError instanceof Error ? collectError.message : String(collectError) });
      return { taken: {}, failed: true };
    }
  };
  const gameClub = await settled('gameClub');
  const bar = await settled('bar');
  return { taken: { ...gameClub.taken, ...bar.taken }, collectFailed: gameClub.failed, barCollectFailed: bar.failed };
}

/** A closed day that collected money which came back to its till, and what it took. */
export interface RecollectedDay {
  date: string;
  taken: MethodSums;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Collects money that came back to the Game Club till on `dates` (a deleted
 * or corrected expense, salary payment, exchange or reserve deposit, or
 * raised or moved income) into every closed day on or before each date in
 * its month, the same way closing that day does (`collectSide`): a closed
 * day's Game Club money is collected right away. The bar's cash is left alone:
 * a corrected Game Club entry must not collect it, and since the bar till
 * never resets, the next close takes whatever is in it. Each collect is capped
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
      const { taken } = await collectSide(supabase, clubId, date, 'gameClub');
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
