import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn(), createTerminalReportReader: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/terminalReports/read', () => ({ createTerminalReportReader: mocks.createTerminalReportReader }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { fakeReportsDb } from '@/lib/telegram/terminalReports/__tests__/fakeReportsDb';
import { WEBHOOK_MAX_MS } from '@/lib/telegram/terminalReports/config';
import { maxDuration, POST } from './route';

/** A terminal report's photo in a club's own group and its buttons, from Telegram's update to the calls to Telegram. */

const SECRET = 'test-payments-secret_0123456789';
const TOKEN = 'payments-token';
const SQUARE_GROUP = -1;
const chat = { id: SQUARE_GROUP, type: 'supergroup', title: 'Клуб' };
const sender = { id: 50, is_bot: false, first_name: 'Али' };
const photoUpdate = (over: Record<string, unknown> = {}) => ({
  update_id: 1,
  message: { message_id: 77, chat, from: sender, photo: [{ file_id: 'small', width: 90, height: 60 }, { file_id: 'large', width: 1_280, height: 960 }], caption: '/terminal 31.12.2026', ...over },
});
const press = (photoId: unknown, from: Record<string, unknown> = sender, letter = 'a') => ({
  update_id: 2, callback_query: { id: 'q', from, data: `tr:${letter}:${photoId}`, message: { message_id: 900, chat, text: 'Сумма' } },
});

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET }, body: JSON.stringify(body),
}))).status;

