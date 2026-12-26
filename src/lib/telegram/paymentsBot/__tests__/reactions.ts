import { expect, vi } from 'vitest';

type Answer = (init: RequestInit) => Promise<Response>;

/**
 * Takes the place of `fetch`, which only the reaction goes through where
 * `sendTelegramMessage` is mocked: nothing reaches Telegram, and any other
 * call fails the test. Undone by `vi.unstubAllGlobals()`.
 */
export function stubReactions(botToken: string) {
  const answer = vi.fn<Answer>(async () => Response.json({ ok: true, result: true }));
  const set: Array<[chatId: number, messageId: number, emoji: string]> = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    expect(url).toBe(`https://api.telegram.org/bot${botToken}/setMessageReaction`);
    const { chat_id: chatId, message_id: messageId, reaction, ...rest } = JSON.parse(String(init.body));
    expect([reaction, rest]).toEqual([[{ type: 'emoji', emoji: expect.stringMatching(/^(👍|👎)$/u) }], {}]);
    set.push([chatId, messageId, reaction[0].emoji]);
    return answer(init);
  });
  return {
    /** What Telegram answers. */
    answer,
    /** The reactions asked for since the last look. */
    taken: () => set.splice(0),
  };
}
