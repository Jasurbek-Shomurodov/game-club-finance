import { after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { isMissingDatabaseTable } from '@/lib/supabase/errors';
import { deleteMoneyCollection, isCollectedInsufficientError } from '@/lib/supabase/moneyCollections';
import { collectClosedDay } from '@/lib/closedDayCollect';
import {
  addMethodSums,
  groupCollectionsByRequest,
  hasMethodSums,
  type DayCollectionRow,
  type MethodSums,
} from '@/lib/calculations/dayReopen';
import { isTerminalMissing } from '@/lib/calculations/terminalReports';
import { actorName } from '@/lib/telegram/actorName';
import { fetchDayTerminal } from '@/lib/repositories/dailyCash';
import { lookupDayCollections } from '@/lib/repositories/entryLookups';
import { loadCollectedDayMoney } from '@/lib/usecases/dayCollected';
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
  // Undoing a collection whose reserve money was already spent or returned (137). Since 148 closing a
  // day never deposits into the reserve, so only a database from before 148 still answers this.
  if (error.hint === 'reserve_already_used') return errorResponse('RESERVE_ALREADY_USED');
  if (error.code === '22007') return errorResponse('INVALID_REQUEST');
  console.error('[collections] rpc failed', { ...context, code: error.code, error: error.message });
  return errorResponse('SERVER_ERROR');
}

/** What the day-closed notice says of the day, read by the service role; what cannot be read is left out of it. */
async function forNotice<T>(read: () => Promise<T>, context: Record<string, unknown>): Promise<T | null> {
  try {
    return await read();
  } catch (readError) {
    console.error('[collections] day read failed', { ...context, error: readError instanceof Error ? readError.message : String(readError) });
    return null;
  }
}

/**
 * Closes a business date and tells the club group. The RPC runs as the
 * signed-in user and decides access (the `collection` feature, migration 148;
 * closing a day never touches the reserve); a date that was already ticked
 * succeeds without a second "day closed" notice. Either way that day's own
 * Game Club money and bar cash are then collected, as far as they still are in
 * their tills, each as its own collection (`collectClosedDay`; other days'
 * money stays), with a "money collected" notice on
 * a day that was already closed when anything was taken. The reply names what
 * was collected (`taken`, the bar's cash as `bar`) and which side's collect
 * failed (`collectFailed` Game Club, `barCollectFailed` the bar; the day stays
 * closed).
 */
export async function POST(request: Request) {
  const parsed = await readRequest(request);
  if (parsed instanceof Response) return parsed;
  const { supabase, user, clubId, date } = parsed;

  const { data: ticked, error } = await supabase.rpc('mark_daily_cash_collected', { p_club_id: clubId, p_date: date });
  if (error) return rpcFailure(error, { clubId, date, action: 'mark' });

  const { taken, collectFailed, barCollectFailed } = await collectClosedDay(supabase, clubId, date);

  if (ticked || hasMethodSums(taken)) {
    after(async () => {
      const actor = await actorName(supabase, user);
      if (ticked) {
        // The service role reads the day, so a collector whose role cannot read every ledger still
        // sends the full figures; the RPC above already checked the user may close this club's day.
        const [money, terminal] = await Promise.all([
          forNotice(() => loadCollectedDayMoney(createServiceClient(), clubId, date), { clubId, date, read: 'money' }),
          forNotice(() => fetchDayTerminal(createServiceClient(), clubId, date), { clubId, date, read: 'terminal' }),
        ]);
        // One message per close: what was collected ends the day-closed notice.
        await sendClubNotice(
          clubId, buildDayCollectedNotice(date, actor, money, taken, terminal !== null && isTerminalMissing(terminal)), { date, action: 'collected' },
        );
      } else if (hasMethodSums(taken)) {
        // A day already closed: only the collect happened, told by its own notice.
        await sendClubNotice(clubId, buildMoneyCollectedNotice(date, taken, actor, null), { date, action: 'money_collected' });
      }
    });
  }
  return Response.json({ collected: true, taken, collectFailed, barCollectFailed });
}

/** What reopening a day did with its collections, whole sums by method. */
interface DayCollectionsResult {
  /** Given back to the till. */
  returned: MethodSums;
  /** Refused by the never-negative check: that money already paid an expense or went into the reserve. */
  kept: MethodSums;
  /** Still collected for another reason: the undo failed. */
  failed: MethodSums;
  /** The day's collections could not be read; nothing was given back. */
  lookupFailed: boolean;
}

/**
 * Gives a reopened day's collections back to their tills, the Game Club
 * methods (169) and the bar's cash (201): each request id dated that day goes
 * through the owner-only `delete_money_collection`, which undoes it whole,
 * and only one it reports as removed counts as returned. One the database
 * refuses because its money already paid for something or went into the
 * reserve stays collected (`kept`); any other error is `failed`, and the rest
 * still go back. Reads and deletes are scoped to the club and the day.
 */
async function returnDayCollections(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clubId: string,
  date: string,
): Promise<DayCollectionsResult> {
  const { data, error } = await lookupDayCollections(supabase, clubId, date);
  if (error) {
    // Before migration 169 nothing has been collected.
    if (isMissingDatabaseTable(error, 'money_collections')) return { returned: {}, kept: {}, failed: {}, lookupFailed: false };
    console.error('[collections] day collections lookup failed', { clubId, date, code: error.code, error: error.message });
    return { returned: {}, kept: {}, failed: {}, lookupFailed: true };
  }

  const returned: MethodSums[] = [];
  const kept: MethodSums[] = [];
  const failed: MethodSums[] = [];
  for (const { requestId, amounts } of groupCollectionsByRequest((data ?? []) as DayCollectionRow[])) {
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
