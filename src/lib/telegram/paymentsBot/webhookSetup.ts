import { currentWebhookUrl, parseWebhookUrl } from '../webhookSetup';
import { isValidWebhookSecret } from '../webhookSecret';
import { messageShape } from './shape';

/**
 * The payments bot's webhook registration and its live test
 * (`npm run payments-bot:webhook`, docs/runbooks/payments-bot.md). The token
 * and secret come from the environment and never appear in what is printed,
 * and neither does any digit or name of a message.
 */

export const PAYMENTS_BOT_DEFAULT_WEBHOOK_URL = 'https://admin.pixelgaming.uz/api/telegram/payments-bot';
export const PAYMENTS_BOT_ALLOWED_UPDATES = ['message', 'edited_message', 'callback_query'] as const;

export interface PaymentsBotWebhookArgs {
  command: 'info' | 'peek' | 'set';
  url: string;
  dropPending: boolean;
  /** Take the webhook over from another address. */
  replace: boolean;
}

const USAGE = 'Usage: npm run payments-bot:webhook -- info | peek | set [--url <https url>] [--drop-pending] [--replace]';

export function parsePaymentsBotWebhookArgs(argv: readonly string[]): PaymentsBotWebhookArgs {
  const [command, ...rest] = argv;
  if (command !== 'info' && command !== 'peek' && command !== 'set') throw new Error(USAGE);
  const args: PaymentsBotWebhookArgs = { command, url: PAYMENTS_BOT_DEFAULT_WEBHOOK_URL, dropPending: false, replace: false };
  if (command !== 'set' && rest.length > 0) throw new Error(USAGE);
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--drop-pending') args.dropPending = true;
    else if (arg === '--replace') args.replace = true;
    else if (arg === '--url' && rest[index + 1]) args.url = parseWebhookUrl(rest[(index += 1)]);
    else throw new Error(USAGE);
  }
  return args;
}

/** The setWebhook request body. */
export function paymentsBotWebhookBody({ url, secret, dropPending }: { url: string; secret: string; dropPending: boolean }) {
  if (!isValidWebhookSecret(secret)) {
    throw new Error('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET must be 16–256 characters of A–Z, a–z, 0–9, "_" or "-".');
  }
  return {
    url,
    secret_token: secret,
    allowed_updates: [...PAYMENTS_BOT_ALLOWED_UPDATES],
    drop_pending_updates: dropPending,
  };
}

/** Throws when the bot already has a webhook at another address (`info` is getWebhookInfo's result). */
export function assertWebhookReplaceable(info: unknown, { url, replace }: Pick<PaymentsBotWebhookArgs, 'url' | 'replace'>): void {
  const current = currentWebhookUrl(info);
  if (current && current !== url && !replace) {
    throw new Error(`The bot already has a webhook at another address: ${current}. Add --replace to take it over.`);
  }
}

/** Telegram refuses getUpdates while a webhook is set; removing it for a peek would stop payments being saved. */
export function assertPeekPossible(info: unknown): void {
  if (currentWebhookUrl(info)) throw new Error('A webhook is set, so Telegram sends the messages there and peek cannot read them.');
}

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {});

/** What peek prints about getUpdates' messages: who wrote where, and the text with every digit masked. */
export function describePeekedUpdates(updates: unknown): string[] {
  const list = Array.isArray(updates) ? updates.map(record) : [];
  if (list.length === 0) return ['No waiting messages.'];
  return list.flatMap((update) => {
    const message = record(update.message ?? update.edited_message);
    if (Object.keys(message).length === 0) return ['(an update that is not a message)'];
    const chat = record(message.chat);
    const from = record(message.from);
    const text = typeof message.text === 'string' ? message.text : typeof message.caption === 'string' ? message.caption : null;
    return [
      `${update.message ? 'message' : 'edited message'} · chat ${String(chat.id)} (${String(chat.type)}) · sender ${String(from.id)}`
        + ` · is_bot ${String(from.is_bot)} · @${typeof from.username === 'string' ? from.username : '-'}`,
      ...(text === null ? ['  (no text)'] : messageShape(text).split('\n').map((line) => `  ${line}`)),
    ];
  });
}
