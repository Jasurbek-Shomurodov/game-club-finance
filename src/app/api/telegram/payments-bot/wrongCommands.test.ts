import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn(), parse: vi.fn(), read: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
// The real ones, unless a test makes one of them throw.
vi.mock('@/lib/telegram/paymentsBot/update', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/telegram/paymentsBot/update')>();
  return { ...real, parsePaymentsBotUpdate: mocks.parse.mockImplementation(real.parsePaymentsBotUpdate) };
});
vi.mock('@/lib/telegram/paymentsBot/read', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/telegram/paymentsBot/read')>();
  return { ...real, readPaymentMessage: mocks.read.mockImplementation(real.readPaymentMessage) };
});

import { BROKEN_BODIES, NOT_TEXT, PERIOD_WORDS, WRONG_WORDS } from '@/lib/telegram/__tests__/wrongUpdates';
import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { POST } from './route';

/**
 * No update may stop the bot: Telegram holds back the next ones until it gets
 * a 200. So every wrong one is answered 200 and changes nothing, and the
 * payment that comes right after it is saved.
 */

const SECRET = 'test-payments-secret_0123456789';
const ADMIN = 42;
const chat = { id: -5, type: 'supergroup', title: 'Оплаты' };
const service = { id: 700, is_bot: true, first_name: 'CLICKUZ' };
const update = (message: Record<string, unknown>, field = 'message') => ({ update_id: 1, [field]: { message_id: 9, chat, from: { id: ADMIN, is_bot: false }, ...message } });
const PAYMENT = update({ from: service, message_id: 10, text: CLICK_MESSAGE });

function database(rpc: Record<string, RpcAnswer> = {}, failTables: string[] = []) {
  const fake = fakeSupabase({
    failTables,
    tables: {
      owner_telegram_links: [{ telegram_user_id: ADMIN, user_id: 'u' }],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }, { club_id: 'al', translations: { branch: { ru: 'Algoritm' } } }],
    },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      payments_bot_link_group: () => ({ data: [{ status: 'linked', source: 'Click', bot_found: true, previous_club_id: null, counted_payments: 0, service_names: [] }], error: null }),
      owner_bot_owner_clubs: () => ({ data: [{ id: 'sq', name: 'Pixel Gaming' }, { id: 'al', name: 'Pixel Gaming' }], error: null }),
      ...rpc,
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  const names = () => fake.rpcCalls.map(({ name }) => name);
  return { ...fake, saves: () => names().filter((name) => name === 'payments_bot_save').length, links: () => names().filter((name) => name === 'payments_bot_link_group').length };
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))).status;
/** Every message sent, all of them to the admin's own chat: the group never sees one. */
function answers(): string[] {
  const sent = mocks.sendTelegramMessage.mock.calls.map(([options]) => options);
  expect(sent.every(({ chatId, botToken }) => chatId === String(ADMIN) && botToken === 'payments-token')).toBe(true);
  return sent.map(({ text }) => text);
}

