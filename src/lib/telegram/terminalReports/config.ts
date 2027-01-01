import { TELEGRAM_REPORT_TARGET_ENV, type TelegramReportTargetKey } from '../clubChat';

/** The clubs whose terminal reports are read in their own group. From which day they are a club's Terminal is `clubs.terminal_reports_from` (265). */
const TERMINAL_REPORT_TARGETS: readonly TelegramReportTargetKey[] = ['pixel', 'main'];

/** Photos a club may send in one business day, for any dates: the free models answer only so many requests a day. */
export const MAX_PHOTOS_A_DAY = 40;
/** How old a business date in the caption may be. */
export const MAX_DAYS_BACK = 35;
/**
 * Longest one model may take in the bot, so that the next one still has time before the whole reading's deadline: 20
 * seconds after the webhook's call, less the download. A lite model, which is asked first, needs 2 to 6 for both readings.
 */
export const BOT_MODEL_TIMEOUT_MS = 12_000;
/** Of the webhook's time, what is kept after the reading for saving it and replying. */
export const REPLY_RESERVE_MS = 5_000;
/** The webhook's `maxDuration`: no run that reads a photo lives longer. */
export const WEBHOOK_MAX_MS = 30_000;
/** A reading that has not ended this long after its photo was taken was cut off with its run; 2 seconds for the difference between the database's clock and ours. */
export const CUT_OFF_AFTER_MS = WEBHOOK_MAX_MS + 2_000;
/** Telegram sends the message again as soon as the run was cut off, which can be a moment too early to be sure: it is waited for at most this long. */
export const CUT_OFF_WAIT_MS = 5_000;

export function readsTerminalReports(clubId: string): boolean {
  return TELEGRAM_REPORT_TARGET_ENV.some(({ key, clubEnvName }) => TERMINAL_REPORT_TARGETS.includes(key) && process.env[clubEnvName]?.trim() === clubId);
}
