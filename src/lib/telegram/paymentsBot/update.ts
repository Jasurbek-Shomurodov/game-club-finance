import { commandWords, plainCommand } from '../commandWords';

/** A message, or an edit of one, that a bot posted in a group. */
export interface BotMessage {
  kind: 'bot';
  /** The bot's Telegram id: this is what a payment service is, never its name. */
  serviceId: number;
  /** The bot's own display name, for showing only. */
  serviceName: string;
  /** Its display name and username in lower case, where the admin's word for it is looked for. */
  serviceSearch: string;
  chatId: number;
  chatTitle: string | null;
  messageId: number;
  /** When it was edited (Telegram's seconds); 0 for a new message. */
  editDate: number;
  /** Its text or caption; null for a message that has neither (a photo, a file). */
  text: string | null;
}

/** A command of this bot's written in a group by a person. */
interface GroupCommand {
  chatId: number;
  /** The command's own message, for the reaction; null when Telegram gave none. */
  messageId: number | null;
  /** The bot the command names ("/start@name"), in lower case; null when it names none. */
  botName: string | null;
}

/** `/start square`. */
export interface LinkCommand extends GroupCommand {
  kind: 'link';
  telegramUserId: number;
  chatTitle: string | null;
  /** What follows the command; empty when nothing does. */
  words: string;
}

/** `/payments`, in any form. */
export interface GroupPaymentsCommand extends GroupCommand {
  kind: 'payments';
  /** Null for an administrator who writes anonymously, in the group's own name. */
  telegramUserId: number | null;
  /** The whole message, for the reader of the private chat's commands. */
  text: string;
}

/** A person's own photo with a caption that calls this bot with `terminal` (docs/plans/terminal-report-photos.md). */
export interface TerminalPhoto {
  kind: 'terminalPhoto';
  chatId: number;
  messageId: number;
  telegramUserId: number;
  /** The bot the caption names, in lower case; null when it names none. */
  botName: string | null;
  /** The largest size Telegram keeps of it. */
  fileId: string;
  /** What follows the command: the business date, or nothing. */
  words: string;
}

/** A press of ✅ or ❌ under what the bot read from such a photo, or of ↩️ under one that was approved. */
export interface TerminalDecision {
  kind: 'terminalDecision';
  callbackId: string;
  chatId: number;
  /** The bot's own message, with the buttons. */
  messageId: number;
  telegramUserId: number;
  personName: string;
  decision: 'approved' | 'denied' | 'withdrawn';
  photoId: string;
  /** The bot's message as it is shown; null when Telegram did not send it along. */
  text: string | null;
}

/** Telegram gave the group a new id. */
export interface GroupMigration {
  kind: 'migration';
  oldChatId: number;
  newChatId: number;
}

export type PaymentsBotUpdate = BotMessage | LinkCommand | GroupPaymentsCommand | TerminalPhoto | TerminalDecision | GroupMigration;

const MAX_TITLE_LENGTH = 128;
/** `payment_services.name` (migration 238). */
const MAX_NAME_LENGTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const safeId = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value !== 0 ? value : null);
const groupId = (value: unknown): number | null => {
  const id = safeId(value);
  return id !== null && id < 0 ? id : null;
};
const positiveId = (value: unknown): number | null => {
  const id = safeId(value);
  return id !== null && id > 0 ? id : null;
};

/** One plain line of a name or title, or null when nothing is left of it. */
function plainName(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const plain = value.replace(/[\p{C}\s]+/gu, ' ').trim();
  return Array.from(plain).slice(0, maxLength).join('').trim() || null;
}

/**
 * Telegram's own notices about the group, which carry nothing of the
 * bot's. A kind that is not here is not ignored but flagged, so a new
 * kind of message is seen by a person.
 */
const SERVICE_FIELDS = [
  'new_chat_members', 'left_chat_member', 'new_chat_title', 'new_chat_photo', 'delete_chat_photo',
  'group_chat_created', 'supergroup_chat_created', 'channel_chat_created', 'message_auto_delete_timer_changed',
  'pinned_message', 'chat_background_set', 'boost_added',
  'forum_topic_created', 'forum_topic_edited', 'forum_topic_closed', 'forum_topic_reopened',
  'general_forum_topic_hidden', 'general_forum_topic_unhidden',
  'video_chat_scheduled', 'video_chat_started', 'video_chat_ended', 'video_chat_participants_invited',
] as const;

/** Marks of a message its sender did not write here themselves: forwarded, or posted through an inline bot. */
const NOT_OWN_WORDS = ['forward_origin', 'forward_from', 'forward_from_chat', 'forward_sender_name', 'forward_date', 'is_automatic_forward', 'via_bot'] as const;

const TERMINAL_CAPTION = /^(?:\/terminal(?:@([A-Za-z0-9_]+))?|@([A-Za-z0-9_]+) terminal)(?: (.*))?$/i;

/** The id of the photo's largest size, or null when there is none. */
function largestPhoto(sizes: readonly unknown[]): string | null {
  let largest: { fileId: string; pixels: number } | null = null;
  for (const size of sizes) {
    if (!isRecord(size) || typeof size.file_id !== 'string' || size.file_id === '') continue;
    const pixels = Number(size.width) * Number(size.height) || 0;
    if (!largest || pixels > largest.pixels) largest = { fileId: size.file_id, pixels };
  }
  return largest?.fileId ?? null;
}

