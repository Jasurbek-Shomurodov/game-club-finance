import type { SupabaseClient } from '@supabase/supabase-js';
import { isClosed, photoCardAmount } from '@/lib/calculations/terminalReports';
import { fetchClubBusinessDayStartHour, fetchTerminalReportsFrom } from '@/lib/repositories/clubs';
import { fetchDayTerminal } from '@/lib/repositories/dailyCash';
import {
  countReportPhotosSince, fetchApprovedReadings, fetchPhotoReports, fetchReportPhoto, fetchReportsWithdrawnAt, fetchTerminalChange, type ReportPhoto,
} from '@/lib/repositories/terminalReports';
import { businessRangeInstants, serverTodayIso } from '@/lib/utils';
import { ownGroupOf } from '../clubChat';
import type { OwnerBotKeyboard } from '../ownerBot/keyboard';
import { PAYMENTS_BOT_USERNAME } from '../paymentsBot/config';
import { answerPress, errorCode, isWrittenByGroupAdmin, paymentsBotToken, redrawInGroup, replyInGroup } from '../paymentsBot/notices';
import { canAnswer } from '../paymentsBot/privateChat';
import type { TerminalDecision, TerminalPhoto } from '../paymentsBot/update';
import { BOT_MODEL_TIMEOUT_MS, MAX_PHOTOS_A_DAY, readsTerminalReports, REPLY_RESERVE_MS } from './config';
import { photoDate } from './photoDate';
import { createTerminalReportReader } from './read';
import { approvePhoto, claimPhoto, denyPhoto, finishPhoto, saveReadings, saveReplyId, withdrawPhoto, type ApprovalResult, type PhotoUnsureReason } from './save';
import { downloadTelegramPhoto, TelegramFileError } from './telegramFile';
import {
  amountText, cancelKeyboard, dateHelpText, dayAfterCancelLine, DAY_LINES, decidedText, decisionKeyboard, failedText, limitText, nothingNewText, PRESS_TEXTS,
  sendAgainLine, shiftOpenText, soonText, terminalChangedText, unsureText, type AskAgainReason,
} from './texts';

/**
 * A photo of a card terminal's report sent to a club's own group with
 * `/terminal <date>`: read, kept as figures and answered with two buttons, and
 * the press of one of them, or of the one that takes an approval back
 * (docs/plans/terminal-report-photos.md). The database puts an approved amount in
 * Daily Cash (265) from the club's start date on; before it, it is for checking
 * only.
 *
 * Neither function throws: Telegram would send the update again and hold back
 * the payments after it.
 */

/** Everything outside the app and its database, for the tests to replace. */
export interface TerminalTools {
  createReader: () => ReturnType<typeof createTerminalReportReader>;
  download: (fileId: string, timeoutMs: number) => Promise<Uint8Array>;
  reply: typeof replyInGroup;
  isGroupAdmin: typeof isWrittenByGroupAdmin;
  answerPress: typeof answerPress;
  redraw: typeof redrawInGroup;
}

const TOOLS: TerminalTools = {
  createReader: () => createTerminalReportReader(process.env, undefined, BOT_MODEL_TIMEOUT_MS),
  download: (fileId, timeoutMs) => downloadTelegramPhoto({ botToken: paymentsBotToken(), fileId, timeoutMs }),
  reply: replyInGroup,
  isGroupAdmin: isWrittenByGroupAdmin,
  answerPress,
  redraw: redrawInGroup,
};

const DOWNLOAD_TIMEOUT_MS = 8_000;
/** Telegram makes a JPEG of every photo that is not sent as a file. */
const PHOTO_TYPE = 'image/jpeg';

/**
 * Reads the photo and replies to it. Only in the one group of a club that has
 * terminal reports; the other club's group is told "soon", any other chat gets
 * silence.
 */
export async function answerTerminalPhoto(db: SupabaseClient, photo: TerminalPhoto, deadlineAt: number, tools: TerminalTools = TOOLS): Promise<void> {
  const clubId = ownGroupOf(photo.chatId)?.clubId ?? null;
  if ((photo.botName !== null && photo.botName !== PAYMENTS_BOT_USERNAME) || clubId === null || !canAnswer()) return;
  if (!readsTerminalReports(clubId)) {
    await tools.reply(photo, soonText(), deadlineAt);
    return;
  }
  try {
    await readAndReply(db, clubId, photo, deadlineAt, tools);
  } catch (error) {
    console.error('[telegram/terminal-reports] photo not handled:', errorCode(error));
    await tools.reply(photo, failedText(), deadlineAt);
  }
}

