import { after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { isMissingDatabaseTable } from '@/lib/supabase/errors';
import { deleteMoneyCollection, fetchCollectionBalances, isCollectedInsufficientError } from '@/lib/supabase/moneyCollections';
import {
  addMethodSums,
  dayCloseCollectAmounts,
  groupCollectionsByRequest,
  hasMethodSums,
  type DayCollectionRow,
  type MethodSums,
} from '@/lib/calculations/dayReopen';
import { actorName } from '@/lib/telegram/actorName';
import {
  buildDayCollectedNotice,
  buildDayUncollectedNotice,
  buildMoneyCollectedNotice,
  sendClubNotice,
} from '@/lib/telegram/entryChangeNotification';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && ISO_DATE.test(value);

const ERRORS = {
  UNAUTHORIZED: 401,
  INVALID_REQUEST: 400,
  FORBIDDEN: 403,
  RESERVE_ALREADY_USED: 409,
  SERVER_ERROR: 500,
} as const;

function errorResponse(code: keyof typeof ERRORS) {
  return Response.json({ code }, { status: ERRORS[code] });
}

async function readRequest(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return errorResponse('UNAUTHORIZED');
  const body = await request.json().catch(() => null) as { clubId?: unknown; date?: unknown } | null;
  if (!body || !isId(body.clubId) || !isDate(body.date)) return errorResponse('INVALID_REQUEST');
  return { supabase, user, clubId: body.clubId, date: body.date };
}

function rpcFailure(error: { code?: string; message?: string; hint?: string }, context: Record<string, unknown>) {
  if (error.code === '42501') return errorResponse('FORBIDDEN');
  // Undoing a collection whose reserve money was already spent or returned (137).
  if (error.hint === 'reserve_already_used') return errorResponse('RESERVE_ALREADY_USED');
  if (error.code === '22007') return errorResponse('INVALID_REQUEST');
  console.error('[collections] rpc failed', { ...context, code: error.code, error: error.message });
  return errorResponse('SERVER_ERROR');
}

/** What closing a day collected, whole sums by method, and whether the collect was refused or failed. */
interface DayCloseCollectResult {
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
async function collectClosedDay(
  supabase: Awaited<ReturnType<typeof createClient>>,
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

/**
 * Closes a business date and tells the club group. The RPC runs as the
 * signed-in user and decides access (migration 096); a date that was already
 * ticked succeeds without a second "day closed" notice. Either way the day's
 * Game Club money still in the till is then collected (`collectClosedDay`),
 * with its own "money collected" notice when anything was taken. The reply
 * names what was collected (`taken`) and whether the collect failed
 * (`collectFailed`, the day stays closed).
 */
export async function POST(request: Request) {
  const parsed = await readRequest(request);
  if (parsed instanceof Response) return parsed;
  const { supabase, user, clubId, date } = parsed;

  const { data: ticked, error } = await supabase.rpc('mark_daily_cash_collected', { p_club_id: clubId, p_date: date });
  if (error) return rpcFailure(error, { clubId, date, action: 'mark' });

  const { taken, collectFailed } = await collectClosedDay(supabase, clubId, date);

  if (ticked || hasMethodSums(taken)) {
    after(async () => {
      const actor = await actorName(supabase, user);
      if (ticked) await sendClubNotice(clubId, buildDayCollectedNotice(date, actor), { date, action: 'collected' });
      if (hasMethodSums(taken)) {
        await sendClubNotice(clubId, buildMoneyCollectedNotice(date, taken, actor, null), { date, action: 'money_collected' });
      }
    });
  }
  return Response.json({ collected: true, taken, collectFailed });
}

/** What reopening a day did with its collections, whole sums by method. */
interface DayCollectionsResult {
  /** Given back to the till. */
  returned: MethodSums;
  /** Refused by the never-negative check: that money already paid an expense or went into the reserve. */
  kept: MethodSums;
  /** Still collected for another reason: the undo failed, or the collection also holds the bar's cash. */
  failed: MethodSums;
  /** The day's collections could not be read; nothing was given back. */
  lookupFailed: boolean;
}

/**
 * Gives a reopened day's Game Club collections (169) back to the till: each
 * request id dated that day goes through the owner-only
 * `delete_money_collection`, and only one it reports as removed counts as
 * returned. One the database refuses because its money already paid an
 * expense or went into the reserve stays collected (`kept`); any other error
 * is `failed`, and the rest still go back. The bar's cash (201) stays
 * collected, and so does a collection that also holds it, since undoing it
 * would take the bar's money too (`failed`). Reads and deletes are scoped to
 * the club and the day.
 */
async function returnDayCollections(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clubId: string,
  date: string,
): Promise<DayCollectionsResult> {
  const { data, error } = await supabase
    .from('money_collections')
    .select('request_id, payment_method, amount')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('created_at', { ascending: true });
  if (error) {
    // Before migration 169 nothing has been collected.
    if (isMissingDatabaseTable(error, 'money_collections')) return { returned: {}, kept: {}, failed: {}, lookupFailed: false };
    console.error('[collections] day collections lookup failed', { clubId, date, code: error.code, error: error.message });
    return { returned: {}, kept: {}, failed: {}, lookupFailed: true };
  }

  const returned: MethodSums[] = [];
  const kept: MethodSums[] = [];
  const failed: MethodSums[] = [];
  for (const { requestId, amounts, withOther } of groupCollectionsByRequest((data ?? []) as DayCollectionRow[])) {
    if (withOther) {
      failed.push(amounts);
      continue;
    }
    const { data: removed, error: deleteError } = await deleteMoneyCollection(supabase, clubId, requestId);
    if (!deleteError) {
      // False: someone else already undid it; nothing went back now.
      if (removed === true) returned.push(amounts);
      continue;
    }
    if (isCollectedInsufficientError(deleteError)) {
      kept.push(amounts);
      continue;
    }
    console.error('[collections] giving a collection back failed', {
      clubId, date, requestId, code: deleteError.code, error: deleteError.message,
    });
    failed.push(amounts);
  }
  return { returned: addMethodSums(returned), kept: addMethodSums(kept), failed: addMethodSums(failed), lookupFailed: false };
}

/**
 * Reopens a day (owner only, enforced by the RPCs): removes its collected
 * tick, then gives the day's collections back to the till, whether or not the
 * day was ticked. The reply names what went back (`returned`), what stayed
 * collected because it was already spent (`kept`) and what stayed for another
 * reason (`failed`), whole sums by method, and whether the day's collections
 * could not be read (`lookupFailed`). The "day reopened" notice goes only
 * when the day was ticked.
 */
export async function DELETE(request: Request) {
  const parsed = await readRequest(request);
  if (parsed instanceof Response) return parsed;
  const { supabase, user, clubId, date } = parsed;

  let wasCollected: boolean;
  try {
    wasCollected = await fetchIsDateCollected(supabase, clubId, date);
  } catch (lookupError) {
    console.error('[collections] lookup failed', { clubId, date, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
    return errorResponse('SERVER_ERROR');
  }

  const { error } = await supabase.rpc('unmark_daily_cash_collected', { p_club_id: clubId, p_date: date });
  if (error) return rpcFailure(error, { clubId, date, action: 'unmark' });

  const result = await returnDayCollections(supabase, clubId, date);

  // Each collection given back is told by its own activity notice (183, "Сбор денег отменён"),
  // which the page asks for right away; this notice only says the day reopened.
  if (wasCollected) {
    after(async () => sendClubNotice(clubId, buildDayUncollectedNotice(date, await actorName(supabase, user)), { date, action: 'uncollected' }));
  }
  return Response.json({ collected: false, ...result });
}
