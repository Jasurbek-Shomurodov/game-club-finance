import { setTimeout as wait } from 'node:timers/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import { amountProblem, countedReadingOf, isClosed, isInAmount, isOfTypedDays, otherDateShifts, photoCardAmount, skippedReports, uncountedReports, type PhotoReportAmount, type ReportProblem } from '@/lib/calculations/terminalReports';
import { fetchClubBusinessDayStartHour, fetchTerminalReportsFrom } from '@/lib/repositories/clubs';
import { fetchDayTerminal } from '@/lib/repositories/dailyCash';
import {
  countReportPhotosSince, fetchApprovedReadings, fetchCountedReadingsClosedAt, fetchLastDatedReading, fetchLatestCountedNumber, fetchPhotoReports, fetchPhotosWithdrawnAt, fetchReportPhoto,
  fetchReportsWithdrawnAt, fetchTerminalChange, fetchUnfinishedPhoto,
  type ReportPhoto, type WithdrawnPhoto,
} from '@/lib/repositories/terminalReports';
import { fetchDayClosedAt } from '@/lib/supabase/dailyCashCollections';
import { fetchIsMonthClosed } from '@/lib/supabase/monthCloses';
import { businessRangeInstants, serverTodayIso } from '@/lib/utils';
import { ownGroupOf } from '../clubChat';
import type { OwnerBotKeyboard } from '../ownerBot/keyboard';
import { PAYMENTS_BOT_USERNAME } from '../paymentsBot/config';
import { answerPress, errorCode, isWrittenByGroupAdmin, paymentsBotToken, redrawInGroup, replyInGroup, showReadingInGroup } from '../paymentsBot/notices';
import { canAnswer } from '../paymentsBot/privateChat';
import type { TerminalDecision, TerminalPhoto } from '../paymentsBot/update';
import { BOT_MODEL_TIMEOUT_MS, CUT_OFF_AFTER_MS, CUT_OFF_WAIT_MS, MAX_PHOTOS_A_DAY, readsTerminalReports, REPLY_RESERVE_MS } from './config';
import { photoDate } from './photoDate';
import { createTerminalReportReader, type Look } from './read';
import { approvePhoto, claimPhoto, denyPhoto, finishPhoto, markCutOff, saveReadings, saveReplyId, withdrawPhoto, type ApprovalResult, type PhotoUnsureReason } from './save';
import { downloadTelegramPhoto, TelegramFileError } from './telegramFile';
import {
  amountText, beforeStartText, cancelKeyboard, cancelledTogetherText, dateHelpText, dayAfterCancelLine, DAY_LINES, decidedText, decisionKeyboard, failedText, limitText, nothingNewText, PRESS_TEXTS,
  sendAgainLine, shiftOpenText, soonText, terminalChangedText, uncountedLine, unsureText, type AskAgainReason,
} from './texts';

/**
 * A photo of a card terminal's report sent to a club's own group with
 * `/terminal <date>`: read, kept as figures and answered with two buttons, and
 * the press of one of them, or of the one that takes an approval back
 * (docs/plans/terminal-report-photos.md). The database puts an approved amount in
 * Daily Cash (265) from the club's start date on, and no report of the days before
 * it is counted: its money was typed by hand.
 * For a club without a start date a photo is for checking only.
 *
 * Neither function throws: Telegram would send the update again and hold back
 * the payments after it.
 */

/** Everything outside the app and its database, for the tests to replace. */
export interface TerminalTools {
  createReader: () => ReturnType<typeof createTerminalReportReader>;
  download: (fileId: string, timeoutMs: number) => Promise<Uint8Array>;
  reply: typeof replyInGroup;
  showReading: typeof showReadingInGroup;
  isGroupAdmin: typeof isWrittenByGroupAdmin;
  answerPress: typeof answerPress;
  redraw: typeof redrawInGroup;
  wait: (ms: number) => Promise<unknown>;
}

