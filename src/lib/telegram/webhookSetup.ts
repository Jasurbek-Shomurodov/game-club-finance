/**
 * What the webhook scripts of the app's bots share (`npm run
 * owner-bot:webhook`, `npm run payments-bot:webhook`): checking the address,
 * hiding secrets and printing Telegram's answer.
 */

/** A webhook address Telegram accepts, normalised. Throws the reason it is not one. */
export function parseWebhookUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Not a URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') throw new Error('Telegram calls webhooks over https only.');
  if (parsed.username || parsed.password) throw new Error('The webhook URL must not carry credentials.');
  return parsed.toString();
}

/** `text` with every given secret (8+ characters) replaced, for anything printed. */
export function redactSecrets(text: string, secrets: ReadonlyArray<string | null | undefined>): string {
  let safe = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 8) safe = safe.split(secret).join('[redacted]');
  }
  return safe;
}

/** The webhook address in a getWebhookInfo answer, or null when none is set. */
export function currentWebhookUrl(info: unknown): string | null {
  const url = typeof info === 'object' && info !== null ? (info as Record<string, unknown>).url : null;
  return typeof url === 'string' && url ? url : null;
}

/** The getWebhookInfo fields worth printing; Telegram never returns the secret token there. */
export function describeWebhookInfo(info: unknown): string[] {
  const value = (typeof info === 'object' && info !== null ? info : {}) as Record<string, unknown>;
  const lastError = typeof value.last_error_date === 'number'
    ? `${new Date(value.last_error_date * 1_000).toISOString()} ${String(value.last_error_message ?? '')}`.trim()
    : 'none';
  return [
    `url: ${currentWebhookUrl(info) ?? '(not set)'}`,
    `pending updates: ${Number(value.pending_update_count ?? 0)}`,
    `allowed updates: ${Array.isArray(value.allowed_updates) ? value.allowed_updates.join(', ') : '(all but chat_member)'}`,
    `last error: ${lastError}`,
  ];
}
