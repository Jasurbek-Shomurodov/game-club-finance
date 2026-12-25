import { parseWebhookUrl } from '../webhookSetup';
import { isValidOwnerBotWebhookSecret } from './webhookAuth';

export { describeWebhookInfo, redactSecrets } from '../webhookSetup';

/**
 * The one-time webhook registration of the owner bot
 * (`npm run owner-bot:webhook`, docs/runbooks/owner-money-bot.md). The token
 * and secret come from the environment and never appear in what is printed.
 */

export const OWNER_BOT_DEFAULT_WEBHOOK_URL = 'https://admin.pixelgaming.uz/api/telegram/owner-bot';
/** Text messages now; button presses from slice 3 on. */
export const OWNER_BOT_ALLOWED_UPDATES = ['message', 'callback_query'] as const;

export interface OwnerBotWebhookArgs {
  command: 'set' | 'info';
  url: string;
  dropPending: boolean;
}

const USAGE = 'Usage: npm run owner-bot:webhook -- set [--url <https url>] [--drop-pending] | info';

export function parseOwnerBotWebhookArgs(argv: readonly string[]): OwnerBotWebhookArgs {
  const [command, ...rest] = argv;
  if (command !== 'set' && command !== 'info') throw new Error(USAGE);
  let url = OWNER_BOT_DEFAULT_WEBHOOK_URL;
  let dropPending = false;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--drop-pending') dropPending = true;
    else if (arg === '--url' && rest[index + 1]) url = rest[(index += 1)];
    else throw new Error(USAGE);
  }
  return { command, url: parseWebhookUrl(url), dropPending };
}

/** The setWebhook request body. */
export function setWebhookBody({ url, secret, dropPending }: { url: string; secret: string; dropPending: boolean }) {
  if (!isValidOwnerBotWebhookSecret(secret)) {
    throw new Error('TELEGRAM_OWNER_BOT_WEBHOOK_SECRET must be 16–256 characters of A–Z, a–z, 0–9, "_" or "-".');
  }
  return {
    url,
    secret_token: secret,
    allowed_updates: [...OWNER_BOT_ALLOWED_UPDATES],
    drop_pending_updates: dropPending,
  };
}
