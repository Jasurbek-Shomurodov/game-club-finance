import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import { handleLinkCommand } from '@/lib/telegram/paymentsBot/link';
import { sendToAdmin, tellAdminAboutNewServices } from '@/lib/telegram/paymentsBot/notices';
import { migrateGroup, saveBotMessage } from '@/lib/telegram/paymentsBot/save';
import { paymentsAdminUserId } from '@/lib/telegram/paymentsBot/config';
import { linkFailedText } from '@/lib/telegram/paymentsBot/texts';
import { parsePaymentsBotUpdate, type LinkCommand, type PaymentsBotUpdate } from '@/lib/telegram/paymentsBot/update';
import { webhookAuthStatus } from '@/lib/telegram/webhookSecret';

/**
 * Webhook of the payments bot (docs/plans/click-payments-bot.md,
 * docs/runbooks/payments-bot.md). The bot only reads: it saves the payments
 * that payment services' bots announce in their groups, and links a group to
 * a club on `/start <club>`. It never sends anything itself, so this route
 * does not read its token; what the admin is told goes to their private chat
 * with the owner bot, never to the group.
 *
 * Telegram resends an update until it gets a 2xx, and holds back the ones after
 * it. Only a service's message or a group's new id that the database could not
 * save is answered 500, to be sent again. Everything else is answered 200: what
 * the bot does not act on, what it cannot read, and a command that failed,
 * which the admin is asked to write again.
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const runtime = 'nodejs';
export const maxDuration = 30;

/** Time left for the private messages, kept under maxDuration. */
const SEND_DEADLINE_MS = 25_000;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

const handled = () => json({ ok: true });
const notConfigured = () => json({ ok: false, error: 'The payments bot is not configured' }, 503);

/** A database error's code only: its message and details can quote the row. */
function errorCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : null;
  if (typeof code === 'string' && code) return code;
  return error instanceof Error ? error.name : 'unknown';
}

export async function POST(request: Request) {
  const deadlineAt = Date.now() + SEND_DEADLINE_MS;
  const auth = webhookAuthStatus(request, process.env.TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET);
  if (auth === 'invalid_configuration') return notConfigured();
  if (auth === 'unauthorized') return json({ ok: false, error: 'Unauthorized' }, 401);

  let supabase: SupabaseClient;
  try {
    supabase = createServiceClient();
  } catch {
    return notConfigured();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    // Not an update Telegram can send again in a better shape: drop it.
    return handled();
  }
  let update: PaymentsBotUpdate | null;
  try {
    update = parsePaymentsBotUpdate(body);
  } catch (error) {
    console.error('[telegram/payments-bot] update not read:', errorCode(error));
    return handled();
  }
  if (!update) return handled();
  if (update.kind === 'link') {
    await answerLinkCommand(supabase, update, deadlineAt);
    return handled();
  }

  try {
    switch (update.kind) {
      case 'bot': {
        const outcome = await saveBotMessage(supabase, update);
        if (outcome !== 'saved' && outcome !== 'duplicate' && outcome !== 'ignored') {
          // The reason and the message's ids, never its text.
          console.warn('[telegram/payments-bot] message to check:', outcome, update.serviceId, update.chatId, update.messageId);
        }
        await tellAdminAboutNewServices(supabase, update, deadlineAt);
        break;
      }
      case 'migration':
        await migrateGroup(supabase, update);
        break;
    }
  } catch (error) {
    console.error('[telegram/payments-bot] update not saved:', update.kind, errorCode(error));
    return json({ ok: false, error: 'Not saved' }, 500);
  }
  return handled();
}

/** Never throws: the group can be linked by writing the command again, and a payment must not wait for it. */
async function answerLinkCommand(supabase: SupabaseClient, command: LinkCommand, deadlineAt: number): Promise<void> {
  let answer: string | null;
  try {
    answer = await handleLinkCommand(supabase, command);
  } catch (error) {
    console.error('[telegram/payments-bot] command not handled:', errorCode(error));
    answer = command.telegramUserId === paymentsAdminUserId() ? linkFailedText() : null;
  }
  if (answer) await answerInPrivate(command.telegramUserId, answer, deadlineAt);
}

/** The link is already saved, so a failed answer is only logged: Telegram must not send the command again for it. */
async function answerInPrivate(telegramUserId: number, text: string, deadlineAt: number): Promise<void> {
  try {
    await sendToAdmin(telegramUserId, text, deadlineAt);
  } catch (error) {
    // TelegramSendError messages never contain the token (boundedDescription).
    console.error('[telegram/payments-bot] answer not sent:', error instanceof Error ? error.message : 'unknown');
  }
}
