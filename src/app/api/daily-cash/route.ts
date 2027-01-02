import { after } from 'next/server';
import { recollectClosedDaysAndNotify } from '@/lib/closedDayCollect';
import { collectionBehindRefusal, type DayIncomeRow } from '@/lib/calculations/dayCloseMoney';
import { isQrUncounted, qrIncomeOf } from '@/lib/calculations/qrMoney';
import { isTerminalMissing } from '@/lib/calculations/terminalReports';
import { createClient } from '@/lib/supabase/server';
import { deleteDailyCashEntry } from '@/lib/supabase/dailyCashEntries';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';
import { isInsufficientBalanceError, isPaymentCountInvalidError } from '@/lib/supabase/errors';
import { fetchDayCloseLedger } from '@/lib/supabase/moneyCollections';
import { qrRefusalOf } from '@/lib/qrField';
import { isSaveBusyError, terminalRefusalOf } from '@/lib/terminalField';
import { actorName } from '@/lib/telegram/actorName';
import { buildIncomeChangedNotice, buildIncomeDeletedNotice, sendClubNotice, type IncomeNoticeRow } from '@/lib/telegram/entryChangeNotification';
import { sendWaitingPaymentDayMessages } from '@/lib/telegram/paymentDayDelivery';
import { isIsoDate } from '@/lib/telegram/sendDailyFinanceReport';
import { serverTodayIso } from '@/lib/utils';
import { lookupDailyCashEntryIncomes, lookupDailyCashEntryWithComment } from '@/lib/repositories/entryLookups';

export const maxDuration = 60;
/** Every send ends well before the function may be stopped. */
const DELIVERY_BUDGET_MS = 45_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

const ERRORS = {
  UNAUTHORIZED: 401,
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  DUPLICATE_DATE: 409,
  MONTH_CLOSED: 409,
  DAY_COLLECTED: 409,
  INSUFFICIENT_BALANCE: 409,
  PAYMENT_COUNT_INVALID: 409,
  QR_INCOME_REFUSED: 409,
  TERMINAL_REFUSED: 409,
  BUSY: 409,
  SERVER_ERROR: 500,
} as const;

function errorResponse(code: keyof typeof ERRORS) {
  return Response.json({ code }, { status: ERRORS[code] });
}

/**
 * The refusal of a change that would leave a method below zero, with the day
 * of the collection that took the money (`collectedOn`), so the page can say
 * which day to reopen. Without one the money was spent or exchanged, or the
 * days could not be read: the refusal is the same.
 */
async function insufficientBalanceResponse(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clubId: string,
  before: DayIncomeRow,
  after: DayIncomeRow | null,
) {
  let collectedOn: string | null = null;
  try {
    collectedOn = collectionBehindRefusal(await fetchDayCloseLedger(supabase, clubId, before.date), before, after);
  } catch (lookupError) {
    console.error('[daily-cash] day ledger lookup failed', { clubId, date: before.date, error: lookupError instanceof Error ? lookupError.message : String(lookupError) });
  }
  return Response.json({ code: 'INSUFFICIENT_BALANCE', ...(collectedOn ? { collectedOn } : {}) }, { status: ERRORS.INSUFFICIENT_BALANCE });
}

/**
 * Deletes a daily income entry and tells the club group. The delete runs as
 * the signed-in user, so RLS (owner only, migration 036) decides; a refused
 * or missing row is a 404, a closed month, a collected day or already-spent money a 409 and a
 * database fault a 500,
 * and none of them sends anything.
 */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return errorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as { clubId?: unknown; entryId?: unknown } | null;
  if (!body || !isId(body.clubId) || !isId(body.entryId)) return errorResponse('INVALID_REQUEST');
  const clubId = body.clubId;
  const entryId = body.entryId;

  const { data: entry, error } = await lookupDailyCashEntryIncomes(supabase, clubId, entryId);
  if (error) {
    console.error('[daily-cash] lookup failed', { clubId, entryId, code: error.code, error: error.message });
    return errorResponse('SERVER_ERROR');
  }
  if (!entry) return errorResponse('NOT_FOUND');

  const deletion = await deleteDailyCashEntry(supabase, clubId, entryId);
  if (deletion === 'not_found') return errorResponse('NOT_FOUND');
  if (deletion === 'month_closed') return errorResponse('MONTH_CLOSED');
  if (deletion === 'day_closed') return errorResponse('DAY_COLLECTED');
  if (deletion === 'already_spent') return insufficientBalanceResponse(supabase, clubId, entry, null);
  if (deletion === 'failed') {
    console.error('[daily-cash] deletion failed', { clubId, entryId });
    return errorResponse('SERVER_ERROR');
  }

  // A deletion is silent in Telegram, so the group gets its own notice.
  after(async () => sendClubNotice(
    clubId,
    buildIncomeDeletedNotice(entry as IncomeNoticeRow, await actorName(supabase, user)),
    { entryId },
  ));
  return Response.json({ deleted: true });
}

