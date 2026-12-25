// Shared by the webhook scripts of the app's Telegram bots
// (owner-bot-webhook.ts, payments-bot-webhook.ts).

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Fills only the named values from .env.local when the environment does not have them. */
export function loadFromEnvLocal(names: readonly string[]) {
  const path = resolve(process.cwd(), '.env.local');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    const separator = trimmed.indexOf('=');
    if (!trimmed || trimmed.startsWith('#') || separator < 1) continue;
    const name = trimmed.slice(0, separator);
    if (names.includes(name) && !process.env[name]) {
      process.env[name] = trimmed.slice(separator + 1).replace(/^['"]|['"]$/g, '');
    }
  }
}

export interface TelegramAnswer {
  ok: boolean;
  result?: unknown;
  description?: string;
}

export async function callTelegram(token: string, method: string, body?: unknown): Promise<TelegramAnswer> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return await response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` })) as TelegramAnswer;
}
