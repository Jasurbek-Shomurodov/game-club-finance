import { describe, expect, it, vi } from 'vitest';
import { downloadTelegramPhoto, MAX_PHOTO_BYTES } from './telegramFile';

const TOKEN = '123:secret-token';
const info = (result: Record<string, unknown> | null, status = 200) => Response.json({ ok: result !== null, result, description: `bad ${TOKEN}` }, { status });

function telegram(...answers: Array<Response | Error>) {
  const fetchImpl = vi.fn(async (...args: Parameters<typeof fetch>) => {
    void args;
    const next = answers.shift();
    if (!next || next instanceof Error) throw next ?? new Error('no more answers');
    return next;
  });
  return { fetchImpl, get: (timeoutMs = 1_000) => downloadTelegramPhoto({ botToken: TOKEN, fileId: 'file-id', timeoutMs, fetchImpl }) };
}

describe('downloadTelegramPhoto', () => {
  it('asks for the file\'s path and gives its bytes', async () => {
    const { fetchImpl, get } = telegram(info({ file_path: 'photos/file_1.jpg', file_size: 3 }), new Response(new Uint8Array([1, 2, 3])));
    expect(await get()).toEqual(new Uint8Array([1, 2, 3]));
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `https://api.telegram.org/bot${TOKEN}/getFile`, `https://api.telegram.org/file/bot${TOKEN}/photos/file_1.jpg`,
    ]);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({ file_id: 'file-id' });
  });

  it.each<[string, Array<Response | Error>, string]>([
    ['Telegram refuses', [info(null, 400)], 'refused'],
    ['the answer is no JSON', [new Response('<html>')], 'refused'],
    ['the path leads elsewhere', [info({ file_path: '../../x' })], 'refused'],
    ['the file is said to be too large', [info({ file_path: 'a.jpg', file_size: MAX_PHOTO_BYTES + 1 })], 'too_large'],
    ['the file is larger than it was said to be', [info({ file_path: 'a.jpg' }), new Response(new Uint8Array(MAX_PHOTO_BYTES + 1))], 'too_large'],
    ['the file is gone', [info({ file_path: 'a.jpg' }), new Response('', { status: 404 })], 'refused'],
    ['the file is empty', [info({ file_path: 'a.jpg' }), new Response('')], 'refused'],
    ['the network fails', [new Error(`connect https://api.telegram.org/bot${TOKEN}/getFile`)], 'unreachable'],
  ])('gives only a reason when %s', async (_when, answers, reason) => {
    const error = await telegram(...answers).get().catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: 'TelegramFileError', reason, message: reason });
    expect(`${(error as Error).stack}${JSON.stringify(error)}${String((error as Error).cause)}`).not.toContain(TOKEN);
  });

  it('gives up in time', async () => {
    const hanging = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }));
    await expect(downloadTelegramPhoto({ botToken: TOKEN, fileId: 'f', timeoutMs: 5, fetchImpl: hanging as typeof fetch })).rejects.toMatchObject({ reason: 'timeout' });
    await expect(downloadTelegramPhoto({ botToken: TOKEN, fileId: 'f', timeoutMs: 0, fetchImpl: hanging as typeof fetch })).rejects.toMatchObject({ reason: 'timeout' });
    expect(hanging).toHaveBeenCalledTimes(1);
  });
});
