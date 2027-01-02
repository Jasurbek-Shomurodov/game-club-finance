import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcceptedTerminalReport } from '@/lib/calculations/terminalReports';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';
import type { TerminalDecision, TerminalPhoto } from '../paymentsBot/update';
import type { UnsureReason } from './read';

/**
 * Writes of a terminal report's photo (docs/plans/terminal-report-photos.md),
 * with the service role; the picture itself is never kept. Each throws the
 * database's error.
 */

/** Why a photo has no amount to approve: the reader's own reasons, or one of the bot's. `no_close_date` is both: also when it is not known whether a report was closed before the club's Terminal began to come from reports. */
export type PhotoUnsureReason = UnsureReason
  /** Taken, and not read to the end (yet). */
  | 'not_finished'
  /** The run that read it was cut off, and the group was told so. */
  | 'cut_off'
  /** Telegram did not give the file. */
  | 'no_file'
  /** Fewer than two readings, or a report without a readable number. */
  | 'not_confirmed'
  /** The figures of a report do not give its card money for certain. */
  | 'no_amount'
  /** A report on it is not closed: an X report, or no reading saw a closing time. */
  | 'shift_open'
  /** Every report on it was counted from an approved photo before. */
  | 'already_counted'
  /** The same, or of the days before the club's Terminal began to come from reports. */
  | 'before_start'
  /** The club sent too many photos that day. */
  | 'too_many';

const UNIQUE_VIOLATION = '23505';

/**
 * Takes the photo before it is read: its row's id, or null when this message
 * was taken already. Telegram sends an update again when the answer is slow,
 * and only one of the two may use the day's requests.
 */
export async function claimPhoto(db: SupabaseClient, clubId: string, photo: TerminalPhoto, businessDate: string): Promise<string | null> {
  const { data, error } = await db.from('terminal_report_photos').insert({
    club_id: clubId,
    chat_id: photo.chatId,
    message_id: photo.messageId,
    sender_telegram_user_id: photo.telegramUserId,
    business_date: businessDate,
    status: 'unsure',
    unsure_reason: 'not_finished' satisfies PhotoUnsureReason,
  }).select('id').single();
  if (error?.code === UNIQUE_VIOLATION) return null;
  if (error) throw error;
  return data.id as string;
}

/** What is kept of one report on a photo. */
export interface SavedReading {
  report: AcceptedTerminalReport;
  amount: number | null;
  counted: boolean;
}

export async function saveReadings(db: SupabaseClient, clubId: string, photoId: string, readings: readonly SavedReading[]): Promise<void> {
  if (readings.length === 0) return;
  const { error } = await db.from('terminal_report_readings').insert(readings.map(({ report, amount, counted }) => ({
    photo_id: photoId,
    club_id: clubId,
    terminal_number: report.terminalNumber,
    report_number: report.reportNumber,
    kind: report.kind,
    opened_at: report.openedAt,
    closed_at: report.closedAt,
    card_sales: report.cardSales,
    card_returns: report.cardReturns,
    cash_sales: report.cashSales,
    cash_returns: report.cashReturns,
    total_received: report.totalReceived,
    gross_cash: report.grossCash,
    gross_card: report.grossCard,
    card_amount: amount,
    counted,
  })));
  if (error) throw error;
}

/** How the reading ended: an amount that waits for a person, or why there is none. */
export type PhotoOutcome = { model: string | null } & ({ cardAmount: number } | { unsure: PhotoUnsureReason });

export async function finishPhoto(db: SupabaseClient, clubId: string, photoId: string, outcome: PhotoOutcome): Promise<void> {
  const { error } = await db.from('terminal_report_photos').update({
    model: outcome.model,
    ...('unsure' in outcome
      ? { status: 'unsure', unsure_reason: outcome.unsure, card_amount: null }
      : { status: 'read', unsure_reason: null, card_amount: outcome.cardAmount }),
  }).eq('club_id', clubId).eq('id', photoId);
  if (error) throw error;
}

