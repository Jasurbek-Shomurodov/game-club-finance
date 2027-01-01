import type { SupabaseClient } from '@supabase/supabase-js';
import { loadNamedClubs } from '../clubWords';
import { fetchOwnerBotClubs, isOwnerBotTelegramLinked } from '../ownerBot/accounts';
import type { OwnerBotKeyboard } from '../ownerBot/keyboard';
import { answerOwnerBotCallback, editOwnerBotMessage, isTelegramChatAdmin, sendTelegramTyping, setTelegramReaction } from '../ownerBot/telegramApi';
import { sendTelegramMessage, TelegramSendError } from '../sendDailyFinanceReport';
import { paymentsAdminUserId } from './config';
import { foundSourceText, newServiceText } from './texts';
import type { BotMessage, GroupPaymentsCommand, LinkCommand, TerminalDecision, TerminalPhoto } from './update';

const describe = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

/** A database error's code only: its message and details can quote the row. */
export function errorCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : null;
  if (typeof code === 'string' && code) return code;
  return error instanceof Error ? error.name : 'unknown';
}

export function paymentsBotToken(): string {
  const botToken = process.env.TELEGRAM_PAYMENTS_BOT_TOKEN;
  if (!botToken) throw new Error('TELEGRAM_PAYMENTS_BOT_TOKEN is not set');
  return botToken;
}

/** A message to the payments admin's private chat, or an answer in a group (`replyInGroup`). Beside them the bot writes only to owners, about failed pages (`pageFailures.ts`). */
async function send(chatId: number, text: string, deadlineAt: number, replyToMessageId: number | null = null, replyMarkup?: Record<string, unknown>) {
  return sendTelegramMessage({
    botToken: paymentsBotToken(), chatId: String(chatId), text, maxAttempts: 2, timeoutMs: 5_000, deadlineAt,
    ...(replyToMessageId === null ? {} : { replyToMessageId }), ...(replyMarkup ? { replyMarkup } : {}),
  });
}

/**
 * An answer to the admin; false when it was not sent, which is only logged (a
 * chat never opened, for one): what the command did is already saved, and
 * Telegram must not send the update again for it.
 */
export async function answerInPrivate(telegramUserId: number, text: string, deadlineAt: number): Promise<boolean> {
  try {
    await send(telegramUserId, text, deadlineAt);
    return true;
  } catch (error) {
    // TelegramSendError messages never contain the token (boundedDescription).
    console.error('[telegram/payments-bot] answer not sent:', describe(error));
    return false;
  }
}

/**
 * The answer to a `/payments` or to a terminal report's photo in a group, below the message, or the notice below that
 * photo that its press changed a saved day: the only texts the bot ever writes in one. The id of the bot's message, null when it was not sent. Never throws.
 */
export async function replyInGroup(
  { chatId, messageId }: Pick<GroupPaymentsCommand, 'chatId' | 'messageId'>, text: string, deadlineAt: number, keyboard?: OwnerBotKeyboard,
): Promise<number | null> {
  try {
    return (await send(chatId, text, deadlineAt, messageId, keyboard && { ...keyboard })).result.message_id;
  } catch (error) {
    console.error('[telegram/payments-bot] group not answered:', describe(error));
    return null;
  }
}

const CALL_TIMEOUT_MS = 5_000;
/** What is left of a call's five seconds before the deadline. */
function callTimeoutMs(deadlineAt: number): number {
  const timeoutMs = Math.min(CALL_TIMEOUT_MS, deadlineAt - Date.now());
  if (timeoutMs <= 0) throw new Error('not enough time left');
  return timeoutMs;
}

/** Whether an administrator of the group wrote the command or pressed the button, asked of Telegram each time; false when it cannot tell. Never throws. */
export async function isWrittenByGroupAdmin({ chatId, telegramUserId }: Pick<GroupPaymentsCommand, 'chatId' | 'telegramUserId'>, deadlineAt: number): Promise<boolean> {
  // Only an administrator can write in the group's name.
  if (telegramUserId === null) return true;
  try {
    return await isTelegramChatAdmin({ botToken: paymentsBotToken(), chatId, userId: telegramUserId, timeoutMs: callTimeoutMs(deadlineAt) });
  } catch (error) {
    console.warn('[telegram/payments-bot] administrator not checked:', describe(error));
    return false;
  }
}

/** What the person who pressed a button is told: a passing line, or an alert they close. Never throws. */
export async function answerPress({ callbackId }: Pick<TerminalDecision, 'callbackId'>, text: string, showAlert: boolean, deadlineAt: number): Promise<void> {
  try {
    await answerOwnerBotCallback({ botToken: paymentsBotToken(), callbackQueryId: callbackId, text, showAlert, timeoutMs: callTimeoutMs(deadlineAt) });
  } catch (error) {
    console.warn('[telegram/payments-bot] press not answered:', describe(error));
  }
}

/** The bot's own message in a group with this text and these buttons, or none. Never throws: what was decided is already saved. */
export async function redrawInGroup({ chatId, messageId }: Pick<TerminalDecision, 'chatId' | 'messageId'>, text: string, deadlineAt: number, keyboard: OwnerBotKeyboard | null = null): Promise<void> {
  try {
    await editOwnerBotMessage({ botToken: paymentsBotToken(), chatId, messageId, text, keyboard, timeoutMs: callTimeoutMs(deadlineAt) });
  } catch (error) {
    console.warn('[telegram/payments-bot] message not redrawn:', describe(error));
  }
}

