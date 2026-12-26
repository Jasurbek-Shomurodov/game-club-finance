import type { SupabaseClient } from '@supabase/supabase-js';
import { plainCommand } from '../commandWords';
import { isOwnerBotTelegramLinked, redeemOwnerBotLinkCode } from '../ownerBot/accounts';
import { parseOwnerBotCommand } from '../ownerBot/commands';
import { handleOwnerBotMessage } from '../ownerBot/handler';
import { errorText, linkResultText, linkUsageText, notLinkedText } from '../ownerBot/texts';
import { parseOwnerBotMessage, type OwnerBotMessage } from '../ownerBot/update';
import { PAYMENTS_BOT_USERNAME, paymentsAdminUserId } from './config';
import { answerInPrivate, errorCode } from './notices';
import { accountLinkedText, privateHelpText } from './texts';

/** "/payments@other_bot": Telegram shows it to this bot too, but it is not for it. */
function namesAnotherBot(text: string): boolean {
  const name = /^\/[a-z_]+@([a-z0-9_]+)(?: |$)/i.exec(plainCommand(text))?.[1];
  return name !== undefined && name.toLowerCase() !== PAYMENTS_BOT_USERNAME;
}

/** The commands of this bot; the owner money bot's others (/today, /clubs) are not among them. */
async function repliesTo(db: SupabaseClient, message: OwnerBotMessage): Promise<string[]> {
  const command = parseOwnerBotCommand(message.text);
  switch (command.kind) {
    case 'payments':
      return (await handleOwnerBotMessage(db, message)).map(({ text }) => text);
    case 'link':
    case 'start': {
      // "/start square click" belongs in a group: a code is one word, and a wrong one counts towards the limit.
      if (command.code && !(command.kind === 'start' && /\s/.test(command.code))) {
        const status = await redeemOwnerBotLinkCode(db, { code: command.code, telegramUserId: message.telegramUserId, username: message.username });
        return [status === 'linked' ? accountLinkedText() : linkResultText(status)];
      }
      if (command.kind === 'link') return [linkUsageText()];
    }
  }
  return [await isOwnerBotTelegramLinked(db, message.telegramUserId) ? privateHelpText() : notLinkedText()];
}

/** Asked before a command is carried out: a one-time code must not be spent without an answer. */
export function canAnswer(): boolean {
  if (process.env.TELEGRAM_PAYMENTS_BOT_TOKEN) return true;
  console.error('[telegram/payments-bot] private message not answered: TELEGRAM_PAYMENTS_BOT_TOKEN is not set');
  return false;
}

/** Carries the message out and sends its answers to the private chat, a short "try again" when it failed; false when one was not delivered. */
async function answerAll(db: SupabaseClient, message: OwnerBotMessage, deadlineAt: number): Promise<boolean> {
  let replies: string[];
  try {
    replies = await repliesTo(db, message);
  } catch (error) {
    console.error('[telegram/payments-bot] private message not handled:', errorCode(error));
    replies = [errorText()];
  }
  for (const reply of replies) {
    if (!await answerInPrivate(message.telegramUserId, reply, deadlineAt)) return false;
  }
  return true;
}

/**
 * Answers a text message the payments admin wrote to the bot in their private
 * chat, and nothing else: anyone else, a group, a button press or a command
 * for another bot gets silence. Which clubs they see comes from their linked
 * app account, as in the owner money bot. Never throws: Telegram would send
 * the update again and hold back the payments after it.
 */
export async function answerPrivateMessage(db: SupabaseClient, update: unknown, deadlineAt: number): Promise<void> {
  try {
    const message = parseOwnerBotMessage(update);
    if (!message || message.telegramUserId !== paymentsAdminUserId() || namesAnotherBot(message.text)) return;
    if (!canAnswer()) return;
    await answerAll(db, message, deadlineAt);
  } catch (error) {
    console.error('[telegram/payments-bot] private message not read:', errorCode(error));
  }
}

/** What the admin wrote in a group, answered in their private chat as if written there; false when a part was not delivered. Never throws. */
export function answerAsInPrivate(db: SupabaseClient, telegramUserId: number, text: string, deadlineAt: number): Promise<boolean> {
  return answerAll(db, { updateId: 0, chatId: telegramUserId, telegramUserId, username: null, text, replyToMessageId: null }, deadlineAt);
}
