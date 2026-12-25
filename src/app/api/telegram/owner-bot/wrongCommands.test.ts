import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn(), answerOwnerBotCallback: vi.fn(), parse: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
vi.mock('@/lib/telegram/ownerBot/telegramApi', () => ({ answerOwnerBotCallback: mocks.answerOwnerBotCallback, editOwnerBotMessage: vi.fn() }));
// The real one, unless a test makes it throw.
vi.mock('@/lib/telegram/ownerBot/update', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/telegram/ownerBot/update')>();
  return { ...real, parseOwnerBotMessage: mocks.parse.mockImplementation(real.parseOwnerBotMessage) };
});

import { BROKEN_BODIES, NOT_TEXT, WRONG_WORDS } from '@/lib/telegram/__tests__/wrongUpdates';
import { fakeSupabase } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { POST } from './route';

/** The owner bot with its real handler: every wrong message is answered 200, changes nothing, and the next good one works. */

const SECRET = 'test-owner-bot-secret_0123456789';
const OWNER = 42;
const update = (message: Record<string, unknown>, field = 'message') => ({
  update_id: 1, [field]: { message_id: 3, chat: { id: OWNER, type: 'private' }, from: { id: OWNER, is_bot: false }, ...message },
});

function database(failTables: string[] = []) {
  const fake = fakeSupabase({
    failTables,
    tables: {
      owner_telegram_links: [{ telegram_user_id: OWNER, user_id: 'u' }],
      clubs: [{ id: 'sq', name: 'Pixel Gaming', business_day_start_hour: 6 }, { id: 'al', name: 'Pixel Gaming', business_day_start_hour: 6 }],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }, { club_id: 'al', translations: { branch: { ru: 'Algoritm' } } }],
      payment_groups: [{ club_id: 'sq', source: 'Click', service_id: 700 }],
    },
    rpc: {
      owner_bot_owner_clubs: () => ({ data: [{ id: 'sq', name: 'Pixel Gaming' }, { id: 'al', name: 'Pixel Gaming' }], error: null }),
      get_held_online_payments: () => ({ data: [], error: null }),
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  return fake;
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/owner-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))).status;
function answers(): string[] {
  const texts = mocks.sendTelegramMessage.mock.calls.map(([{ chatId, text }]) => { expect(chatId).toBe(String(OWNER)); return text as string; });
  mocks.sendTelegramMessage.mockClear();
  return texts;
}
/** The bot still works. */
async function expectGoodCommandAnswered() {
  expect(await call(update({ text: '/payments square' }))).toBe(200);
  expect(answers()).toEqual([expect.stringContaining('🏢 Square · онлайн-оплаты')]);
}

let logged: string[];
beforeEach(() => {
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 9 } });
  vi.stubEnv('TELEGRAM_OWNER_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_OWNER_BOT_TOKEN', 'owner-token');
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('a wrong command to the owner bot', () => {
  it.each(Object.entries(WRONG_WORDS))('/payments with %s: help with the forms that work', async (_name, words) => {
    const fake = database();
    expect(await call(update({ text: `/payments ${words}` }))).toBe(200);
    const texts = answers();
    expect(texts).toEqual([expect.stringMatching(/^❓ Не понял «[\s\S]*✏️ Можно так: \/payments square, \/payments algoritm, или \/payments для всех\./)]);
    expect(texts[0].length).toBeLessThan(600);
    expect(texts[0]).not.toMatch(/\p{Cs}/u);
    expect(fake.reads.some(({ table }) => table === 'monitored_payments')).toBe(false);
    await expectGoodCommandAnswered();
    expect(logged).toEqual([]);
  });

  it.each([['32.12', /^❓ Такой даты нет: «32\.12»\./], ['25.12.2099', /^❓ Это ещё не наступило: «25\.12\.2099»\./]])('/payments %s: why not, and the forms that work', async (words, reason) => {
    const fake = database();
    expect(await call(update({ text: `/payments ${words}` }))).toBe(200);
    expect(answers()).toEqual([expect.stringMatching(new RegExp(`${reason.source}[\\s\\S]*/payments 01\\.12-25\\.12`))]);
    expect(fake.reads.some(({ table }) => table === 'monitored_payments')).toBe(false);
    await expectGoodCommandAnswered();
  });

  it('/payments with nothing but odd spaces, or a club between them, is the usual answer', async () => {
    database();
    expect(await call(update({ text: '/payments \u00a0\u3000\n\u200b' }))).toBe(200);
    expect(answers()).toHaveLength(3);
    expect(await call(update({ text: '\u200b/PAYMENTS\u00a0\n square\u3000' }))).toBe(200);
    expect(answers()).toEqual([expect.stringContaining('🏢 Square')]);
  });

  it.each(['/', '/unknown', '/payment', '/оплаты', 'payments', '2 декабря', '🙂', '/payments_square', '/start'.repeat(900), 'ы'.repeat(4_096), '\u0000'])('"%.20s": the list of commands', async (text) => {
    database();
    expect(await call(update({ text }))).toBe(200);
    expect(answers()).toEqual([expect.stringMatching(/^ℹ️ Команды:[\s\S]*\/payments/)]);
    await expectGoodCommandAnswered();
  });

  it('from someone who is not linked: how to link, whatever they write', async () => {
    const fake = database();
    for (const text of ['/payments', '/payments декабрь', '🙂']) {
      expect(await call(update({ text, chat: { id: 7, type: 'private' }, from: { id: 7, is_bot: false } }))).toBe(200);
      const [[{ chatId, text: answer }]] = mocks.sendTelegramMessage.mock.calls;
      expect([chatId, answer]).toEqual(['7', expect.stringContaining('ещё не подключён')]);
      mocks.sendTelegramMessage.mockClear();
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each(Object.entries(NOT_TEXT))('a %s, and any edited message: nothing', async (_name, content) => {
    const fake = database();
    expect(await call(update(content))).toBe(200);
    expect(await call(update({ ...content, text: '/payments', edit_date: 5 }, 'edited_message'))).toBe(200);
    expect([answers(), fake.rpcCalls]).toEqual([[], []]);
    await expectGoodCommandAnswered();
  });

  it.each(BROKEN_BODIES)('a broken body, %s: nothing', async (_name, body) => {
    const fake = database();
    expect(await call(body)).toBe(200);
    expect([answers(), fake.rpcCalls]).toEqual([[], []]);
    await expectGoodCommandAnswered();
  });

  it('that cannot be parsed or read: 200, logged without its text', async () => {
    database();
    mocks.parse.mockImplementationOnce(() => { throw new TypeError('text of Klientov'); });
    expect(await call(update({ text: '/payments' }))).toBe(200);
    expect([answers(), logged]).toEqual([[], ['[telegram/owner-bot] update not read: TypeError']]);
    database(['owner_telegram_links']);
    expect(await call(update({ text: '/payments' }))).toBe(200);
    expect(answers()).toEqual([expect.stringContaining('Попробуйте ещё раз')]);
    database();
    await expectGoodCommandAnswered();
  });
});