/** Notes that the reading of a photo was cut off; false when it has ended by now, or somebody noted it first. Only who gets true tells the group. */
export async function markCutOff(db: SupabaseClient, clubId: string, photoId: string): Promise<boolean> {
  const { data, error } = await db.from('terminal_report_photos').update({ unsure_reason: 'cut_off' satisfies PhotoUnsureReason })
    .eq('club_id', clubId).eq('id', photoId).eq('unsure_reason', 'not_finished' satisfies PhotoUnsureReason).select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

export async function saveReplyId(db: SupabaseClient, clubId: string, photoId: string, replyMessageId: number): Promise<void> {
  const { error } = await db.from('terminal_report_photos').update({ reply_message_id: replyMessageId }).eq('club_id', clubId).eq('id', photoId);
  if (error) throw error;
}

/**
 * What came of approving a photo. Approved: `approved` while Terminal of its date
 * is typed; `approved_filled`, the saved day has it now; `approved_filled_closed`,
 * the same of a day that was closed without a report (275), so that money is not
 * collected; `approved_waiting`, the day's first save takes it; `approved_kept`,
 * the saved amount is not the reports'. Not approved: `already_decided` when somebody was first,
 * `already_counted` when another photo's approval has one of its reports,
 * `needs_reread` when it left one to a photo that was taken back since,
 * `month_closed` when an owner closed the day's month (278), `day_collected` when the day is closed with a report (before 275, closed at all), `unknown` when this chat has no such
 * photo to decide.
 */
export type ApprovalResult =
  | 'approved' | 'approved_filled' | 'approved_filled_closed' | 'approved_waiting' | 'approved_kept'
  | 'already_decided' | 'already_counted' | 'needs_reread' | 'month_closed' | 'day_collected' | 'unknown';

/**
 * Approves a photo that waits for it. The database checks and approves in one
 * step, one approval of a club at a time: two photos of one report approved at
 * the same moment must not both count.
 */
export async function approvePhoto(db: SupabaseClient, { photoId, chatId, telegramUserId, personName }: TerminalDecision): Promise<ApprovalResult> {
  const { data, error } = await db.rpc('terminal_report_approve_photo', {
    p_photo_id: photoId, p_chat_id: chatId, p_user_id: telegramUserId, p_name: personName,
  });
  if (isMonthClosedError(error)) return 'month_closed';
  if (error) throw error;
  return data as ApprovalResult;
}

/**
 * What came of taking an approved photo back (265). `_changed`: the saved day has
 * less now, or is missing; `_others`: photos of that date that left a report to it
 * went with it. The rest changed nothing: `money_spent` when Terminal would go
 * below what was already spent or collected of it.
 */
export type WithdrawalResult =
  | 'withdrawn' | 'withdrawn_changed' | 'withdrawn_others' | 'withdrawn_others_changed'
  | 'not_approved' | 'month_closed' | 'day_collected' | 'money_spent' | 'unknown';

/** Takes an approved photo back, for anyone in its group. */
export async function withdrawPhoto(db: SupabaseClient, { photoId, chatId, telegramUserId, personName }: TerminalDecision): Promise<WithdrawalResult> {
  const { data, error } = await db.rpc('terminal_report_withdraw_photo', {
    p_photo_id: photoId, p_chat_id: chatId, p_user_id: telegramUserId, p_name: personName,
  });
  if (isMonthClosedError(error)) return 'month_closed';
  if (error) throw error;
  return data as WithdrawalResult;
}

/** Denies a photo that waits for a decision; false when somebody decided it first. */
export async function denyPhoto(db: SupabaseClient, clubId: string, { photoId, telegramUserId, personName }: TerminalDecision, now: Date): Promise<boolean> {
  const { data, error } = await db.from('terminal_report_photos').update({
    status: 'denied',
    decided_by_telegram_user_id: telegramUserId,
    decided_by_name: personName,
    decided_at: now.toISOString(),
  }).eq('club_id', clubId).eq('id', photoId).eq('status', 'read').select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}