export const REACTION_TIMEOUT_MS = CALL_TIMEOUT_MS;

/**
 * 👍 or 👎 on the admin's own command. Never throws: a group may not allow the emoji, and what the command
 * did is already saved.
 */
export async function reactInGroup({ chatId, messageId }: LinkCommand | GroupPaymentsCommand, done: boolean, deadlineAt: number): Promise<void> {
  if (messageId === null) return;
  try {
    await setTelegramReaction({ botToken: paymentsBotToken(), chatId, messageId, emoji: done ? '👍' : '👎', timeoutMs: callTimeoutMs(deadlineAt) });
  } catch (error) {
    // The transport takes the token out of its errors.
    console.warn('[telegram/payments-bot] reaction not set:', describe(error));
  }
}

/** Telegram shows "typing" for about five seconds. */
const TYPING_EVERY_MS = 4_000;

/** Waits this long, or until the signal is aborted. */
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) { resolve(); return; }
  const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
  const timer = setTimeout(finish, ms);
  signal.addEventListener('abort', finish);
});

/**
 * 👀 on a photo, once, and "typing" in its group until `read` is aborted or the deadline, so that nobody thinks the bot
 * is stuck. The reaction stays, as "seen". Side by side, and never throws: a group may not allow the emoji, and the
 * answer comes anyway. The first "typing" that fails is the last one.
 */
export async function showReadingInGroup({ chatId, messageId }: Pick<TerminalPhoto, 'chatId' | 'messageId'>, deadlineAt: number, read: AbortSignal): Promise<void> {
  const attempt = async (name: string, call: (options: { botToken: string; timeoutMs: number }) => Promise<void>) => {
    try {
      await call({ botToken: paymentsBotToken(), timeoutMs: callTimeoutMs(deadlineAt) });
      return true;
    } catch (error) {
      console.warn(`[telegram/payments-bot] ${name} not set:`, describe(error));
      return false;
    }
  };
  const keepTyping = async () => {
    while (!read.aborted && await attempt('typing', (options) => sendTelegramTyping({ ...options, chatId })) && Date.now() + TYPING_EVERY_MS < deadlineAt) {
      await pause(TYPING_EVERY_MS, read);
    }
  };
  await Promise.all([attempt('reaction', (options) => setTelegramReaction({ ...options, chatId, messageId, emoji: '👀' })), keepTyping()]);
}

/** A row of `payments_bot_claim_service_notices` (238): with a chat id, the bot that became that group's awaited source. */
interface ServiceNotice {
  service_id: number;
  name: string;
  username: string | null;
  telegram_chat_id: number | null;
  club_id: string | null;
  source: string | null;
}

/**
 * Tells the admin once about each payment service seen for the first time,
 * with the command that makes it count, and once which bot became the source
 * a group was waiting for: a bot is chosen by a word in its name, so a person
 * has to see which one it was. `notice_due` of both tables is the outbox: a
 * row is claimed before sending and given back only when Telegram certainly
 * did not post the message, also because the admin has not opened the chat
 * yet; the next update from any group then sends it. Runs after the message is
 * saved and never throws.
 */
export async function tellAdminAboutNewServices(db: SupabaseClient, message: BotMessage, deadlineAt: number): Promise<void> {
  const admin = paymentsAdminUserId();
  // Nobody to tell: leave the rows for when there is.
  if (admin === null || !process.env.TELEGRAM_PAYMENTS_BOT_TOKEN) return;
  try {
    const { data, error } = await db.rpc('payments_bot_claim_service_notices');
    if (error) throw new Error(`claim failed ${error.code ?? ''}`.trim());
    const services = (data ?? []) as ServiceNotice[];
    if (services.length === 0) return;
    const clubs = await adminClubs(db, admin);
    for (const service of services) {
      const found = service.telegram_chat_id !== null;
      const here = found ? Number(service.telegram_chat_id) === message.chatId : Number(service.service_id) === message.serviceId;
      const title = here ? message.chatTitle : null;
      try {
        await send(admin, found
          ? foundSourceText(service, { title, source: service.source ?? '', club: clubs.find(({ id }) => id === service.club_id) ?? null })
          : newServiceText(service.name, title, clubs), deadlineAt);
      } catch (sendError) {
        console.error('[telegram/payments-bot] service notice not sent:', service.service_id, describe(sendError));
        if (sendError instanceof TelegramSendError && !sendError.requiresManualReview) {
          await db.rpc('payments_bot_release_service_notice', { p_service_id: service.service_id, p_chat_id: service.telegram_chat_id });
        }
      }
    }
  } catch (error) {
    console.error('[telegram/payments-bot] services not announced:', describe(error));
  }
}

/** The clubs the command can name; none when they cannot be read, and the notice then says it in words. */
async function adminClubs(db: SupabaseClient, admin: number) {
  try {
    return await isOwnerBotTelegramLinked(db, admin) ? await loadNamedClubs(db, await fetchOwnerBotClubs(db, admin)) : [];
  } catch {
    return [];
  }
}