/** Callback data of the three buttons (`terminalReports/texts.ts` writes it). */
const TERMINAL_PRESS = /^tr:([adw]):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

const DECISIONS = { a: 'approved', d: 'denied', w: 'withdrawn' } as const;

/** A person's press of one of the terminal buttons in a group, or null for any other button. */
function terminalDecision(query: Record<string, unknown>): TerminalDecision | null {
  const press = typeof query.data === 'string' ? TERMINAL_PRESS.exec(query.data) : null;
  const { from, message } = query;
  if (!press || typeof query.id !== 'string' || !isRecord(from) || from.is_bot !== false || !isRecord(message) || !isRecord(message.chat)) return null;
  const [chatId, messageId, telegramUserId] = [groupId(message.chat.id), positiveId(message.message_id), positiveId(from.id)];
  if (chatId === null || messageId === null || telegramUserId === null) return null;
  const fullName = [from.first_name, from.last_name].filter((name) => typeof name === 'string').join(' ');
  return {
    kind: 'terminalDecision',
    callbackId: query.id,
    chatId,
    messageId,
    telegramUserId,
    personName: plainName(fullName, MAX_NAME_LENGTH) ?? plainName(from.username, MAX_NAME_LENGTH) ?? 'без имени',
    decision: DECISIONS[press[1] as keyof typeof DECISIONS],
    photoId: press[2],
    text: typeof message.text === 'string' ? message.text : null,
  };
}

/**
 * What an update means to the payments bot, or null for everything it
 * ignores: private messages, people's own messages (an anonymous admin's, but
 * for `/payments` and a `terminal` photo, and a channel's too, which Telegram sends in a bot's name),
 * photos without the `terminal` caption, payments a person forwarded, other
 * bots' buttons, Telegram's notices.
 */
export function parsePaymentsBotUpdate(update: unknown): PaymentsBotUpdate | null {
  if (!isRecord(update)) return null;
  if (isRecord(update.callback_query)) return terminalDecision(update.callback_query);
  const edited = !isRecord(update.message);
  const message = edited ? update.edited_message : update.message;
  if (!isRecord(message) || !isRecord(message.chat)) return null;
  const { chat } = message;
  const chatId = groupId(chat.id);
  if (chatId === null || (chat.type !== 'group' && chat.type !== 'supergroup')) return null;

  // Telegram says it in both groups; either is enough.
  const movedTo = groupId(message.migrate_to_chat_id);
  if (movedTo !== null) return { kind: 'migration', oldChatId: chatId, newChatId: movedTo };
  const movedFrom = groupId(message.migrate_from_chat_id);
  if (movedFrom !== null) return { kind: 'migration', oldChatId: movedFrom, newChatId: chatId };

  const from = isRecord(message.from) ? message.from : null;
  const senderId = positiveId(from?.id);
  // Only the group's anonymous administrators write in its own name.
  const anonymous = isRecord(message.sender_chat) && message.sender_chat.id === chatId;
  if (!from || senderId === null || (message.sender_chat !== undefined && !anonymous)) return null;
  const chatTitle = plainName(chat.title, MAX_TITLE_LENGTH);

  if (from.is_bot === true && !anonymous) {
    const messageId = positiveId(message.message_id);
    if (messageId === null) return null;
    const text = typeof message.text === 'string' ? message.text : typeof message.caption === 'string' ? message.caption : null;
    if (text === null && SERVICE_FIELDS.some((field) => field in message)) return null;
    const names = [plainName(from.first_name, MAX_NAME_LENGTH), plainName(from.username, MAX_NAME_LENGTH)].filter((name) => name !== null);
    return {
      kind: 'bot',
      serviceId: senderId,
      serviceName: names[0] ?? `Бот ${senderId}`,
      serviceSearch: names.join('\n').normalize('NFC').toLowerCase(),
      chatId,
      chatTitle,
      messageId,
      editDate: positiveId(message.edit_date) ?? 0,
      text,
    };
  }

  if (edited || (from.is_bot !== false && !anonymous)) return null;
  if (NOT_OWN_WORDS.some((field) => message[field] !== undefined)) return null;
  if (Array.isArray(message.photo)) {
    const caption = typeof message.caption === 'string' ? TERMINAL_CAPTION.exec(plainCommand(message.caption)) : null;
    const [messageId, fileId] = [positiveId(message.message_id), largestPhoto(message.photo)];
    // An anonymous administrator's photo carries Telegram's own sender for the group (`from`), which nobody presses as: only an administrator approves it.
    if (!caption || messageId === null || fileId === null) return null;
    return {
      kind: 'terminalPhoto', chatId, messageId, telegramUserId: senderId, botName: (caption[1] ?? caption[2])?.toLowerCase() ?? null, fileId, words: commandWords(caption[3]),
    };
  }
  if (typeof message.text !== 'string') return null;
  const match = /^\/(start|payments)(?:@([A-Za-z0-9_]+))?(?: (.*))?$/i.exec(plainCommand(message.text));
  if (!match) return null;
  const [, name, botName, words] = match;
  const command = { chatId, messageId: positiveId(message.message_id), botName: botName?.toLowerCase() ?? null };
  if (name.toLowerCase() === 'payments') return { kind: 'payments', ...command, telegramUserId: anonymous ? null : senderId, text: message.text };
  return anonymous ? null : { kind: 'link', ...command, telegramUserId: senderId, chatTitle, words: commandWords(words) };
}
