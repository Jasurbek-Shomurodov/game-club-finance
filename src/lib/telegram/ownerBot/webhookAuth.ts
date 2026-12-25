import 'server-only';
import { isValidWebhookSecret, TELEGRAM_SECRET_HEADER, webhookAuthStatus, type WebhookAuthStatus } from '../webhookSecret';

/** The owner bot's names for the shared webhook secret check (`../webhookSecret.ts`). */
export const OWNER_BOT_SECRET_HEADER = TELEGRAM_SECRET_HEADER;
export const isValidOwnerBotWebhookSecret = isValidWebhookSecret;

/** Checks a webhook call's X-Telegram-Bot-Api-Secret-Token against TELEGRAM_OWNER_BOT_WEBHOOK_SECRET. */
export function ownerBotWebhookAuthStatus(
  request: Request,
  secret = process.env.TELEGRAM_OWNER_BOT_WEBHOOK_SECRET,
): WebhookAuthStatus {
  return webhookAuthStatus(request, secret);
}
