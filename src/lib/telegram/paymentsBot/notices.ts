import type { SupabaseClient } from '@supabase/supabase-js';
import { loadNamedClubs } from '../clubWords';
import { fetchOwnerBotClubs, isOwnerBotTelegramLinked } from '../ownerBot/accounts';
import { setTelegramReaction } from '../ownerBot/telegramApi';
import { sendTelegramMessage, TelegramSendError } from '../sendDailyFinanceReport';
import { paymentsAdminUserId } from './config';
import { foundSourceText, newServiceText } from './texts';
import type { BotMessage, GroupPaymentsCommand, LinkCommand } from './update';

const describe = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

/** A database error's code only: its message and details can quote the row. */
export function errorCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : null;
  if (typeof code === 'string' && code) return code;
  return error instanceof Error ? error.name : 'unknown';
}

/** A message to the payments admin's private chat, the only place the payments bot writes to. */
async function sendToAdmin(telegramUserId: number, text: string, deadlineAt: number): Promise<void> {
  const botToken = process.env.TELEGRAM_PAYMENTS_BOT_TOKEN;
  if (!botToken) throw new Error('TELEGRAM_PAYMENTS_BOT_TOKEN is not set');
  await sendTelegramMessage({ botToken, chatId: String(telegramUserId), text, maxAttempts: 2, timeoutMs: 5_000, deadlineAt });
}

/**
 * An answer to the admin; false when it was not sent, which is only logged (a
 * chat never opened, for one): what the command did is already saved, and
 * Telegram must not send the update again for it.
 */
export async function answerInPrivate(telegramUserId: number, text: string, deadlineAt: number): Promise<boolean> {
  try {
    await sendToAdmin(telegramUserId, text, deadlineAt);
    return true;
  } catch (error) {
    // TelegramSendError messages never contain the token (boundedDescription).
    console.error('[telegram/payments-bot] answer not sent:', describe(error));
    return false;
  }
}

export const REACTION_TIMEOUT_MS = 5_000;

/**
 * 👍 or 👎 on the admin's own command, the one thing the bot ever shows in a
 * group. Never throws: a group may not allow the emoji, and what the command
 * did is already saved.
 */
export async function reactInGroup({ chatId, messageId }: LinkCommand | GroupPaymentsCommand, done: boolean, deadlineAt: number): Promise<void> {
  if (messageId === null) return;
  try {
    const botToken = process.env.TELEGRAM_PAYMENTS_BOT_TOKEN;
    if (!botToken) throw new Error('TELEGRAM_PAYMENTS_BOT_TOKEN is not set');
    const timeoutMs = Math.min(REACTION_TIMEOUT_MS, deadlineAt - Date.now());
    if (timeoutMs <= 0) throw new Error('not enough time left');
    await setTelegramReaction({ botToken, chatId, messageId, emoji: done ? '👍' : '👎', timeoutMs });
  } catch (error) {
    // The transport takes the token out of its errors.
    console.warn('[telegram/payments-bot] reaction not set:', describe(error));
  }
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
        await sendToAdmin(admin, found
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
