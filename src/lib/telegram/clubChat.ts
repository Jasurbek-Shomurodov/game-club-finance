export type TelegramReportTargetKey = 'pixel' | 'main';

/** The single list of Telegram targets and the env vars that configure them. */
export const TELEGRAM_REPORT_TARGET_ENV: ReadonlyArray<{
  key: TelegramReportTargetKey;
  chatEnvName: string;
  clubEnvName: string;
}> = [
  { key: 'pixel', chatEnvName: 'TELEGRAM_PIXEL_CHAT_ID', clubEnvName: 'TELEGRAM_PIXEL_CLUB_ID' },
  { key: 'main', chatEnvName: 'TELEGRAM_MAIN_CHAT_ID', clubEnvName: 'TELEGRAM_MAIN_CLUB_ID' },
];

export function isTelegramReportTargetKey(value: string): value is TelegramReportTargetKey {
  return TELEGRAM_REPORT_TARGET_ENV.some((target) => target.key === value);
}

/** Whether the club is one of the configured report targets. */
export function isTelegramReportClub(clubId: string): boolean {
  return TELEGRAM_REPORT_TARGET_ENV.some(({ clubEnvName }) => process.env[clubEnvName] === clubId);
}

/**
 * Owners-only Telegram group per target, for messages admins must not see
 * (cash shortages). Optional: without one, such messages are not sent at all.
 */
const OWNER_CHAT_ENV: Readonly<Record<TelegramReportTargetKey, string>> = {
  pixel: 'TELEGRAM_PIXEL_OWNER_CHAT_ID',
  main: 'TELEGRAM_MAIN_OWNER_CHAT_ID',
};

/** The club's owners-only group, or null. Never falls back to the club group, which admins read. */
export function ownerChatId(clubId: string): string | null {
  for (const { key, clubEnvName } of TELEGRAM_REPORT_TARGET_ENV) {
    if (process.env[clubEnvName] === clubId) return process.env[OWNER_CHAT_ENV[key]]?.trim() || null;
  }
  return null;
}

/**
 * Staff group per target, shared by several branches, for the bonuses and
 * fines staff should see (and their deletions). Optional: without one those
 * notices stay in the club group.
 */
const STAFF_CHAT_ENV: Readonly<Record<TelegramReportTargetKey, string>> = {
  pixel: 'TELEGRAM_PIXEL_STAFF_CHAT_ID',
  main: 'TELEGRAM_MAIN_STAFF_CHAT_ID',
};

/** The club's staff group, or null when none is configured (callers then use the club group). */
export function staffChatId(clubId: string): string | null {
  for (const { key, clubEnvName } of TELEGRAM_REPORT_TARGET_ENV) {
    if (process.env[clubEnvName] === clubId) return process.env[STAFF_CHAT_ENV[key]]?.trim() || null;
  }
  return null;
}

/** Telegram group configured for a club, or null when the club has none. */
export function targetChatId(clubId: string): string | null {
  for (const { clubEnvName, chatEnvName } of TELEGRAM_REPORT_TARGET_ENV) {
    if (process.env[clubEnvName] === clubId) return process.env[chatEnvName] ?? null;
  }
  return null;
}

/** One of the clubs' own Telegram groups: `clubId` when it is the report group of exactly one club, else null with what it is. */
export type OwnGroup = { clubId: string } | { clubId: null; reason: 'not_a_report_group' | 'several_clubs' };

/**
 * What a chat is among the groups configured for the clubs, or null for any
 * other chat. A report group that another club uses too, or whose club is not
 * set, belongs to no single club: nobody can say whose figures it may see.
 */
export function ownGroupOf(chatId: number): OwnGroup | null {
  const isChat = (envName: string) => process.env[envName]?.trim() === String(chatId);
  const reports = TELEGRAM_REPORT_TARGET_ENV.filter(({ chatEnvName }) => isChat(chatEnvName));
  const others = TELEGRAM_REPORT_TARGET_ENV.filter(({ key }) => isChat(STAFF_CHAT_ENV[key]) || isChat(OWNER_CHAT_ENV[key]));
  if (reports.length === 0) return others.length === 0 ? null : { clubId: null, reason: 'not_a_report_group' };
  const [clubId, ...more] = new Set([...reports, ...others].map(({ clubEnvName }) => process.env[clubEnvName]?.trim()));
  return clubId && more.length === 0 ? { clubId } : { clubId: null, reason: 'several_clubs' };
}

/** Where a record's own announcement was posted (stored beside the record, user-writable under RLS). */
export interface TelegramMessageCoordinates {
  telegram_chat_id: string | number | null;
  telegram_message_id: string | number | null;
}

/**
 * The announcement a follow-up notice may reply to, or null. Only a message
 * in the club's own configured group qualifies: the stored chat id is not
 * trusted, so a forged one never makes the bot point at another chat.
 */
export function clubMessageToReplyTo(clubId: string, coordinates: TelegramMessageCoordinates | null | undefined): number | null {
  return messageToReplyToIn(targetChatId(clubId), coordinates);
}

/**
 * The announcement a follow-up notice going to `chatId` may reply to, or null.
 * `chatId` is the configured chat the notice is sent to; a stored chat id
 * that differs (another chat, or a forged one) never qualifies.
 */
export function messageToReplyToIn(chatId: string | null, coordinates: TelegramMessageCoordinates | null | undefined): number | null {
  if (!chatId || !coordinates || coordinates.telegram_chat_id === null || String(coordinates.telegram_chat_id) !== chatId) return null;
  const messageId = Number(coordinates.telegram_message_id);
  return Number.isSafeInteger(messageId) && messageId > 0 ? messageId : null;
}
