/**
 * Fetches a photo sent to the bot: getFile, then the file itself. The address
 * of the file has the bot's token in it, so no error here carries an address
 * or what `fetch` or Telegram said, only a reason. One attempt.
 */

const TELEGRAM_API_BASE = 'https://api.telegram.org';
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export class TelegramFileError extends Error {
  constructor(readonly reason: 'unreachable' | 'timeout' | 'refused' | 'too_large') {
    super(reason);
    this.name = 'TelegramFileError';
  }
}

/** The body, given up as soon as it is over the limit, whatever its headers say. */
async function limitedBody(response: Response): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PHOTO_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new TelegramFileError('too_large');
    }
    chunks.push(value);
  }
  if (size === 0) throw new TelegramFileError('refused');
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

export async function downloadTelegramPhoto(
  { botToken, fileId, timeoutMs, fetchImpl = fetch }: { botToken: string; fileId: string; timeoutMs: number; fetchImpl?: typeof fetch },
): Promise<Uint8Array> {
  if (timeoutMs <= 0) throw new TelegramFileError('timeout');
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const answer = await fetchImpl(`${TELEGRAM_API_BASE}/bot${botToken}/getFile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ file_id: fileId }),
      signal,
    });
    const { result } = (await answer.json().catch(() => null) ?? {}) as { result?: { file_path?: unknown; file_size?: unknown } };
    const path = result?.file_path;
    if (!answer.ok || typeof path !== 'string' || !/^[\w-]+(?:\/[\w-]+)*(?:\.\w+)?$/.test(path)) throw new TelegramFileError('refused');
    if (Number(result?.file_size ?? 0) > MAX_PHOTO_BYTES) throw new TelegramFileError('too_large');
    const file = await fetchImpl(`${TELEGRAM_API_BASE}/file/bot${botToken}/${path}`, { redirect: 'error', signal });
    if (!file.ok) throw new TelegramFileError('refused');
    return await limitedBody(file);
  } catch (error) {
    if (error instanceof TelegramFileError) throw error;
    throw new TelegramFileError(signal.aborted ? 'timeout' : 'unreachable');
  }
}