async function readAndReply(db: SupabaseClient, clubId: string, photo: TerminalPhoto, deadlineAt: number, tools: TerminalTools): Promise<void> {
  const say = (text: string) => tools.reply(photo, text, deadlineAt);
  const startHour = await fetchClubBusinessDayStartHour(db, clubId);
  const today = serverTodayIso(new Date(), startHour);
  const businessDate = photoDate(photo.words, today);
  if (businessDate === null) {
    await say(dateHelpText(today));
    return;
  }
  const read = tools.createReader();
  if (!read) {
    console.error('[telegram/terminal-reports] photo not read: no model is configured');
    await say(failedText());
    return;
  }

  const photoId = await claimPhoto(db, clubId, photo, businessDate);
  if (photoId === null) return;
  const unsure = async (reason: PhotoUnsureReason, model: string | null, text: string) => {
    await finishPhoto(db, clubId, photoId, { unsure: reason, model });
    await say(text);
  };
  const askAgain = (reason: AskAgainReason, model: string | null) => unsure(reason, model, unsureText(businessDate, reason));
  // Counted with this one in it, so that two at once cannot both be the last.
  if (await countReportPhotosSince(db, clubId, businessRangeInstants({ from: today, to: today }, startHour).start) > MAX_PHOTOS_A_DAY) {
    await unsure('too_many', null, limitText());
    return;
  }

  const readUntil = deadlineAt - REPLY_RESERVE_MS;
  let image: Uint8Array;
  try {
    image = await tools.download(photo.fileId, Math.min(DOWNLOAD_TIMEOUT_MS, readUntil - Date.now()));
  } catch (error) {
    console.error('[telegram/terminal-reports] photo not downloaded:', error instanceof TelegramFileError ? error.reason : errorCode(error));
    await askAgain('no_file', null);
    return;
  }
  const reading = await read(image, PHOTO_TYPE, { deadlineAt: readUntil });
  if (reading.unsure) {
    if (reading.unsure === 'no_answer') {
      console.error('[telegram/terminal-reports] no model answered:', reading.failures.map(({ model, reason }) => `${model} ${reason}`).join(', ') || 'no time left');
    }
    await askAgain(reading.unsure, reading.model);
    return;
  }

  const numbers = reading.reports.flatMap(({ reportNumber }) => [reportNumber, reportNumber - 1]);
  const { amount, reports } = photoCardAmount(reading.reports, await fetchApprovedReadings(db, clubId, numbers));
  const nothingNew = reports.every(({ countedBefore }) => countedBefore !== null);
  // No X report has been seen yet. Counted once, its figures would keep the closed report of the same number out.
  const open = reading.reports.filter((report) => !isClosed(report)).map(({ reportNumber }) => reportNumber);
  const cardAmount = reading.confirmed && open.length === 0 && !nothingNew ? amount : null;
  await saveReadings(db, clubId, photoId, reports.map((item) => ({
    report: item.report, amount: item.amount, counted: cardAmount !== null && item.countedBefore === null,
  })));
  if (cardAmount === null) {
    if (!reading.confirmed) await askAgain('not_confirmed', reading.model);
    else if (open.length > 0) await unsure('shift_open', reading.model, shiftOpenText(businessDate, open));
    else if (nothingNew) await unsure('already_counted', reading.model, nothingNewText(reports, reading.droppedReports));
    else await askAgain('no_amount', reading.model);
    return;
  }

  await finishPhoto(db, clubId, photoId, { cardAmount, model: reading.model });
  const replyId = await tools.reply(photo, amountText(businessDate, cardAmount, reports, reading.droppedReports), deadlineAt, decisionKeyboard(photoId));
  if (replyId === null) return;
  try {
    await saveReplyId(db, clubId, photoId, replyId);
  } catch (error) {
    // The buttons carry the photo's id, so they work without it.
    console.warn('[telegram/terminal-reports] reply not noted:', errorCode(error));
  }
}

/**
 * Approves or denies what was read, for the person who sent the photo and the
 * group's administrators, or takes an approval back, for anyone in the group.
 * The first press decides; a later one is told what was decided. A saved day that
 * changed by it is told in a message of its own below the photo.
 */