const INCOME_FIELDS = ['cashIncome', 'cardIncome', 'playstationIncome'] as const;
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** The page's limit; the table refuses longer comments too (migration 221). */
const COMMENT_MAX_LENGTH = 300;

type IncomeEntry = IncomeNoticeRow & { comment: string | null };

/**
 * Saves a correction to a daily income entry and tells the club group what
 * changed. The update runs as the signed-in user, so RLS decides who may edit
 * (owners always, admins within their edit window); a refused or missing row
 * is a 404 and sends nothing, like a deletion. An entry whose four incomes
 * are all zero is saved: it is how a day with no Game Club income is closed
 * (TG-R56). `paymentCountId` is the count of the day's online payments the
 * Terminal amount was filled from (239); without one the column is not named,
 * so the update works on a database that does not have it. `qrIncome` is the
 * typed QR amount of a day whose QR payments nobody counts; the database
 * refuses it on every other day (243), so there it is left out as well, and it
 * may count such a day itself with this very update; `qrUncounted` in the answer
 * says that it still could not. `terminalIncome` is left out on a day whose
 * Terminal comes from the approved reports (265): the database takes it itself
 * and refuses any other amount. On a typed day it has to be there.
 */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return errorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (
    !body || !isId(body.clubId) || !isId(body.entryId)
    || typeof body.date !== 'string' || !isIsoDate(body.date)
    || !INCOME_FIELDS.every((field) => isAmount(body[field]))
    || (body.terminalIncome !== undefined && !isAmount(body.terminalIncome))
    || (body.comment !== null && typeof body.comment !== 'string')
    || (typeof body.comment === 'string' && body.comment.trim().length > COMMENT_MAX_LENGTH)
    || (body.paymentCountId !== undefined && !isId(body.paymentCountId))
    || (body.qrIncome !== undefined && !isAmount(body.qrIncome))
  ) return errorResponse('INVALID_REQUEST');
  const clubId = body.clubId;
  const entryId = body.entryId;
  const context = { clubId, entryId };
  const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;

  const [{ data: club, error: clubError }, { data: before, error: lookupError }] = await Promise.all([
    supabase.from('clubs').select('business_day_start_hour').eq('id', clubId).maybeSingle(),
    lookupDailyCashEntryWithComment(supabase, clubId, entryId),
  ]);
  if (clubError || lookupError) {
    console.error('[daily-cash] lookup failed', { ...context, error: (clubError ?? lookupError)?.message });
    return errorResponse('SERVER_ERROR');
  }
  if (!club || !before) return errorResponse('NOT_FOUND');
  if (body.terminalIncome === undefined && !before.terminal_kind) return errorResponse('INVALID_REQUEST');
  if (body.date > serverTodayIso(new Date(), club.business_day_start_hour)) return errorResponse('INVALID_REQUEST');

  const terminalIncome = body.terminalIncome as number | undefined;
  const changes = {
    date: body.date,
    cash_income: body.cashIncome as number,
    ...(terminalIncome === undefined ? {} : { terminal_income: terminalIncome }),
    card_income: body.cardIncome as number,
    playstation_income: body.playstationIncome as number,
    comment,
  };
  const { data: updated, error } = await supabase
    .from('daily_cash_entries')
    .update({
      ...changes,
      updated_at: new Date().toISOString(),
      ...(body.paymentCountId === undefined ? {} : { payment_count_id: body.paymentCountId }),
      ...(body.qrIncome === undefined ? {} : { qr_income: body.qrIncome }),
    })
    .eq('club_id', clubId)
    .eq('id', entryId)
    .select('id, qr_income, qr_kind, terminal_income, terminal_kind');
  if (error) {
    if (error.code === '23505') return errorResponse('DUPLICATE_DATE');
    if (isMonthClosedError(error)) return errorResponse('MONTH_CLOSED');
    if (isDayCollectedError(error)) return errorResponse('DAY_COLLECTED');
    if (isInsufficientBalanceError(error)) {
      // The QR amount is the typed one, or as it was: what the database would have counted is not known.
      return insufficientBalanceResponse(supabase, clubId, before, { terminal_income: before.terminal_income, ...changes, qr_income: (body.qrIncome as number | undefined) ?? before.qr_income });
    }
    if (isPaymentCountInvalidError(error)) return errorResponse('PAYMENT_COUNT_INVALID');
    if (qrRefusalOf(error)) return errorResponse('QR_INCOME_REFUSED');
    if (terminalRefusalOf(error)) return errorResponse('TERMINAL_REFUSED');
    // An approval in the group, or another save, held this day too long.
    if (before.terminal_kind && isSaveBusyError(error)) return errorResponse('BUSY');
    console.error('[daily-cash] update failed', { ...context, code: error.code, error: error.message });
    return errorResponse('SERVER_ERROR');
  }
  // RLS filtered the update out: the edit window closed or no permission.
  if ((updated ?? []).length === 0) return errorResponse('NOT_FOUND');

  const previous = before as IncomeEntry;
  const [row] = updated!;
  const saved = {
    ...changes,
    terminal_income: row.terminal_kind || terminalIncome === undefined ? Number(row.terminal_income) : terminalIncome,
    terminal_kind: row.terminal_kind as IncomeEntry['terminal_kind'],
    qr_income: row.qr_income as number | null,
    qr_kind: row.qr_kind as IncomeEntry['qr_kind'],
  };
  const terminalChanged = Number(previous.terminal_income ?? 0) !== saved.terminal_income || isTerminalMissing(previous) !== isTerminalMissing(saved);
  const qrChanged = qrIncomeOf(previous) !== qrIncomeOf(saved);

  // The day's online payments (240), when there is something new to say.
  if (body.paymentCountId !== undefined || qrChanged || terminalChanged || before.date !== changes.date) {
    after(() => sendWaitingPaymentDayMessages(clubId, Date.now() + DELIVERY_BUDGET_MS));
  }

  const unchanged = previous.date === changes.date
    && (previous.comment ?? null) === changes.comment
    && Number(previous.cash_income ?? 0) === changes.cash_income
    && !terminalChanged
    && Number(previous.card_income ?? 0) === changes.card_income
    && Number(previous.playstation_income ?? 0) === changes.playstation_income
    && !qrChanged;
  // An edit is otherwise silent, so the group hears about every real change.
  if (!unchanged) {
    after(async () => sendClubNotice(
      clubId,
      buildIncomeChangedNotice(previous, saved, await actorName(supabase, user)),
      { ...context, action: 'changed' },
    ));
  }
  // A closed day's income is locked (097), but more income on an open day, or
  // income moved to one, can free money a closed day of the month could not
  // collect: that day collects it here. Only a correction does: a day's first
  // save goes straight to the database, and what it frees waits for the
  // month's next correction or Collect money (COL-R61).
  const incomeUp = changes.cash_income > Number(previous.cash_income ?? 0)
    || saved.terminal_income > Number(previous.terminal_income ?? 0)
    || changes.card_income > Number(previous.card_income ?? 0)
    || changes.playstation_income > Number(previous.playstation_income ?? 0)
    || (qrIncomeOf(saved) ?? 0) > (qrIncomeOf(previous) ?? 0);
  if (incomeUp || previous.date !== changes.date) {
    await recollectClosedDaysAndNotify(supabase, user, clubId, [previous.date, changes.date]);
  }
  return Response.json({ updated: true, ...(isQrUncounted(saved) ? { qrUncounted: true } : {}) });
}
