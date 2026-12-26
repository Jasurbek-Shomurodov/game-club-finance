import 'server-only';
import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { BAR_LINE } from '@/lib/calculations/collectedMoney';
import { planDayClose } from '@/lib/calculations/dayCloseMoney';
import { hasMethodSums, type MethodSums } from '@/lib/calculations/dayReopen';
import { closeDayRequestId } from '@/lib/closeDayRequestId';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { fetchDayCloseLedger } from '@/lib/supabase/moneyCollections';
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

const messageOf = (error: unknown): string => (error instanceof Error ? error.message
  : typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : String(error));

/**
 * Collects one side of a closed day, the Game Club methods or the bar's cash:
 * the day's own money not collected yet, as far as the till can give it
 * (`planDayClose`), taken in one `collect_day_money` call dated that day. Money of
 * other days stays in the till. Nothing of the day's to take collects nothing.
 *
 * Because other days' money stays there, the database would let a second
 * close at the same moment take it, so the request id is derived from the
 * state read (`closeDayRequestId`): the same state gives the same id, which is
 * stored once.
 *
 * An id already stored (`false`, or a unique violation) is another close that
 * took this money: it is not in `taken`, so it is announced once, and the
 * state is read again, which normally finds the day collected. The same id a
 * second time is `failed`, never passed over.
 *
 * A balance refusal (`INSUFFICIENT_BALANCE`: an expense or another collect
 * took some of the money first) reads the state again: if nothing is left to
 * take, nothing failed; otherwise it tries once more with the fresh sums. A
 * second refusal, 42501, any other error, or a ledger that cannot be read
 * (`fetchDayCloseLedger`) is `failed`; an unexpected error is logged.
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
    let amounts: MethodSums;
    let requests: string[];
    try {
      const ledger = await fetchDayCloseLedger(supabase, clubId, date);
      const plan = planDayClose(ledger, date);
      amounts = side === 'bar' ? { [BAR_LINE]: plan.bar } : plan.gameClub;
      requests = ledger.requests[side];
    } catch (lookupError) {
      console.error('[collections] till lookup failed', { clubId, date, error: messageOf(lookupError) });
      return failed;
    }
    if (!hasMethodSums(amounts)) return { taken: {}, failed: false };

    const requestId = await closeDayRequestId(side, clubId, date, requests, amounts);
    if (requestId === storedId) {
      console.error('[collections] the day\'s money was collected under this id before', { clubId, date, side });
      return failed;
    }
    const { data, error } = await supabase.rpc('collect_day_money', {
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
 * Collects a closed day's own money (owner, 26 Dec 2026): the Game Club's
 * (169), then the bar's cash (201), each its own collection (`collectSide`),
 * so one side's refusal, failure or thrown error never undoes, fails or stops
 * the other's. Each reads the ledger just before its own collect.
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
      console.error('[collections] collecting the closed day failed', { clubId, date, error: messageOf(collectError) });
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
 * After money came back to the Game Club till on `dates` (a deleted or
 * corrected expense, salary payment, exchange or reserve deposit, or raised or
 * moved income), collects what the closed days of those months can now be
 * collected of, the same way closing them does (`collectSide`): each closed
 * day its own money only, so money that comes back to an open day stays in the
 * till until that day is closed. Every closed day of the month is looked at,
 * later ones too: a shortfall on an earlier day may have capped a later close,
 * and no other close picks that up. The bar's cash is left alone: a corrected
 * Game Club entry must not collect it. The month is read once, and only the
 * days with something to take are collected, earliest first, each only if it
 * is still closed just before its collect (a day reopened in between is
 * skipped).
 *
 * Never throws: the caller's own change has already succeeded. An unreadable
 * month or a failed check or collect is logged and skipped; a member without
 * collect rights (42501) is skipped silently. Returns the days that took money
 * and what each took.
 */
export async function recollectClosedDays(
  supabase: SupabaseClient,
  clubId: string,
  dates: readonly string[],
): Promise<RecollectedDay[]> {
  const months = [...new Set(dates.filter((date) => ISO_DATE.test(date)).map((date) => date.slice(0, 7)))].sort();
  const recollected: RecollectedDay[] = [];
  for (const month of months) {
    let days: string[];
    try {
      const ledger = await fetchDayCloseLedger(supabase, clubId, `${month}-01`);
      days = ledger.closed.filter((day) => day.startsWith(month) && hasMethodSums(planDayClose(ledger, day).gameClub)).sort();
    } catch (lookupError) {
      console.error('[collections] closed days lookup failed', { clubId, month, error: messageOf(lookupError) });
      continue;
    }
    for (const date of days) {
      try {
        if (!(await fetchIsDateCollected(supabase, clubId, date))) continue;
        const { taken } = await collectSide(supabase, clubId, date, 'gameClub');
        if (hasMethodSums(taken)) recollected.push({ date, taken });
      } catch (collectError) {
        console.error('[collections] collecting a closed day again failed', { clubId, date, error: messageOf(collectError) });
      }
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
