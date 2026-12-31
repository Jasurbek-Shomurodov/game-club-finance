import type { SupabaseClient } from '@supabase/supabase-js';
import { shiftPaymentDate } from '../calculations/paymentDays';
import { fetchClubBusinessDayStartHour } from '../repositories/clubs';
import { fetchDailyCashEntryDates, fetchDayTerminal } from '../repositories/dailyCash';
import { fetchPaymentDayMessages, type PaymentDayMessageRow } from '../repositories/paymentDays';
import { createServiceClient } from '../supabase/service';
import { loadOnlinePaymentsUntil, loadServiceTotalsBetween, serviceTotals } from '../usecases/onlinePayments';
import { serverTodayIso } from '../utils';
import { targetChatId } from './clubChat';
import { decidePaymentDayMessage, refusedTotals, sameTotals, toldTotals, type DayTotals, type PaymentDayDecision } from './paymentDayMessage';
import { sendTelegramMessage, TelegramSendError } from './sendDailyFinanceReport';

/**
 * Sends a club's waiting messages about its days' online payments (migration
 * 240) to its own group, one at a time and in order; `decidePaymentDayMessage`
 * says what. Best effort: a failure is logged and never thrown, so the count,
 * the save or the report that asked for it never fails because of Telegram.
 *
 * A row is claimed first. It is given back only when its message was certainly
 * not posted, for the next call or the hourly report run; one whose fate is
 * unknown is never sent again.
 */

export interface PaymentDayDeliveryOptions {
  /** Epoch ms by which every send must have finished; no row is claimed after it. */
  deadlineAt?: number;
  now?: () => number;
}

/** More than one day's counts and saves ever leave waiting; the rest waits for the next call. */
const MAX_MESSAGES = 10;
/** How many ended days are looked at for payments that came later. */
const LATE_DAYS = 7;

const errorMessage = (error: unknown) => (error instanceof Error
  ? error.message
  : typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : String(error));

/** Telegram certainly did not post the message, so sending it again cannot duplicate it. */
const notDelivered = (error: unknown) => error instanceof TelegramSendError && error.retryable && !error.requiresManualReview;
/** Telegram may have posted it: a timeout after the request went out. */
const perhapsDelivered = (error: unknown) => !(error instanceof TelegramSendError) || error.requiresManualReview;

/** The day's payments for a row that carries no totals: up to the save, or, for a late update, as they are now. */
async function liveTotals(db: SupabaseClient, row: PaymentDayMessageRow, history: readonly PaymentDayMessageRow[], now: Date): Promise<DayTotals | null> {
  const startHour = await fetchClubBusinessDayStartHour(db, row.club_id);
  const day = await loadOnlinePaymentsUntil(db, row.club_id, {
    date: row.date, startHour, now: row.kind === 'late' ? now : new Date(row.created_at),
  });
  if (!day) return null;
  const told = row.kind === 'late' ? toldTotals(history) : null;
  const [toldNow = null] = told ? await loadServiceTotalsBetween(db, row.club_id, [told.range]) : [];
  return { services: serviceTotals(day.payments), range: { start: day.from, end: day.until }, toldNow };
}

async function settle(db: SupabaseClient, id: number, outcome: 'sent' | 'failed' | 'silent', { services, range }: PaymentDayDecision, baseline: boolean) {
  const { error } = await db.rpc('settle_payment_day_message', {
    p_id: id, p_outcome: outcome, p_services: services, p_baseline: baseline,
    p_counted_from: range?.start.toISOString() ?? null, p_counted_until: range?.end.toISOString() ?? null,
  });
  // It stays claimed, so it is never sent again.
  if (error) throw error;
}

async function release(db: SupabaseClient, clubId: string, id: number) {
  const { error } = await db.rpc('release_payment_day_message', { p_id: id });
  if (error) console.error('[telegram/payment-day] release failed', { clubId, id, error: error.message });
}