const TOOLS: TerminalTools = {
  createReader: () => createTerminalReportReader(process.env, undefined, BOT_MODEL_TIMEOUT_MS),
  download: (fileId, timeoutMs) => downloadTelegramPhoto({ botToken: paymentsBotToken(), fileId, timeoutMs }),
  reply: replyInGroup,
  showReading: showReadingInGroup,
  isGroupAdmin: isWrittenByGroupAdmin,
  answerPress,
  redraw: redrawInGroup,
  wait,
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
  const [startHour, startsOn] = await Promise.all([fetchClubBusinessDayStartHour(db, clubId), fetchTerminalReportsFrom(db, clubId)]);
  const now = new Date();
  const today = serverTodayIso(now, startHour);
  const businessDate = photoDate(photo.words, today);
  if (businessDate === null) {
    await say(dateHelpText(today));
    return;
  }
  // Approved, its reports would be counted for a typed day and never reach one of the reports.
  if (startsOn && businessDate < startsOn) {
    await say(beforeStartText(businessDate, startsOn, today));
    return;
  }
  /** The first moment of the club's first day of reports: that date at the business day's start hour, not its midnight. */
  const start = startsOn ? businessRangeInstants({ from: startsOn, to: startsOn }, startHour).start : null;
  const read = tools.createReader();
  if (!read) {
    console.error('[telegram/terminal-reports] photo not read: no model is configured');
    await say(failedText());
    return;
  }

  const photoId = await claimPhoto(db, clubId, photo, businessDate);
  if (photoId === null) {
    if (await wasCutOff(db, clubId, photo, tools)) await say(failedText());
    return;
  }
  const unsure = async (reason: PhotoUnsureReason, model: string | null, text: string) => {
    await finishPhoto(db, clubId, photoId, { unsure: reason, model });
    await say(text);
  };
  // Counted with this one in it, so that two at once cannot both be the last.
  if (await countReportPhotosSince(db, clubId, businessRangeInstants({ from: today, to: today }, startHour).start) > MAX_PHOTOS_A_DAY) {
    await unsure('too_many', null, limitText());
    return;
  }

  // Side by side: a group that does not take the reaction does not hold up the reading.
  const isRead = new AbortController();
  await Promise.all([
    tools.showReading(photo, deadlineAt, isRead.signal),
    readClaimedPhoto(db, { clubId, photo, photoId, businessDate, startHour, startsOn, start, now, read, unsure }, deadlineAt, tools, isRead),
  ]);
}

/**
 * Whether Telegram sent this message again because the run that was reading its
 * photo was cut off without an answer. True once for a photo, for the caller that
 * tells the group; never while that run can still be alive, and false when it is
 * too early to wait for that.
 */
async function wasCutOff(db: SupabaseClient, clubId: string, photo: TerminalPhoto, { wait: waitFor }: TerminalTools): Promise<boolean> {
  const unfinished = await fetchUnfinishedPhoto(db, clubId, photo);
  if (!unfinished) return false;
  const left = unfinished.createdAt.getTime() + CUT_OFF_AFTER_MS - Date.now();
  if (left > CUT_OFF_WAIT_MS) return false;
  if (left > 0) await waitFor(left);
  return markCutOff(db, clubId, unfinished.id);
}

/**
 * A report as it is kept: one that is counted already goes by the numbers it is counted
 * with. Left under a misread one, no photo would count it in the database's eyes, and its
 * photo could never be approved (`needs_reread`, 265) nor be cancelled with the other.
 */
const asCounted = ({ report, countedBefore }: PhotoReportAmount) => (
  countedBefore ? { ...report, terminalNumber: countedBefore.terminalNumber, reportNumber: countedBefore.reportNumber } : report
);

