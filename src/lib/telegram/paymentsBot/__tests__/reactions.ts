import { expect, vi } from 'vitest';

export const memberAnswer = (status: unknown) => Response.json({ ok: true, result: { status } });

type Answer = (init: RequestInit) => Promise<Response>;

/**
 * Takes the place of `fetch`, which only the reaction and the question who a
 * group's administrators are go through where `sendTelegramMessage` is mocked:
 * nothing reaches Telegram, and any other call fails the test. Undone by
 * `vi.unstubAllGlobals()`.
 */
export function stubReactions(botToken: string) {
  const answer = vi.fn<Answer>(async () => Response.json({ ok: true, result: true }));
  const set: Array<[chatId: number, messageId: number, emoji: string]> = [];
  /** An ordinary member, unless a test says otherwise. */
  const member = vi.fn<(chatId: number, userId: number) => Promise<Response>>(async () => memberAnswer('member'));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url === `https://api.telegram.org/bot${botToken}/getChatMember`) {
      const { chat_id: chatId, user_id: userId } = JSON.parse(String(init.body));
      return member(chatId, userId);
    }
    expect(url).toBe(`https://api.telegram.org/bot${botToken}/setMessageReaction`);
    const { chat_id: chatId, message_id: messageId, reaction, ...rest } = JSON.parse(String(init.body));
    expect([reaction, rest]).toEqual([[{ type: 'emoji', emoji: expect.stringMatching(/^(👍|👎)$/u) }], {}]);
    set.push([chatId, messageId, reaction[0].emoji]);
    return answer(init);
  });
  return {
    /** What Telegram answers. */
    answer,
    /** What Telegram answers about a person in a group. */
    member,
    /** The reactions asked for since the last look. */
    taken: () => set.splice(0),
  };
}
