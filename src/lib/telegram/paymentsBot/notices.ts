import type { SupabaseClient } from '@supabase/supabase-js';
import { loadNamedClubs } from '../clubWords';
import { fetchOwnerBotClubs, isOwnerBotTelegramLinked } from '../ownerBot/accounts';
import { sendTelegramMessage, TelegramSendError } from '../sendDailyFinanceReport';
import { paymentsAdminUserId } from './config';
import { foundSourceText, newServiceText } from './texts';
import type { BotMessage } from './update';

const describe = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

/** A private message to the payments admin through the owner bot; the payments bot itself never sends. */
export async function sendToAdmin(telegramUserId: number, text: string, deadlineAt: number): Promise<void> {
  const botToken = process.env.TELEGRAM_OWNER_BOT_TOKEN;
  if (!botToken) throw new Error('TELEGRAM_OWNER_BOT_TOKEN is not set');
  await sendTelegramMessage({ botToken, chatId: String(telegramUserId), text, maxAttempts: 2, timeoutMs: 5_000, deadlineAt });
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
 * has to see which one it was. `notice_due` of both tables is the outbox: a row is claimed before sending and given back only when Telegram
 * certainly did not post the message; the next update from any group then
 * sends it. Runs after the message is saved and never throws.
 */
export async function tellAdminAboutNewServices(db: SupabaseClient, message: BotMessage, deadlineAt: number): Promise<void> {
  const admin = paymentsAdminUserId();
  // Nobody to tell: leave the rows for when there is.
  if (admin === null || !process.env.TELEGRAM_OWNER_BOT_TOKEN) return;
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
        if (sendError instanceof TelegramSendError && sendError.retryable && !sendError.requiresManualReview) {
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
