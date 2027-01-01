import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showReadingInGroup } from './notices';

const PHOTO = { chatId: -1, messageId: 77 };
/** Telegram's methods in the order they were called. */
let methods: string[];
let typingFails: boolean;
let logged: string[];
const count = (method: string) => methods.filter((called) => called === method).length;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T10:00:00Z') });
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', 'payments-token');
  [methods, typingFails, logged] = [[], false, []];
  vi.stubGlobal('fetch', async (url: string) => {
    const method = url.split('/').at(-1)!;
    methods.push(method);
    return Response.json({ ok: !(typingFails && method === 'sendChatAction') });
  });
  vi.spyOn(console, 'warn').mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a photo that is being read', () => {
  it('has one reaction, and the bot goes on typing until the reading ends', async () => {
    const read = new AbortController();
    const showing = showReadingInGroup(PHOTO, Date.now() + 25_000, read.signal);
    await vi.advanceTimersByTimeAsync(3_900);
    expect([count('setMessageReaction'), count('sendChatAction')]).toEqual([1, 1]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(count('sendChatAction')).toBe(3);
    read.abort();
    await showing;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect([count('setMessageReaction'), count('sendChatAction'), logged]).toEqual([1, 3, []]);
  });

  it('is not typed for beyond the deadline, nor after Telegram refused it once', async () => {
    const never = new AbortController().signal;
    const showing = showReadingInGroup(PHOTO, Date.now() + 10_000, never);
    await vi.advanceTimersByTimeAsync(9_000);
    await showing;
    expect([count('sendChatAction'), vi.getTimerCount()]).toEqual([3, 0]);

    [methods, typingFails] = [[], true];
    await showReadingInGroup(PHOTO, Date.now() + 25_000, never);
    expect([methods.sort(), vi.getTimerCount()]).toEqual([['sendChatAction', 'setMessageReaction'], 0]);
    expect(logged).toEqual(['[telegram/payments-bot] typing not set: Telegram sendChatAction failed: HTTP 200']);
  });

  it('is not typed for when the reading has ended already', async () => {
    await showReadingInGroup(PHOTO, Date.now() + 25_000, AbortSignal.abort());
    expect(methods).toEqual(['setMessageReaction']);
  });
});
