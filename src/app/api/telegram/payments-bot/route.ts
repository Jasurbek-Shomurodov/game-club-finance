import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import { ownGroupOf } from '@/lib/telegram/clubChat';
import { handleLinkCommand, type LinkAnswer } from '@/lib/telegram/paymentsBot/link';
import { answerInPrivate, errorCode, reactInGroup, tellAdminAboutNewServices } from '@/lib/telegram/paymentsBot/notices';
import { answerGroupPayments } from '@/lib/telegram/paymentsBot/groupPayments';
import { answerPrivateMessage } from '@/lib/telegram/paymentsBot/privateChat';
import { migrateGroup, saveBotMessage } from '@/lib/telegram/paymentsBot/save';
import { paymentsAdminUserId } from '@/lib/telegram/paymentsBot/config';
import { linkFailedText } from '@/lib/telegram/paymentsBot/texts';
import { parsePaymentsBotUpdate, type LinkCommand, type PaymentsBotUpdate } from '@/lib/telegram/paymentsBot/update';
import { answerTerminalDecision, answerTerminalPhoto } from '@/lib/telegram/terminalReports/intake';
import { webhookAuthStatus } from '@/lib/telegram/webhookSecret';

/**
 * Webhook of the payments bot (docs/plans/click-payments-bot.md,
 * docs/runbooks/payments-bot.md). In the payment groups it saves the payments
 * that payment services' bots announce there, and links a group to a club on
 * `/start <club>`. It writes to its admin's private chat
 * (`paymentsBot/privateChat.ts`), and in a group only its answer to an
 * administrator's `/payments` there (`paymentsBot/groupPayments.ts`) and to a
 * terminal report's photo sent with `/terminal` (`terminalReports/intake.ts`),
 * beside 👍 or 👎 on its admin's own commands and 👀 on a photo it is reading. In the clubs' own groups it knows
 * nothing but these three commands and the photo's three buttons (approve, deny, cancel): whatever else
 * is written there is dropped.
 *
 * Telegram resends an update until it gets a 2xx, and holds back the ones after
 * it. Only a service's message or a group's new id that the database could not
 * save is answered 500, to be sent again. Everything else is answered 200: what
 * the bot does not act on, what it cannot read, and a command that failed,
 * in a group or in private, which the admin is asked to write again.
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const runtime = 'nodejs';
export const maxDuration = 30;

/** Time left for the answers, kept under maxDuration. A photo is read until 5 seconds before it (`REPLY_RESERVE_MS`). */
const SEND_DEADLINE_MS = 25_000;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

const handled = () => json({ ok: true });
const notConfigured = () => json({ ok: false, error: 'The payments bot is not configured' }, 503);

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
  if (!update) {
    await answerPrivateMessage(supabase, body, deadlineAt);
    return handled();
  }
  if (update.kind === 'link') {
    await answerLinkCommand(supabase, update, deadlineAt);
    return handled();
  }

  if (update.kind === 'payments') {
    await answerGroupPayments(supabase, update, deadlineAt);
    return handled();
  }

  if (update.kind === 'terminalPhoto') {
    await answerTerminalPhoto(supabase, update, deadlineAt);
    return handled();
  }

  if (update.kind === 'terminalDecision') {
    await answerTerminalDecision(supabase, update, deadlineAt);
    return handled();
  }

  // Nothing of the clubs' own groups is ever a payment, or moves a payment group's link.
  const chats = update.kind === 'bot' ? [update.chatId] : [update.oldChatId, update.newChatId];
  if (chats.some((chatId) => ownGroupOf(chatId) !== null)) return handled();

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
  let answer: LinkAnswer | null;
  try {
    answer = await handleLinkCommand(supabase, command);
  } catch (error) {
    console.error('[telegram/payments-bot] command not handled:', errorCode(error));
    answer = command.telegramUserId === paymentsAdminUserId() ? { linked: false, text: linkFailedText() } : null;
  }
  if (!answer) return;
  // Side by side, and neither throws: one that hangs or fails does not touch the other.
  await Promise.all([
    reactInGroup(command, answer.linked, deadlineAt),
    answerInPrivate(command.telegramUserId, answer.text, deadlineAt),
  ]);
}