let reactions: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  reactions = stubReactions('payments-token');
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 1 } });
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', 'payments-token');
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('a wrong /start in a payment group', () => {
  it.each([['no words', ''], ['spaces only', ' \u00a0\u3000\n\t'], ...Object.entries({ ...WRONG_WORDS, ...PERIOD_WORDS })])('%s: a short private answer with an example, and the next payment is saved', async (_name, words) => {
    const fake = database();
    expect(await call(update({ text: `/start ${words}` }))).toBe(200);
    expect(fake.links()).toBe(0);
    expect(reactions.taken()).toEqual([[-5, 9, '👎']]);
    const [answer, ...others] = answers();
    expect(others).toEqual([]);
    expect(answer).toContain('Ничего не изменено');
    expect(answer).toMatch(/✏️ .*\/start (square|algoritm)/);
    expect(answer.length).toBeLessThan(400);
    // Nothing Telegram could refuse: no half characters.
    expect(answer).not.toMatch(/\p{Cs}/u);

    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
    expect(logged).toEqual([]);
  });

  it.each([
    ['the other order', 'click square'], ['odd spaces', '\u00a0 square \u3000\n click\u200b '], ['capitals', 'SQUARE Click'], ['the other script', 'алгоритм клик'],
  ])('is not one with %s', async (_name, words) => {
    const fake = database();
    expect(await call(update({ text: `/start${words.startsWith('\u00a0') ? '' : ' '}${words}` }))).toBe(200);
    expect(fake.links()).toBe(1);
    expect(answers()).toEqual([expect.stringMatching(/^✅/)]);
    expect(reactions.taken()).toEqual([[-5, 9, '👍']]);
  });

  it('a source that is not the group\'s bot: the database refuses, the admin is told how', async () => {
    const fake = database({ payments_bot_link_group: () => ({ data: [{ status: 'contradiction', service_names: ['CLICKUZ'] }], error: null }) });
    expect(await call(update({ text: '/start square nosuch' }))).toBe(200);
    expect(answers()[0]).toMatch(/ничего не изменено[\s\S]*✏️ Напишите \/start square/);
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it('written by anyone else, edited later, or another command: silence', async () => {
    const fake = database();
    for (const body of [
      update({ text: '/start bunker', from: { id: 50, is_bot: false } }),
      update({ text: '/start square click', edit_date: 5 }, 'edited_message'),
      update({ text: '/start@other_bot square' }),
      ...['/payments', '/payments декабрь', '/startsquare', '/', '//start square', 'start square', '/стоп', '/start'.repeat(500)].map((text) => update({ text })),
    ]) expect(await call(body)).toBe(200);
    expect([fake.links(), fake.saves(), answers(), reactions.taken()]).toEqual([0, 0, [], []]);
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it('that the database fails on: 200 all the same, and the admin is asked to write it again', async () => {
    const down = { data: null, error: { message: 'Failing row contains (Klientov)', code: '57P01' } };
    for (const failing of [() => database({ payments_bot_link_group: () => down }), () => database({ owner_bot_owner_clubs: () => down }), () => database({}, ['owner_telegram_links'])]) {
      const fake = failing();
      mocks.sendTelegramMessage.mockClear();
      expect(await call(update({ text: '/start square click' }))).toBe(200);
      expect(answers()).toEqual([expect.stringContaining('Попробуйте ещё раз через минуту')]);
      expect(await call(PAYMENT)).toBe(200);
      expect(fake.saves()).toBe(1);
    }
    expect(logged.join('\n')).not.toMatch(/Klientov/);
    // Nobody else hears of it.
    database({}, ['owner_telegram_links']);
    mocks.sendTelegramMessage.mockClear();
    await call(update({ text: '/start square', from: { id: 50, is_bot: false } }));
    expect(answers()).toEqual([]);
  });
});

describe('any other wrong update', () => {
  it.each(Object.entries(NOT_TEXT))('a person\'s %s, new or edited: nothing, and the next payment is saved', async (_name, content) => {
    const fake = database();
    expect(await call(update(content))).toBe(200);
    expect(await call(update({ ...content, edit_date: 5 }, 'edited_message'))).toBe(200);
    expect([fake.rpcCalls, answers()]).toEqual([[], []]);
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it.each(BROKEN_BODIES)('a broken body, %s: nothing, and the next payment is saved', async (_name, body) => {
    const fake = database();
    expect(await call(body)).toBe(200);
    expect([fake.rpcCalls, answers()]).toEqual([[], []]);
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it('that cannot be parsed: logged without its text, and the next payment is saved', async () => {
    const fake = database();
    mocks.parse.mockImplementationOnce(() => { throw new TypeError('text of Klientov'); });
    expect(await call(PAYMENT)).toBe(200);
    expect(logged).toEqual(['[telegram/payments-bot] update not read: TypeError']);
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it('a service\'s message the reader fails on is kept as one to check', async () => {
    const fake = database({ payments_bot_save: ({ p_reason: reason }) => ({ data: reason ?? 'saved', error: null }) });
    mocks.read.mockImplementationOnce(() => { throw new RangeError('text of Klientov'); });
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.rpcCalls[0]).toMatchObject({ name: 'payments_bot_save', args: { p_reason: 'unparsed', p_payment_id: null, p_shape: null, p_message_id: 10 } });
    expect(logged.join('\n')).not.toMatch(/Klientov/);
  });

  it('a service\'s longest strange message is read at once', async () => {
    database({ payments_bot_save: ({ p_reason: reason }) => ({ data: reason ?? 'saved', error: null }) });
    const started = Date.now();
    for (const text of [`${'1'.repeat(2_000)}${' 1 сум'.repeat(340)}`, '1 '.repeat(2_048), '21:15 '.repeat(680), '['.repeat(4_096), '🙂'.repeat(2_048)]) {
      expect(await call(update({ from: service, text }))).toBe(200);
    }
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('only a payment the database cannot save is answered 500', async () => {
    database({ payments_bot_save: () => ({ data: null, error: { message: 'down', code: '57P01' } }) });
    expect(await call(PAYMENT)).toBe(500);
  });
});