export async function answerTerminalDecision(db: SupabaseClient, press: TerminalDecision, deadlineAt: number, tools: TerminalTools = TOOLS): Promise<void> {
  if (!canAnswer()) return;
  let answer: PressAnswer;
  try {
    answer = await (press.decision === 'withdrawn' ? withdraw(db, press) : decide(db, press, deadlineAt, tools));
  } catch (error) {
    console.error('[telegram/terminal-reports] press not handled:', errorCode(error));
    answer = { text: PRESS_TEXTS.failed() };
  }
  const { text, redrawn, notice } = answer;
  // Side by side, and none throws.
  await Promise.all([
    // Where the message itself does not show the answer, it stays until the person closes it.
    tools.answerPress(press, text, redrawn === undefined, deadlineAt),
    redrawn && tools.redraw(press, redrawn.text, deadlineAt, redrawn.keyboard),
    notice && tools.reply({ chatId: press.chatId, messageId: notice.messageId }, notice.text, deadlineAt),
  ]);
}

interface PressAnswer {
  /** For the person who pressed. */
  text: string;
  /** The bot's message with what was decided and the buttons that are left; not set while it stays as it is. */
  redrawn?: { text: string; keyboard: OwnerBotKeyboard | null };
  /** For the group, below the photo: the saved day has another Terminal now. */
  notice?: { messageId: number; text: string } | null;
}

/** The refusals that leave the photo and its buttons as they are. */
const REFUSED = { unknown: PRESS_TEXTS.unknown, needs_reread: PRESS_TEXTS.needsReread, day_collected: PRESS_TEXTS.dayCollected, money_spent: PRESS_TEXTS.moneySpent };
const refusal = (result: string): PressAnswer | null => (Object.hasOwn(REFUSED, result) ? { text: REFUSED[result as keyof typeof REFUSED]() } : null);

/** What the database already did is only told here: a read that fails leaves out what it would have said. */
async function told<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    console.error('[telegram/terminal-reports] outcome not read:', errorCode(error));
    return null;
  }
}

async function decide(db: SupabaseClient, press: TerminalDecision, deadlineAt: number, tools: TerminalTools): Promise<PressAnswer> {
  const photo = await fetchReportPhoto(db, press.chatId, press.photoId);
  if (!photo || photo.status === 'unsure') return { text: PRESS_TEXTS.unknown() };
  if (press.telegramUserId !== photo.senderTelegramUserId && !await tools.isGroupAdmin(press, deadlineAt)) return { text: PRESS_TEXTS.notAllowed() };

  if (photo.status === 'read' && press.decision === 'approved') {
    const result = await approvePhoto(db, press);
    const refused = refusal(result);
    if (refused) return refused;
    if (result === 'already_counted') return { text: PRESS_TEXTS.countedMeanwhile(await countedMeanwhile(db, photo)) };
    if (result !== 'already_decided') {
      const [day, notice] = await Promise.all([
        approvedDayLine(db, photo, result), result === 'approved_filled' ? changeNotice(db, press, photo, 'decidedAt') : null,
      ]);
      return { text: PRESS_TEXTS.saved('approved'), redrawn: approvedMessage(press, photo, press.personName, day), notice };
    }
  }
  if (photo.status === 'read' && press.decision === 'denied' && await denyPhoto(db, photo.clubId, press, new Date())) {
    return { text: PRESS_TEXTS.saved('denied'), redrawn: { text: decidedText(press.text, photo, { status: 'denied', name: press.personName }), keyboard: null } };
  }
  return decidedBefore(db, press, photo.status === 'read' ? await fetchReportPhoto(db, press.chatId, press.photoId) : photo);
}

/** Decided by somebody else, or by a press before this one. The buttons are still there when the message could not be redrawn then. */
async function decidedBefore(db: SupabaseClient, press: TerminalDecision, photo: ReportPhoto | null): Promise<PressAnswer> {
  if (photo?.status !== 'approved' && photo?.status !== 'denied') return { text: PRESS_TEXTS.failed() };
  if (photo.withdrawnAt !== null) return { text: PRESS_TEXTS.decidedBefore('withdrawn', photo.withdrawnByName ?? ''), redrawn: await cancelledMessage(db, press, photo) };
  const name = photo.decidedByName ?? '';
  return {
    text: PRESS_TEXTS.decidedBefore(photo.status, name),
    redrawn: photo.status === 'denied'
      ? { text: decidedText(press.text, photo, { status: 'denied', name }), keyboard: null }
      : approvedMessage(press, photo, name, await approvedDayLine(db, photo)),
  };
}

