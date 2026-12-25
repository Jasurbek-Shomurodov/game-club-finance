// Registers (or shows) the payments bot's webhook with Telegram and, before
// that, shows whether the payment services' messages reach the bot at all
// (docs/runbooks/payments-bot.md):
//
//   npm run payments-bot:webhook -- info
//   npm run payments-bot:webhook -- peek
//   npm run payments-bot:webhook -- set [--url <https url>] [--drop-pending] [--replace]
//
// Reads TELEGRAM_PAYMENTS_BOT_TOKEN and TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET
// from the environment, or from .env.local when they are not set there.
// Neither value is ever printed, and a message only with its letters and
// digits masked.

import {
  assertPeekPossible,
  assertWebhookReplaceable,
  describePeekedUpdates,
  parsePaymentsBotWebhookArgs,
  paymentsBotWebhookBody,
} from '../src/lib/telegram/paymentsBot/webhookSetup';
import { describeWebhookInfo, redactSecrets } from '../src/lib/telegram/webhookSetup';
import { callTelegram, loadFromEnvLocal } from './telegramWebhookScript';

const NAMES = ['TELEGRAM_PAYMENTS_BOT_TOKEN', 'TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET'] as const;

async function main() {
  const args = parsePaymentsBotWebhookArgs(process.argv.slice(2));
  loadFromEnvLocal(NAMES);
  const token = process.env.TELEGRAM_PAYMENTS_BOT_TOKEN;
  const secret = process.env.TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET;
  if (!token) throw new Error('TELEGRAM_PAYMENTS_BOT_TOKEN is not set.');
  const safe = (text: string) => redactSecrets(text, [token, secret]);
  const ask = async (method: string, body?: unknown) => {
    const answer = await callTelegram(token, method, body);
    if (!answer.ok) throw new Error(`${method} refused: ${answer.description ?? 'no description'}`);
    return answer.result;
  };

  const before = await ask('getWebhookInfo');
  if (args.command === 'peek') {
    assertPeekPossible(before);
    // Without an offset nothing is confirmed, so the messages stay for the webhook.
    const updates = await ask('getUpdates', { timeout: 0, limit: 100 });
    for (const line of describePeekedUpdates(updates)) console.log(safe(line));
    return;
  }
  if (args.command === 'set') {
    if (!secret) throw new Error('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET is not set.');
    assertWebhookReplaceable(before, args);
    await ask('setWebhook', paymentsBotWebhookBody({ url: args.url, secret, dropPending: args.dropPending }));
    console.log('setWebhook: ok');
  }
  for (const line of describeWebhookInfo(args.command === 'set' ? await ask('getWebhookInfo') : before)) console.log(safe(line));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(redactSecrets(message, [process.env.TELEGRAM_PAYMENTS_BOT_TOKEN, process.env.TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET]));
  process.exitCode = 1;
});
