import type { SupabaseClient } from '@supabase/supabase-js';
import { isClosed, photoCardAmount } from '@/lib/calculations/terminalReports';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { countReportPhotosSince, fetchApprovedReadings, fetchPhotoReports, fetchReportPhoto, type ReportPhoto } from '@/lib/repositories/terminalReports';
import { businessRangeInstants, serverTodayIso } from '@/lib/utils';
import { ownGroupOf } from '../clubChat';
import { PAYMENTS_BOT_USERNAME } from '../paymentsBot/config';
import { answerPress, errorCode, isWrittenByGroupAdmin, paymentsBotToken, redrawInGroup, replyInGroup } from '../paymentsBot/notices';
import { canAnswer } from '../paymentsBot/privateChat';
import type { TerminalDecision, TerminalPhoto } from '../paymentsBot/update';
import { BOT_MODEL_TIMEOUT_MS, MAX_PHOTOS_A_DAY, readsTerminalReports, REPLY_RESERVE_MS } from './config';
import { photoDate } from './photoDate';
import { createTerminalReportReader } from './read';
import { approvePhoto, claimPhoto, denyPhoto, finishPhoto, saveReadings, saveReplyId, type PhotoUnsureReason } from './save';
import { downloadTelegramPhoto, TelegramFileError } from './telegramFile';
import { amountText, dateHelpText, decidedText, decisionKeyboard, failedText, limitText, nothingNewText, PRESS_TEXTS, shiftOpenText, soonText, unsureText } from './texts';

/**
 * A photo of a card terminal's report sent to a club's own group with
 * `/terminal <date>`: read, kept as figures and answered with two buttons, and
 * the press of one of them (docs/plans/terminal-report-photos.md, slice 2).
 * For checking only: Daily Cash knows nothing of it.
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
  const unsure = async (reason: PhotoUnsureReason, model: string | null, text = unsureText(businessDate)) => {
    await finishPhoto(db, clubId, photoId, { unsure: reason, model });
    await say(text);
  };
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
    await unsure('no_file', null);
    return;
  }
  const reading = await read(image, PHOTO_TYPE, { deadlineAt: readUntil });
  if (reading.unsure) {
    if (reading.unsure === 'no_answer') {
      console.error('[telegram/terminal-reports] no model answered:', reading.failures.map(({ model, reason }) => `${model} ${reason}`).join(', ') || 'no time left');
    }
    await unsure(reading.unsure, reading.model);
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
    if (!reading.confirmed) await unsure('not_confirmed', reading.model);
    else if (open.length > 0) await unsure('shift_open', reading.model, shiftOpenText(businessDate, open));
    else if (nothingNew) await unsure('already_counted', reading.model, nothingNewText(reports, reading.droppedReports));
    else await unsure('no_amount', reading.model);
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
 * group's administrators. The first press decides; a later one is told what
 * was decided.
 */
export async function answerTerminalDecision(db: SupabaseClient, press: TerminalDecision, deadlineAt: number, tools: TerminalTools = TOOLS): Promise<void> {
  if (!canAnswer()) return;
  let answer: PressAnswer;
  try {
    answer = await decide(db, press, deadlineAt, tools);
  } catch (error) {
    console.error('[telegram/terminal-reports] press not handled:', errorCode(error));
    answer = { text: PRESS_TEXTS.failed() };
  }
  // Side by side, and neither throws.
  await Promise.all([
    // Where the message itself does not show the answer, it stays until the person closes it.
    tools.answerPress(press, answer.text, answer.redrawn === undefined, deadlineAt),
    answer.redrawn !== undefined && tools.redraw(press, answer.redrawn, deadlineAt),
  ]);
}

interface PressAnswer {
  /** For the person who pressed. */
  text: string;
  /** The bot's message with what was decided and no buttons; not set while it stays as it is. */
  redrawn?: string;
}

async function decide(db: SupabaseClient, press: TerminalDecision, deadlineAt: number, tools: TerminalTools): Promise<PressAnswer> {
  const photo = await fetchReportPhoto(db, press.chatId, press.photoId);
  if (!photo || photo.status === 'unsure') return { text: PRESS_TEXTS.unknown() };
  if (press.telegramUserId !== photo.senderTelegramUserId && !await tools.isGroupAdmin(press, deadlineAt)) return { text: PRESS_TEXTS.notAllowed() };

  if (photo.status === 'read') {
    const result = press.decision === 'approved' ? await approvePhoto(db, press) : await denyPhoto(db, photo.clubId, press, new Date());
    if (result === 'unknown') return { text: PRESS_TEXTS.unknown() };
    if (result === 'already_counted') return { text: PRESS_TEXTS.countedMeanwhile(await countedMeanwhile(db, photo)) };
    if (result === 'approved' || result === true) {
      return { text: PRESS_TEXTS.saved(press.decision), redrawn: decidedText(press.text, photo, press.decision, press.personName) };
    }
  }
  // Decided before. The buttons are still there when the message could not be redrawn then.
  const decided = photo.status === 'read' ? await fetchReportPhoto(db, press.chatId, press.photoId) : photo;
  if (decided?.status !== 'approved' && decided?.status !== 'denied') return { text: PRESS_TEXTS.failed() };
  const name = decided.decidedByName ?? '';
  return { text: PRESS_TEXTS.decidedBefore(decided.status, name), redrawn: decidedText(press.text, decided, decided.status, name) };
}

/** Which report of this photo's amount another photo's approval has counted since it was read. */
async function countedMeanwhile(db: SupabaseClient, photo: ReportPhoto) {
  const own = (await fetchPhotoReports(db, photo.clubId, photo.id)).filter(({ counted }) => counted);
  const approved = await fetchApprovedReadings(db, photo.clubId, own.map(({ reportNumber }) => reportNumber));
  return approved.find((reading) => reading.counted && own.some((report) => (
    report.reportNumber === reading.reportNumber && report.terminalNumber === reading.terminalNumber
  ))) ?? null;
}
