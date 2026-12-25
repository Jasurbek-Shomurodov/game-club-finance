import type { SupabaseClient } from '@supabase/supabase-js';
import { NOTHING_READ, readPaymentMessage, type PaymentReading } from './read';
import { messageShape } from './shape';
import type { BotMessage, GroupMigration } from './update';

/** What payments_bot_save (238) answers: the first two are payments, the last another bot's message, the others flags. */
const SAVE_OUTCOMES = ['saved', 'duplicate', 'payment_conflict', 'unparsed', 'not_successful', 'too_many', 'ignored'] as const;
export type SaveOutcome = (typeof SAVE_OUTCOMES)[number];

/**
 * Saves a bot's message through migration 238's function: a payment once,
 * anything else of a payment bot as a flag, with the club its group is linked to. A message
 * Telegram sends again changes nothing. Of the text only the read facts and
 * the masked shape of a flag go to the database. Throws when it cannot save,
 * so that Telegram sends the message again.
 */
export async function saveBotMessage(db: SupabaseClient, message: BotMessage): Promise<SaveOutcome> {
  const { reading, shape } = readSafely(message.text);
  const { data, error } = await db.rpc('payments_bot_save', {
    p_service_id: message.serviceId,
    p_service_name: message.serviceName,
    p_service_search: message.serviceSearch,
    p_chat_id: message.chatId,
    p_message_id: message.messageId,
    p_edit_date: message.editDate,
    p_reason: reading.problem,
    p_payment_id: reading.paymentId,
    p_amount: reading.amount,
    p_paid_at: reading.paidAt,
    p_service_number: reading.serviceNumber,
    p_shape: shape,
  });
  if (error) throw error;
  const outcome = SAVE_OUTCOMES.find((status) => status === data);
  if (!outcome) throw new Error('payments_bot_save returned an unknown status');
  return outcome;
}

/** Also for a text the reader fails on: it is kept as a message to check, never sent back to Telegram to fail again. */
function readSafely(text: string | null): { reading: PaymentReading; shape: string | null } {
  if (text === null) return { reading: NOTHING_READ, shape: null };
  try {
    return { reading: readPaymentMessage(text), shape: messageShape(text) };
  } catch (error) {
    console.error('[telegram/payments-bot] message not read:', error instanceof Error ? error.name : 'unknown');
    return { reading: NOTHING_READ, shape: null };
  }
}

/** Moves a group's link to its new Telegram id. Repeating it changes nothing. Throws when the database cannot. */
export async function migrateGroup(db: SupabaseClient, { oldChatId, newChatId }: GroupMigration): Promise<void> {
  const { error } = await db.rpc('payments_bot_migrate_group', { p_old_chat_id: oldChatId, p_new_chat_id: newChatId });
  if (error) throw error;
}