/** Every call to Telegram but sendMessage, by method; an unknown address fails the test. */
let telegram: Array<[method: string, body: Record<string, unknown> | null]>;
let logged: string[];
/** What Telegram says the person who pressed is in the group. */
let memberStatus: string;
/** Methods Telegram answers with an error. */
let refused: Set<string>;
let fake: ReturnType<typeof fakeReportsDb>;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T21:00:00Z'), toFake: ['Date'] });
  fake = fakeReportsDb();
  mocks.createServiceClient.mockReturnValue(fake.db);
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 900 } });
  mocks.createTerminalReportReader.mockReset().mockReturnValue(async () => ({
    model: 'flash', seconds: 1, usage: {}, failures: [], droppedReports: [], besidePaper: [], unnumberedReports: 0, confirmed: true,
    reports: [{
      terminalNumber: '1000000001', reportNumber: 12, kind: 'z', openedAt: null, closedAt: '23:00:00', cardSales: 40_000, cardReturns: 0, cashSales: 0, cashReturns: 0,
      totalReceived: null, grossCash: null, grossCard: null,
    }],
  }));
  telegram = [];
  memberStatus = 'member';
  refused = new Set();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === `https://api.telegram.org/file/bot${TOKEN}/photos/1.jpg`) return new Response(new Uint8Array([1]));
    const method = url.replace(`https://api.telegram.org/bot${TOKEN}/`, '');
    expect(['getFile', 'setMessageReaction', 'sendChatAction', 'getChatMember', 'answerCallbackQuery', 'editMessageText']).toContain(method);
    telegram.push([method, JSON.parse(String(init.body))]);
    if (refused.has(method)) return Response.json({ ok: false, description: `Bad Request: no ${TOKEN}` }, { status: 400 });
    return Response.json({ ok: true, result: method === 'getFile' ? { file_path: 'photos/1.jpg' } : { status: memberStatus } });
  });
  for (const [name, value] of Object.entries({
    PAYMENTS_BOT_WEBHOOK_SECRET: SECRET, PAYMENTS_BOT_TOKEN: TOKEN, PIXEL_CLUB_ID: 'sq', PIXEL_CHAT_ID: String(SQUARE_GROUP), MAIN_CLUB_ID: 'al', MAIN_CHAT_ID: '-2',
  })) vi.stubEnv(`TELEGRAM_${name}`, value);
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a terminal report photo through the webhook', () => {
  it('has a run that lives as long as the bot waits for before it says that one was cut off', () => {
    expect(maxDuration * 1_000).toBe(WEBHOOK_MAX_MS);
  });

  it('is answered below it with two buttons, once, and a press redraws the answer', async () => {
    expect([await call(photoUpdate()), await call(photoUpdate())]).toEqual([200, 200]);
    const id = fake.photos[0].id;
    expect(mocks.sendTelegramMessage.mock.calls).toEqual([[expect.objectContaining({
      botToken: TOKEN, chatId: String(SQUARE_GROUP), replyToMessageId: 77,
      text: '💳 Терминал за 31.12.2026: 40 000 сум\n🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум\n❓ Сумма верна?',
      replyMarkup: { inline_keyboard: [[{ text: '✅ Верно', callback_data: `tr:a:${id}` }, { text: '❌ Неверно', callback_data: `tr:d:${id}` }]] },
    })]]);
    // For both updates together: the second one is the same message again.
    expect(telegram.splice(0)).toEqual([
      ['setMessageReaction', { chat_id: SQUARE_GROUP, message_id: 77, reaction: [{ type: 'emoji', emoji: '👀' }] }],
      ['sendChatAction', { chat_id: SQUARE_GROUP, action: 'typing' }],
      ['getFile', { file_id: 'large' }],
    ]);

    expect(await call(press(id, { id: 60, is_bot: false, first_name: 'Гость' }))).toBe(200);
    expect(telegram.splice(0)).toEqual([
      ['getChatMember', { chat_id: SQUARE_GROUP, user_id: 60 }],
      ['answerCallbackQuery', { callback_query_id: 'q', text: '🔒 Нажать может тот, кто отправил фото, или администратор группы.', show_alert: true }],
    ]);
    expect(await call(press(id))).toBe(200);
    expect(telegram.splice(0)).toEqual([
      ['answerCallbackQuery', { callback_query_id: 'q', text: '✅ Подтверждено' }],
      ['editMessageText', {
        chat_id: SQUARE_GROUP, message_id: 900, text: 'Сумма\n✅ Подтвердил(а): Али',
        reply_markup: { inline_keyboard: [[{ text: '↩️ Отменить', callback_data: `tr:w:${id}` }]] },
      }],
    ]);
    expect(fake.photos).toMatchObject([{ status: 'approved', reply_message_id: 900 }]);

    // Anybody takes it back, without a question to Telegram about who they are.
    expect(await call(press(id, { id: 60, is_bot: false, first_name: 'Гость' }, 'w'))).toBe(200);
    expect(telegram.splice(0)).toEqual([
      ['answerCallbackQuery', { callback_query_id: 'q', text: '↩️ Отменено' }],
      // No reply_markup: the button goes.
      ['editMessageText', { chat_id: SQUARE_GROUP, message_id: 900, text: '↩️ Отменено, сумма не считается\nСумма\n✅ Подтвердил(а): Али\n↩️ Отменил(а): Гость' }],
    ]);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(logged).toEqual([]);
  });

  it('is answered also when Telegram takes neither the reaction nor "typing"', async () => {
    refused = new Set(['setMessageReaction', 'sendChatAction']);
    expect(await call(photoUpdate())).toBe(200);
    expect(fake.photos).toMatchObject([{ status: 'read', card_amount: 40_000 }]);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(logged).toEqual([
      '[telegram/payments-bot] reaction not set: Telegram setMessageReaction failed: Bad Request: no [REDACTED]',
      '[telegram/payments-bot] typing not set: Telegram sendChatAction failed: Bad Request: no [REDACTED]',
    ]);
  });

  it('of an anonymous administrator is read, and only an administrator approves it', async () => {
    const groupBot = { id: 1_087_968_824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' };
    expect(await call(photoUpdate({ from: groupBot, sender_chat: chat }))).toBe(200);
    expect(fake.photos).toMatchObject([{ status: 'read', sender_telegram_user_id: 1_087_968_824, card_amount: 40_000 }]);
    expect(mocks.sendTelegramMessage.mock.calls).toMatchObject([[{ replyToMessageId: 77, text: expect.stringContaining('40 000 сум'), replyMarkup: { inline_keyboard: [[{}, {}]] } }]]);
    telegram = [];

    const { id } = fake.photos[0];
    expect(await call(press(id))).toBe(200);
    expect(telegram.splice(0)).toEqual([
      ['getChatMember', { chat_id: SQUARE_GROUP, user_id: sender.id }],
      ['answerCallbackQuery', { callback_query_id: 'q', text: '🔒 Нажать может тот, кто отправил фото, или администратор группы.', show_alert: true }],
    ]);
    expect(fake.photos).toMatchObject([{ status: 'read' }]);

    memberStatus = 'administrator';
    expect(await call(press(id))).toBe(200);
    expect(telegram.map(([method]) => method)).toEqual(['getChatMember', 'answerCallbackQuery', 'editMessageText']);
    expect(fake.photos).toMatchObject([{ status: 'approved', decided_by_telegram_user_id: sender.id, decided_by_name: 'Али' }]);
  });

  it('is ignored without the caption and in a chat that is no club\'s own', async () => {
    for (const body of [photoUpdate({ caption: undefined }), photoUpdate({ caption: 'касса' }), photoUpdate({ chat: { id: -100_500, type: 'supergroup' } }), photoUpdate({ forward_origin: { type: 'user' } })]) {
      expect(await call(body)).toBe(200);
    }
    expect([fake.calls, telegram, mocks.sendTelegramMessage.mock.calls, logged]).toEqual([[], [], [], []]);
  });

  it('is never answered 500, and nothing said about a failure has the token or the row', async () => {
    fake.failing.add('terminal_report_photos.insert').add('terminal_report_photos.select');
    vi.stubGlobal('fetch', async (url: string) => { throw new Error(`connect ${url}`); });
    mocks.sendTelegramMessage.mockRejectedValue(new Error('down'));
    expect([await call(photoUpdate()), await call(press('0b9c1c9e-3f5d-4a51-9a57-0123456789ab'))]).toEqual([200, 200]);
    fake.failing.clear();
    expect(await call(photoUpdate())).toBe(200);
    expect(fake.photos).toMatchObject([{ status: 'unsure', unsure_reason: 'no_file' }]);
    expect(logged).toContain('[telegram/terminal-reports] photo not downloaded: unreachable');
    expect(logged.join('\n')).not.toMatch(/payments-token|secret/);
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', '');
    expect(await call(photoUpdate({ message_id: 78 }))).toBe(200);
    expect(fake.photos).toHaveLength(1);
  });
});