/** A photo whose row is taken and that will be read now. */
interface ClaimedPhoto {
  clubId: string;
  photo: TerminalPhoto;
  photoId: string;
  businessDate: string;
  startHour: number;
  /** The business date the club's Terminal comes from reports from, and its first moment; null while it is typed. */
  startsOn: string | null;
  start: Date | null;
  now: Date;
  read: NonNullable<ReturnType<TerminalTools['createReader']>>;
  /** Keeps why there is no amount, and says it. */
  unsure: (reason: PhotoUnsureReason, model: string | null, text: string) => Promise<void>;
}

/** Why an answer could not be used, for the log: no figure and no name of the report. */
function lookText({ model, reports, paperValues, rejected }: Look): string {
  const outcome = rejected.map(({ cause }) => cause).join('+') || (reports > 0 ? 'usable' : 'no reports');
  return `${model} ${outcome}${paperValues === null ? '' : ` (paper, ${paperValues} values)`}`;
}

/** How each answer had the closings, for a photo refused because of them. */
const logClosings = (looks: readonly Look[]) => console.warn('[telegram/terminal-reports] closing not read alike:', looks.map(({ model, closings }) => `${model} ${closings.join('+')}`).join(', '));

/** `isRead` is aborted once the reading has ended, in whatever way: what follows it is short. */
async function readClaimedPhoto(
  db: SupabaseClient, { clubId, photo, photoId, businessDate, startHour, startsOn, start, now, read, unsure }: ClaimedPhoto, deadlineAt: number, tools: TerminalTools, isRead: AbortController,
): Promise<void> {
  const askAgain = (reason: AskAgainReason, model: string | null, problems: readonly ReportProblem[] = []) => unsure(reason, model, unsureText(businessDate, reason, problems));
  const readUntil = deadlineAt - REPLY_RESERVE_MS;
  /** Null when Telegram did not give the photo. */
  const downloadAndRead = async () => {
    let image: Uint8Array;
    try {
      image = await tools.download(photo.fileId, Math.min(DOWNLOAD_TIMEOUT_MS, readUntil - Date.now()));
    } catch (error) {
      console.error('[telegram/terminal-reports] photo not downloaded:', error instanceof TelegramFileError ? error.reason : errorCode(error));
      return null;
    }
    return read(image, PHOTO_TYPE, { deadlineAt: readUntil });
  };
  const reading = await downloadAndRead().finally(() => isRead.abort());
  if (reading === null) {
    await askAgain('no_file', null);
    return;
  }
  if (reading.unsure) {
    if (reading.unsure === 'no_answer') {
      console.error('[telegram/terminal-reports] no model answered:', reading.failures.map(({ model, reason }) => `${model} ${reason}`).join(', ') || 'no time left');
    } else {
      console.warn('[telegram/terminal-reports] no usable report:', [...reading.looks.map(lookText), ...reading.failures.map(({ model, reason }) => `${model} ${reason}`)].join(', '));
    }
    if (reading.unsure === 'no_close_date') logClosings(reading.looks);
    await askAgain(reading.unsure, reading.model, reading.problems);
    return;
  }

  const numbers = reading.reports.flatMap(({ reportNumber }) => [reportNumber, reportNumber - 1]);
  const first = reading.reports.reduce((lowest, report) => (report.reportNumber < lowest.reportNumber ? report : lowest));
  const [approved, latestCounted] = await Promise.all([
    Promise.all([
      fetchApprovedReadings(db, clubId, numbers), fetchCountedReadingsClosedAt(db, clubId, reading.reports.map(({ closedAt }) => closedAt)), start ? fetchLastDatedReading(db, clubId, first) : [],
    ]),
    startsOn ? fetchLatestCountedNumber(db, clubId, first.terminalNumber, startsOn) : null,
  ]);
  const { amount, reports } = photoCardAmount(reading.reports, approved.flat(), start && { start, now });
  const hasTypedDays = reports.some(({ atStart }) => isOfTypedDays(atStart));
  const nothingNew = reports.every(({ countedBefore, atStart }) => countedBefore !== null || isOfTypedDays(atStart));
  // No X report has been seen yet. Counted once, its figures would keep the closed report of the same number out.
  const notClosed = reading.reports.filter((report) => !isClosed(report));
  // A closing that a reading saw, but not both alike, does not make a shift open: another photo is asked for, not the end of the shift.
  const unclear = notClosed.filter(({ kind, reportNumber }) => kind !== 'x' && reading.unclearClosings.includes(reportNumber));
  const open = notClosed.filter((report) => !unclear.includes(report)).map(({ reportNumber }) => reportNumber);
  const cardAmount = reading.confirmed && notClosed.length === 0 && !nothingNew ? amount : null;
  // A photo with a report that no approved photo counts cannot be approved (`needs_reread`, 265), so one that waits is kept without those of the typed days.
  await saveReadings(db, clubId, photoId, reports.filter(({ atStart }) => cardAmount === null || !isOfTypedDays(atStart)).map((item) => ({
    report: asCounted(item), amount: item.amount, counted: cardAmount !== null && isInAmount(item),
  })));
  const notes = { dropped: reading.droppedReports, besidePaper: reading.besidePaper, start };
  if (cardAmount === null) {
    if (!reading.confirmed) await askAgain('not_confirmed', reading.model);
    else if (open.length > 0) await unsure('shift_open', reading.model, shiftOpenText(businessDate, open));
    else if (unclear.length > 0) {
      logClosings(reading.looks);
      await askAgain('no_close_date', reading.model, unclear.map(({ reportNumber }) => ({ cause: 'closing_unclear', reportNumber })));
    } else if (nothingNew) await unsure(hasTypedDays ? 'before_start' : 'already_counted', reading.model, nothingNewText(reports, notes));
    else if (reports.some(({ atStart }) => atStart === 'unknown')) await askAgain('no_close_date', reading.model);
    else await askAgain('no_amount', reading.model, reports.filter((item) => item.amount === null && !item.countedBefore && !isOfTypedDays(item.atStart)).map(({ report }) => amountProblem(report)));
    return;
  }

  await finishPhoto(db, clubId, photoId, { cardAmount, model: reading.model });
  const replyId = await tools.reply(photo, amountText(businessDate, cardAmount, reports, {
    ...notes, otherDates: otherDateShifts(reports, businessDate, startHour), skipped: skippedReports(reports, reading.droppedReports, latestCounted),
  }), deadlineAt, decisionKeyboard(photoId));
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
  const { text, redrawn, notice, others = [] } = answer;
  // Side by side, and none throws.
  await Promise.all([
    // Where the message itself does not show the answer, it stays until the person closes it.
    tools.answerPress(press, text, redrawn === undefined, deadlineAt),
    redrawn && tools.redraw(press, redrawn.text, deadlineAt, redrawn.keyboard),
    ...others.map((other) => tools.redraw(other, other.text, deadlineAt, null)),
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
  /** The bot's messages under the photos that were taken back with this one. */
  others?: Array<{ chatId: number; messageId: number; text: string }>;
}

/** The refusals that leave the photo and its buttons as they are. */
const REFUSED = { unknown: PRESS_TEXTS.unknown, needs_reread: PRESS_TEXTS.needsReread, month_closed: PRESS_TEXTS.monthClosed, day_collected: PRESS_TEXTS.dayCollected, money_spent: PRESS_TEXTS.moneySpent };
/** Reopening a closed day does not help while its month is closed (278), so the month is named then. */
async function refusal(db: SupabaseClient, { clubId, businessDate }: ReportPhoto, result: string): Promise<PressAnswer | null> {
  if (!Object.hasOwn(REFUSED, result)) return null;
  const isMonthClosed = result === 'day_collected' && await told(fetchIsMonthClosed(db, clubId, [businessDate]));
  return { text: REFUSED[isMonthClosed ? 'month_closed' : result as keyof typeof REFUSED]() };
}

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
    const refused = await refusal(db, photo, result);
    if (refused) return refused;
    if (result === 'already_counted') return { text: PRESS_TEXTS.countedMeanwhile(await countedMeanwhile(db, photo)) };
    if (result !== 'already_decided') {
      const [day, notice] = await Promise.all([
        approvedDayLines(db, photo, result),
        result === 'approved_filled' ? changeNotice(db, press, photo, 'decidedAt')
          : result === 'approved_filled_closed' ? changeNotice(db, press, photo, 'decidedAt', uncollectedLines(photo)) : null,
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
  if (photo.withdrawnAt !== null) return { text: PRESS_TEXTS.decidedBefore('withdrawn', photo.withdrawnByName ?? ''), redrawn: cancelledMessage(press, photo, await aftermathOf(db, photo)) };
  const name = photo.decidedByName ?? '';
  return {
    text: PRESS_TEXTS.decidedBefore(photo.status, name),
    redrawn: photo.status === 'denied'
      ? { text: decidedText(press.text, photo, { status: 'denied', name }), keyboard: null }
      : approvedMessage(press, photo, name, await approvedDayLines(db, photo)),
  };
}

async function withdraw(db: SupabaseClient, press: TerminalDecision): Promise<PressAnswer> {
  const before = await fetchReportPhoto(db, press.chatId, press.photoId);
  if (!before) return { text: PRESS_TEXTS.unknown() };
  const result = await withdrawPhoto(db, press);
  const refused = await refusal(db, before, result);
  if (refused) return refused;
  const photo = await told(fetchReportPhoto(db, press.chatId, press.photoId)) ?? { ...before, withdrawnByName: press.personName };
  if (result === 'not_approved') return photo.withdrawnAt ? decidedBefore(db, press, photo) : { text: PRESS_TEXTS.unknown() };

  const aftermath = await aftermathOf(db, photo, result.startsWith('withdrawn_others'));
  return {
    text: PRESS_TEXTS.saved('withdrawn'),
    redrawn: cancelledMessage(press, photo, aftermath),
    notice: result.endsWith('_changed') ? await changeNotice(db, press, photo, 'withdrawnAt', aftermath.again) : null,
    others: aftermath.others.flatMap((other) => (other.replyMessageId === null ? [] : [{
      chatId: other.chatId, messageId: other.replyMessageId, text: cancelledTogetherText(other, aftermath.dayLine, press.personName),
    }])),
  };
}

/** An approved photo's message: only the button that takes it back is left. */
const approvedMessage = (press: TerminalDecision, photo: ReportPhoto, name: string, day: readonly string[]) => ({
  text: decidedText(press.text, photo, { status: 'approved', name, day }), keyboard: cancelKeyboard(photo.id),
});

const cancelledMessage = (press: TerminalDecision, photo: ReportPhoto, { dayLine, again }: Aftermath) => ({
  text: decidedText(press.text, photo, {
    status: 'approved', name: photo.decidedByName ?? '', day: [dayLine, ...again], cancelledBy: photo.withdrawnByName ?? '',
  }),
  keyboard: null,
});

/** What a cancelled photo left behind. */
interface Aftermath {
  /** What its day has now. */
  dayLine: string | null;
  /** Which reports are in no amount any more, and what to send for them. */
  again: string[];
  /** The photos that were taken back with it. */
  others: WithdrawnPhoto[];
}

/** `hasOthers`: the cancel's own answer, which stands when the photos cannot be read. */
async function aftermathOf(db: SupabaseClient, { id, clubId, businessDate, withdrawnAt }: ReportPhoto, hasOthers = false): Promise<Aftermath> {
  const [day, photos, reports] = await Promise.all([
    told(fetchDayTerminal(db, clubId, businessDate)),
    withdrawnAt === null ? null : told(fetchPhotosWithdrawnAt(db, clubId, withdrawnAt)),
    withdrawnAt === null ? null : told(fetchReportsWithdrawnAt(db, clubId, withdrawnAt)),
  ]);
  const others = (photos ?? []).filter((photo) => photo.id !== id);
  const numbers = (reports ?? []).map(({ reportNumber }) => reportNumber);
  const approved = await told(fetchApprovedReadings(db, clubId, numbers));
  return {
    dayLine: dayAfterCancelLine(businessDate, day),
    again: [
      ...((hasOthers || others.length > 0) && numbers.length > 0 ? [sendAgainLine(numbers)] : []),
      ...uncountedReports(reports ?? [], approved ?? []).map(uncountedLine),
    ],
    others,
  };
}

/** What the day has of an approved photo. Without the approval's own answer, as the day is now. */
async function approvedDayLines(db: SupabaseClient, photo: ReportPhoto, result?: ApprovalResult): Promise<string[]> {
  const { clubId, businessDate } = photo;
  if (result === 'approved') return [];
  if (result === 'approved_waiting') return [DAY_LINES.waiting()];
  if (result === 'approved_kept') return [DAY_LINES.kept()];
  const day = await told(fetchDayTerminal(db, clubId, businessDate));
  if (result || day?.terminal_kind === 'report') {
    const isLate = result ? result === 'approved_filled_closed' : await wasClosedBefore(db, photo);
    return [day?.terminal_kind === 'report' ? DAY_LINES.filled(businessDate, day.amount) : DAY_LINES.filledUnread(businessDate), ...(isLate ? uncollectedLines(photo) : [])];
  }
  const startsOn = await told(fetchTerminalReportsFrom(db, clubId));
  if (!startsOn || businessDate < startsOn) return [];
  return [day ? DAY_LINES.kept() : DAY_LINES.waiting()];
}

/** How the amount of a day that was closed without a report is collected (275); a report without card money leaves nothing to collect. */
const uncollectedLines = ({ cardAmount }: ReportPhoto) => (cardAmount ? [DAY_LINES.closed()] : []);

/** Whether a photo of a day of the reports was approved when the day was closed already, as the approval itself had answered. */
async function wasClosedBefore(db: SupabaseClient, { clubId, businessDate, decidedAt }: ReportPhoto): Promise<boolean> {
  const closedAt = await told(fetchDayClosedAt(db, clubId, businessDate));
  return closedAt !== null && decidedAt !== null && Date.parse(closedAt) < Date.parse(decidedAt);
}

/** The notice of what this press changed in the saved day; null when its Terminal is as it was. */
async function changeNotice(db: SupabaseClient, press: TerminalDecision, photo: ReportPhoto, moment: 'decidedAt' | 'withdrawnAt', again: readonly string[] = []) {
  // The press's own time is only in the row now. False: there is no such change; null: it could not be read, and the notice goes without the amounts.
  const change = await told((async () => {
    const at = (await fetchReportPhoto(db, press.chatId, press.photoId))?.[moment];
    return (at && await fetchTerminalChange(db, photo.clubId, at)) || false;
  })());
  if (change === false || (change && change.before.amount === change.after.amount && change.before.terminal_kind === change.after.terminal_kind)) return null;
  return { messageId: photo.messageId, text: terminalChangedText(photo.businessDate, change, press.personName, again) };
}

/** Which report of this photo's amount another photo's approval has counted since it was read. */
async function countedMeanwhile(db: SupabaseClient, photo: ReportPhoto) {
  const own = (await fetchPhotoReports(db, photo.clubId, photo.id)).filter(({ counted }) => counted);
  const approved = (await Promise.all([
    fetchApprovedReadings(db, photo.clubId, own.map(({ reportNumber }) => reportNumber)), fetchCountedReadingsClosedAt(db, photo.clubId, own.map(({ closedAt }) => closedAt)),
  ])).flat();
  return own.map((report) => countedReadingOf(report, approved)).find((reading) => reading !== null) ?? null;
}
