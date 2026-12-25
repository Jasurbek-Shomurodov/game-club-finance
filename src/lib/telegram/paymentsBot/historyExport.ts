import { addPaymentTotals, type PaymentTotals } from '../../calculations/onlinePayments';
import type { PaymentCalendar } from '../../calculations/paymentDays';
import { readPaymentMessage } from './read';
import { messageShape } from './shape';

/**
 * Old messages of a payments group, from the JSON file Telegram Desktop writes
 * when a chat's history is exported (docs/runbooks/payments-bot.md). Pure: the
 * file's text in, payments out, by the reader the webhook uses. Nothing here
 * returns a name, a phone, a card or a message, and no error quotes the file.
 */

/** One message of the group. */
interface ExportedMessage {
  id: number;
  /** The Telegram id of the person or bot that wrote it; null for a channel. */
  senderId: number | null;
  senderName: string;
  text: string;
  /** Seconds. */
  sentAt: number | null;
}

export interface GroupExport {
  /** The group's id as bots see it (`payment_groups.telegram_chat_id`). */
  chatId: number;
  title: string;
  messages: ExportedMessage[];
}

/** A payment as `payments_bot_import` (241) takes it. */
export interface HistoryPayment {
  payment_id: string;
  amount: number;
  paid_at: string;
  service_number: number | null;
  message_id: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The file writes a group's id without what bots see before it. */
function groupChatId(type: unknown, id: unknown): number | null {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (type === 'private_supergroup' || type === 'public_supergroup') return Number(`-100${id}`);
  return type === 'private_group' ? -id : null;
}

/** A text with links or bold words in it is a list of its parts. */
function plainText(text: unknown): string {
  const parts = Array.isArray(text) ? text : [text];
  return parts.map((part) => (typeof part === 'string' ? part : isRecord(part) && typeof part.text === 'string' ? part.text : '')).join('');
}

function readMessage(message: unknown): ExportedMessage | null {
  if (!isRecord(message) || message.type !== 'message' || typeof message.id !== 'number' || !Number.isSafeInteger(message.id)) return null;
  const sender = /^user([1-9]\d{0,15})$/.exec(typeof message.from_id === 'string' ? message.from_id : '');
  const sentAt = Number(message.date_unixtime);
  return {
    id: message.id,
    senderId: sender ? Number(sender[1]) : null,
    senderName: typeof message.from === 'string' ? message.from : '',
    text: plainText(message.text),
    sentAt: sentAt > 0 ? sentAt : null,
  };
}

/** The group in an export's `result.json`. Throws, without a word of the file, when it is not one group's export. */
export function readGroupExport(content: string): GroupExport {
  let file: unknown;
  try {
    file = JSON.parse(content);
  } catch {
    throw new Error('The file is not JSON: export the chat again and choose "Machine-readable JSON".');
  }
  if (isRecord(file) && isRecord(file.chats)) throw new Error('This is an export of a whole account. Export one group: open it, then ⋮, Export chat history.');
  const chatId = isRecord(file) ? groupChatId(file.type, file.id) : null;
  if (!isRecord(file) || chatId === null || !Array.isArray(file.messages)) throw new Error('This is not the export of a group.');
  return {
    chatId,
    title: typeof file.name === 'string' ? file.name.replace(/[\p{C}\s]+/gu, ' ').trim() : '',
    messages: file.messages.map(readMessage).filter((message) => message !== null),
  };
}

/** What one sender's messages say. Whether the sender is the group's payment service only the group's link knows. */
export interface SenderPayments {
  senderId: number;
  /** The payment service its name has in it; null when there is none, as it can be a person's name. */
  service: string | null;
  payments: HistoryPayment[];
  /** Messages with a payment that an earlier one had already, with the same facts. */
  repeated: number;
  /** The same with another amount or time: the first one stays. */
  conflicting: number;
}

export interface HistoryReading {
  /** Those with at least one payment, the most payments first. */
  senders: SenderPayments[];
  /** Their other messages, and anybody's with an amount and a payment id or time, masked and counted, the most frequent first. */
  unread: Array<{ shape: string; count: number }>;
}

/** Names of payment services that may be printed. For showing only: a service is known by its id. */
const SERVICE_NAMES = ['click', 'payme', 'beepul', 'uzum', 'paynet', 'alif', 'oson'];
const serviceIn = (name: string) => SERVICE_NAMES.find((service) => name.toLowerCase().includes(service)) ?? null;

/** Every message of the export, by the webhook's reader; a payment once per sender and payment id. */
export function readHistory(messages: readonly ExportedMessage[]): HistoryReading {
  type Sender = SenderPayments & { byId: Map<string, HistoryPayment> };
  const senders = new Map<number, Sender>();
  const others: Array<{ senderId: number | null; text: string; like: boolean }> = [];
  for (const { id, senderId, senderName, text } of messages) {
    const { problem, paymentId, amount, paidAt, serviceNumber } = readPaymentMessage(text);
    if (problem !== null || senderId === null || paymentId === null || amount === null || paidAt === null) {
      others.push({ senderId, text, like: amount !== null && (paymentId !== null || paidAt !== null) });
      continue;
    }
    const sender: Sender = senders.get(senderId) ?? { senderId, service: serviceIn(senderName), payments: [], repeated: 0, conflicting: 0, byId: new Map() };
    senders.set(senderId, sender);
    const first = sender.byId.get(paymentId);
    if (first) {
      if (first.amount === amount && first.paid_at === paidAt) sender.repeated += 1;
      else sender.conflicting += 1;
      continue;
    }
    const payment = { payment_id: paymentId, amount, paid_at: paidAt, service_number: serviceNumber, message_id: id };
    sender.byId.set(paymentId, payment);
    sender.payments.push(payment);
  }

  const shapes = new Map<string, number>();
  for (const { senderId, text, like } of others) {
    if (!like && (senderId === null || !senders.has(senderId))) continue;
    // Names and numbers of any length look the same.
    const shape = messageShape(text).replace(/x+/g, 'x').replace(/#+/g, '#') || '(no text)';
    shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
  }
  return {
    senders: [...senders.values()]
      .map(({ senderId, service, payments, repeated, conflicting }) => ({ senderId, service, payments, repeated, conflicting }))
      .sort((a, b) => b.payments.length - a.payments.length),
    unread: [...shapes].map(([shape, count]) => ({ shape, count })).sort((a, b) => b.count - a.count),
  };
}

export const totalOf = (payments: readonly HistoryPayment[]): PaymentTotals => addPaymentTotals(payments.map(({ amount }) => ({ count: 1, total: amount })));

/** The payments of each day that has any, by the days /payments counts by. */
export function historyDays(payments: readonly HistoryPayment[], calendar: PaymentCalendar): Array<PaymentTotals & { date: string }> {
  const days = new Map<string, HistoryPayment[]>();
  for (const payment of payments) {
    const date = calendar.dateOf(new Date(payment.paid_at));
    days.set(date, [...(days.get(date) ?? []), payment]);
  }
  return [...days].map(([date, items]) => ({ date, ...totalOf(items) })).sort((a, b) => a.date.localeCompare(b.date));
}
