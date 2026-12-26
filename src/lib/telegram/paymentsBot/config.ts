/** The payments bot's own username: for "/start@name" among several bots, and in Settings → Telegram (browser code, so nothing server-only here). */
export const PAYMENTS_BOT_USERNAME = 'hoggish_hisobchi_bot';

/** The one person who may link a group to a club; null (nobody may) when unset or not a Telegram user id. */
export function paymentsAdminUserId(env: Record<string, string | undefined> = process.env): number | null {
  const value = env.TELEGRAM_PAYMENTS_ADMIN_USER_ID?.trim() ?? '';
  return /^[1-9]\d{0,14}$/.test(value) ? Number(value) : null;
}