export async function deliverPaymentDayMessages(db: SupabaseClient, clubId: string, options: PaymentDayDeliveryOptions = {}): Promise<{ sent: number }> {
  const result = { sent: 0 };
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = targetChatId(clubId);
  // Nowhere to send: leave the rows waiting rather than claim and drop them.
  if (!botToken || !chatId) return result;
  const { deadlineAt, now = Date.now } = options;

  try {
    for (let handled = 0; handled < MAX_MESSAGES && (deadlineAt === undefined || now() < deadlineAt); handled += 1) {
      const { data, error } = await db.rpc('claim_payment_day_message', { p_club_id: clubId });
      if (error) {
        console.error('[telegram/payment-day] claim failed', { clubId, code: error.code, error: error.message });
        break;
      }
      const row = ((data ?? []) as PaymentDayMessageRow[])[0];
      if (!row) break;

      let decision;
      try {
        const history = (await fetchPaymentDayMessages(db, clubId, row.date, row.date)).filter((item) => item.settled_at !== null);
        decision = decidePaymentDayMessage(
          row, history, row.services ? null : await liveTotals(db, row, history, new Date(now())),
          row.kind === 'save' || row.kind === 'edit' ? await fetchDayTerminal(db, clubId, row.date) : null,
        );
      } catch (readError) {
        // Nothing was sent: it waits for the next call, and so do the ones after it.
        console.error('[telegram/payment-day] not read', { clubId, id: row.id, error: errorMessage(readError) });
        await release(db, clubId, row.id);
        break;
      }
      if (decision.text === null) {
        await settle(db, row.id, 'silent', decision, decision.baseline);
        continue;
      }
      try {
        await sendTelegramMessage({ botToken, chatId, text: decision.text, deadlineAt, now });
      } catch (sendError) {
        console.error('[telegram/payment-day] message failed', { clubId, id: row.id, error: errorMessage(sendError) });
        if (notDelivered(sendError)) await release(db, clubId, row.id);
        // Refused for good: the group knows nothing of it, so the next one gives the whole again.
        else await settle(db, row.id, 'failed', decision, decision.baseline && perhapsDelivered(sendError));
        break;
      }
      result.sent += 1;
      await settle(db, row.id, 'sent', decision, decision.baseline);
    }
  } catch (error) {
    console.error('[telegram/payment-day] delivery failed', { clubId, error: errorMessage(error) });
  }
  return result;
}

/** The same for a route, after its answer: with its own service client, and never throwing either. */
export async function sendWaitingPaymentDayMessages(clubId: string, deadlineAt: number): Promise<void> {
  try {
    await deliverPaymentDayMessages(createServiceClient(), clubId, { deadlineAt });
  } catch (error) {
    console.error('[telegram/payment-day] delivery not started', { clubId, error: errorMessage(error) });
  }
}

/**
 * Asks for one update of each ended, saved day for which payments arrived after
 * the group was told: the very time it was told about has other payments now.
 * A close that only moved, the day's own or the one before it, brings nothing
 * new and is not announced. Run hourly, so never one message per payment. A day
 * the group was told nothing about is left alone, and so are totals that
 * Telegram refused for good: only other ones are tried again. A payment that
 * was imported since (241) did not arrive late: it never asks for an update.
 */
export async function queueLatePaymentDays(db: SupabaseClient, clubId: string, at: Date): Promise<void> {
  if (!targetChatId(clubId)) return;
  try {
    const startHour = await fetchClubBusinessDayStartHour(db, clubId);
    const to = shiftPaymentDate(serverTodayIso(at, startHour), -1);
    const from = shiftPaymentDate(to, 1 - LATE_DAYS);
    const messages = await fetchPaymentDayMessages(db, clubId, from, to);
    const known = [...new Set(messages.map(({ date }) => date))].flatMap((date) => {
      const rows = messages.filter((row) => row.date === date);
      const told = toldTotals(rows);
      const refused = rows.map(refusedTotals).findLast((totals) => totals !== null);
      // A row that was claimed and never settled leaves its day alone too: the group may have it.
      return told && rows.every((row) => row.settled_at !== null) ? [{ date, announced: refused ? [told, refused] : [told] }] : [];
    });
    if (known.length === 0) return;
    const saved = new Set(await fetchDailyCashEntryDates(db, clubId, known.map(({ date }) => date)));
    const days = known.filter(({ date }) => saved.has(date));
    // Read once for all of them, in the order they are taken off below.
    const now = await loadServiceTotalsBetween(db, clubId, days.flatMap(({ announced }) => announced.map(({ range }) => range)));
    for (const { date, announced } of days) {
      const same = announced.map(({ services }) => sameTotals(services, now.shift()!));
      if (same.includes(true)) continue;
      const { error } = await db.rpc('queue_late_payment_day', { p_club_id: clubId, p_date: date });
      if (error) throw error;
    }
  } catch (error) {
    console.error('[telegram/payment-day] late payments not checked', { clubId, error: errorMessage(error) });
  }
}

/** Drops the messages that waited for three days: an old day is no news. */
export async function expirePaymentDayMessages(db: SupabaseClient): Promise<void> {
  try {
    const { error } = await db.rpc('expire_payment_day_messages');
    if (error) throw error;
  } catch (error) {
    console.error('[telegram/payment-day] expiry failed', { error: errorMessage(error) });
  }
}