async function withdraw(db: SupabaseClient, press: TerminalDecision): Promise<PressAnswer> {
  const before = await fetchReportPhoto(db, press.chatId, press.photoId);
  if (!before) return { text: PRESS_TEXTS.unknown() };
  const result = await withdrawPhoto(db, press);
  const refused = refusal(result);
  if (refused) return refused;
  const photo = await told(fetchReportPhoto(db, press.chatId, press.photoId)) ?? { ...before, withdrawnByName: press.personName };
  if (result === 'not_approved') return photo.withdrawnAt ? decidedBefore(db, press, photo) : { text: PRESS_TEXTS.unknown() };

  const sendAgain = result.startsWith('withdrawn_others') ? await sendAgainOf(db, photo) : null;
  const [redrawn, notice] = await Promise.all([
    cancelledMessage(db, press, photo, sendAgain), result.endsWith('_changed') ? changeNotice(db, press, photo, 'withdrawnAt', sendAgain) : null,
  ]);
  return { text: PRESS_TEXTS.saved('withdrawn'), redrawn, notice };
}

/** An approved photo's message: only the button that takes it back is left. */
const approvedMessage = (press: TerminalDecision, photo: ReportPhoto, name: string, day: string | null) => ({
  text: decidedText(press.text, photo, { status: 'approved', name, day: [day] }), keyboard: cancelKeyboard(photo.id),
});

async function cancelledMessage(db: SupabaseClient, press: TerminalDecision, photo: ReportPhoto, sendAgain: string | null = null) {
  const day = await told(fetchDayTerminal(db, photo.clubId, photo.businessDate));
  return {
    text: decidedText(press.text, photo, {
      status: 'approved', name: photo.decidedByName ?? '', day: [dayAfterCancelLine(photo.businessDate, day), sendAgain], cancelledBy: photo.withdrawnByName ?? '',
    }),
    keyboard: null,
  };
}

/** What the day has of an approved photo. Without the approval's own answer, as the day is now. */
async function approvedDayLine(db: SupabaseClient, { clubId, businessDate }: ReportPhoto, result?: ApprovalResult): Promise<string | null> {
  if (result === 'approved') return null;
  if (result === 'approved_waiting') return DAY_LINES.waiting();
  if (result === 'approved_kept') return DAY_LINES.kept();
  const day = await told(fetchDayTerminal(db, clubId, businessDate));
  if (day?.terminal_kind === 'report') return DAY_LINES.filled(businessDate, day.amount);
  if (result === 'approved_filled') return DAY_LINES.filledUnread(businessDate);
  const startsOn = await told(fetchTerminalReportsFrom(db, clubId));
  if (!startsOn || businessDate < startsOn) return null;
  return day ? DAY_LINES.kept() : DAY_LINES.waiting();
}

/** The notice of what this press changed in the saved day; null when its Terminal is as it was. */
async function changeNotice(db: SupabaseClient, press: TerminalDecision, photo: ReportPhoto, moment: 'decidedAt' | 'withdrawnAt', sendAgain: string | null = null) {
  // The press's own time is only in the row now. False: there is no such change; null: it could not be read, and the notice goes without the amounts.
  const change = await told((async () => {
    const at = (await fetchReportPhoto(db, press.chatId, press.photoId))?.[moment];
    return (at && await fetchTerminalChange(db, photo.clubId, at)) || false;
  })());
  if (change === false || (change && change.before.amount === change.after.amount && change.before.terminal_kind === change.after.terminal_kind)) return null;
  return { messageId: photo.messageId, text: terminalChangedText(photo.businessDate, change, press.personName, sendAgain) };
}

async function sendAgainOf(db: SupabaseClient, photo: ReportPhoto): Promise<string | null> {
  const reports = photo.withdrawnAt && await told(fetchReportsWithdrawnAt(db, photo.clubId, photo.withdrawnAt));
  return reports && reports.length > 0 ? sendAgainLine(reports) : null;
}

/** Which report of this photo's amount another photo's approval has counted since it was read. */
async function countedMeanwhile(db: SupabaseClient, photo: ReportPhoto) {
  const own = (await fetchPhotoReports(db, photo.clubId, photo.id)).filter(({ counted }) => counted);
  const approved = await fetchApprovedReadings(db, photo.clubId, own.map(({ reportNumber }) => reportNumber));
  return approved.find((reading) => reading.counted && own.some((report) => (
    report.reportNumber === reading.reportNumber && report.terminalNumber === reading.terminalNumber
  ))) ?? null;
}
