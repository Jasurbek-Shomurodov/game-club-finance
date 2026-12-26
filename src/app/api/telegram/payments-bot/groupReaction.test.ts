import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { TelegramSendError } from '@/lib/telegram/sendDailyFinanceReport';
import { POST } from './route';

/** The admin's `/start` in a group always shows whether it worked: 👍 or 👎 on it, and the words in private. */

const SECRET = 'test-payments-secret_0123456789';
const TOKEN = 'payments-token';
const ADMIN = 42;
const CHAT = -100_500;
const MESSAGE = 77;
const chat = { id: CHAT, type: 'supergroup', title: 'Оплаты' };
const start = (text = '/start square click', over: Record<string, unknown> = {}, field = 'message') => (
  { update_id: 1, [field]: { message_id: MESSAGE, chat, from: { id: ADMIN, is_bot: false }, text, ...over } }
);
const PAYMENT = start(CLICK_MESSAGE, { message_id: 78, from: { id: 700, is_bot: true, first_name: 'CLICKUZ' } });
const linkRow = (over: Record<string, unknown> = {}): RpcAnswer => () => (
  { data: [{ status: 'linked', source: 'Click', bot_found: true, previous_club_id: null, counted_payments: 0, service_names: [], ...over }], error: null }
);
const failure = (code: string, hint?: string): RpcAnswer => () => ({ data: null, error: { message: 'Failing row contains (Klientov)', code, hint } });

function database({ linked = true, clubs = [{ id: 'sq', name: 'Pixel Gaming' }], link = linkRow(), failTables = [] }: {
  linked?: boolean; clubs?: Array<{ id: string; name: string }>; link?: RpcAnswer; failTables?: string[];
} = {}) {
  const fake = fakeSupabase({
    failTables,
    tables: {
      owner_telegram_links: linked ? [{ telegram_user_id: ADMIN, user_id: 'u' }] : [],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }],
    },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      payments_bot_link_group: link,
      owner_bot_owner_clubs: () => ({ data: clubs, error: null }),
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  const count = (wanted: string) => fake.rpcCalls.filter(({ name }) => name === wanted).length;
  return { ...fake, links: () => count('payments_bot_link_group'), saves: () => count('payments_bot_save') };
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify(body),
}))).status;
/** The private answers since the last look, all of them to the admin's own chat. */
function answers(): string[] {
  const texts = mocks.sendTelegramMessage.mock.calls.map(([{ chatId, botToken, text }]) => {
    expect([chatId, botToken]).toEqual([String(ADMIN), TOKEN]);
    return text as string;
  });
  mocks.sendTelegramMessage.mockClear();
  return texts;
}
async function expectNextPaymentSaved(fake: ReturnType<typeof database>) {
  expect(await call(PAYMENT)).toBe(200);
  expect(fake.saves()).toBe(1);
  expect([reactions.taken(), answers()]).toEqual([[], []]);
}

let reactions: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 1 } });
  reactions = stubReactions(TOKEN);
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', TOKEN);
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the reaction on /start in a payment group', () => {
  it.each<[string, RpcAnswer, RegExp]>([
    ['linked now', linkRow(), /^✅ Группа/],
    ['linked already', linkRow({ status: 'unchanged' }), /^👌 Группа/],
    ['moved to another club', linkRow({ status: 'changed', previous_club_id: 'al' }), /^🔁 Группа/],
    ['waiting for the service\'s first message', linkRow({ bot_found: false }), /⏳ жду его первый платёж/],
  ])('👍 when the group is %s', async (_name, link, text) => {
    const fake = database({ link });
    expect(await call(start())).toBe(200);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]);
    expect(answers()).toEqual([expect.stringMatching(text)]);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual([]);
  });

  it.each<[string, Parameters<typeof database>[0], string, RegExp]>([
    ['the admin\'s Telegram is not linked', { linked: false }, '/start square click', /^🔒 Группа «Оплаты»[\s\S]*\/link КОД\n🔁 Потом напишите \/start в группе ещё раз\.$/],
    ['the linked account owns no club', { clubs: [] }, '/start square click', /^🚫 Группа «Оплаты»[\s\S]*не владеет ни одним/],
    ['the account was unlinked meanwhile', { link: failure('42501', 'owner_bot_not_linked') }, '/start square click', /^🔒 Группа/],
    ['the account stopped being an owner meanwhile', { link: failure('42501', 'owner_bot_not_owner') }, '/start square click', /больше не владелец клуба Square/],
    ['no club is named', {}, '/start', /^❓ Не указан клуб/],
    ['the club is not known', {}, '/start bunker', /^❓ Не понял, какой клуб/],
    ['the source is no word', {}, '/start square x', /^❓ Источник пишется одним словом/],
    ['several bots fit', { link: linkRow({ status: 'ambiguous', service_names: ['A', 'B'] }) }, '/start square click', /подходят несколько ботов/],
    ['another bot sends payments there', { link: linkRow({ status: 'contradiction', service_names: ['Payme'] }) }, '/start square click', /не подходит/],
    ['the source has to be named', { link: linkRow({ status: 'source_needed' }) }, '/start square', /Укажите, откуда платежи/],
  ])('👎 and the reason in private when %s', async (_name, state, text, reason) => {
    const fake = database(state);
    expect(await call(start(text))).toBe(200);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👎']]);
    expect(answers()).toEqual([expect.stringMatching(reason)]);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual([]);
  });

  it.each<[string, Parameters<typeof database>[0]]>([
    ['the link', { link: failure('57P01') }], ['the account', { failTables: ['owner_telegram_links'] }],
  ])('👎 and "try again" when the database fails on %s', async (_name, state) => {
    const fake = database(state);
    expect(await call(start())).toBe(200);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👎']]);
    expect(answers()).toEqual([expect.stringContaining('Попробуйте ещё раз через минуту')]);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual([expect.stringMatching(/^\[telegram\/payments-bot\] command not handled: /)]);
    expect(logged[0]).not.toContain('Klientov');
  });

  it('none for a stranger, an anonymous admin, another bot\'s command, an edit, another command, or without an admin', async () => {
    const fake = database();
    for (const body of [
      start('/start square click', { from: { id: 50, is_bot: false } }),
      start('/start square click', { from: { id: 1_087_968_824, is_bot: false }, sender_chat: chat }),
      start('/start@other_bot square click'),
      start('/start square click', { edit_date: 5 }, 'edited_message'),
      start('/payments'),
    ]) expect(await call(body)).toBe(200);
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', '');
    expect(await call(start())).toBe(200);
    expect([reactions.taken(), answers(), fake.links()]).toEqual([[], [], 0]);
    // Also when the database is down.
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
    database({ failTables: ['owner_telegram_links'] });
    expect(await call(start('/start square click', { from: { id: 50, is_bot: false } }))).toBe(200);
    expect([reactions.taken(), answers()]).toEqual([[], []]);
  });
});

describe('a reaction or an answer that fails', () => {
  it.each<[string, () => Promise<Response>, string]>([
    ['refused, as in a group that does not allow the emoji', async () => Response.json({ ok: false, error_code: 400, description: 'Bad Request: REACTION_INVALID' }, { status: 400 }), 'Bad Request: REACTION_INVALID'],
    ['answered with nonsense', async () => new Response('<html>', { status: 502 }), 'HTTP 502'],
    ['cut off', async () => { throw new TypeError(`fetch failed for ${TOKEN}`); }, 'fetch failed for [REDACTED]'],
  ])('the reaction %s: the link and the private answer remain', async (_name, answer, reason) => {
    reactions.answer.mockImplementation(answer);
    const fake = database();
    expect(await call(start())).toBe(200);
    expect(fake.links()).toBe(1);
    expect(reactions.taken()).toHaveLength(1);
    expect(answers()).toEqual([expect.stringMatching(/^✅ Группа/)]);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual([`[telegram/payments-bot] reaction not set: Telegram setMessageReaction failed: ${reason}`]);
  });

  it('a private answer that fails: the link and the reaction remain', async () => {
    mocks.sendTelegramMessage.mockRejectedValueOnce(new TelegramSendError('Forbidden', [], false));
    const fake = database();
    expect(await call(start())).toBe(200);
    expect(fake.links()).toBe(1);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]);
    answers();
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual(['[telegram/payments-bot] answer not sent: Forbidden']);
  });

  it('a reaction that hangs does not hold up the answer, and is given up after 5 seconds', async () => {
    const giveUp = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(giveUp.signal);
    reactions.answer.mockImplementation(({ signal }) => new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(new Error('timed out'))); }));
    const fake = database();
    const response = call(start());
    await vi.waitFor(() => expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1));
    expect(reactions.taken()).toHaveLength(1);
    expect(fake.links()).toBe(1);
    expect(timeout).toHaveBeenCalledWith(5_000);
    giveUp.abort();
    expect(await response).toBe(200);
    expect(logged).toEqual(['[telegram/payments-bot] reaction not set: Telegram setMessageReaction failed: timed out']);
  });

  it('an answer that hangs does not hold up the reaction', async () => {
    let send = () => {};
    mocks.sendTelegramMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { send = resolve; }));
    database();
    const response = call(start());
    await vi.waitFor(() => expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]));
    send();
    expect(await response).toBe(200);
    expect(logged).toEqual([]);
  });

  it('both share the route\'s deadline: less time for the reaction, or none', async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const after = (milliseconds: number) => {
      clock.mockReturnValue(started);
      return database({ link: (args) => { clock.mockReturnValue(started + milliseconds); return linkRow()(args); } });
    };
    after(23_000);
    expect(await call(start())).toBe(200);
    expect(timeout).toHaveBeenCalledWith(2_000);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ deadlineAt: started + 25_000 }));
    expect(reactions.taken()).toHaveLength(1);

    const late = after(25_000);
    expect(await call(start())).toBe(200);
    expect(late.links()).toBe(1);
    expect(reactions.taken()).toEqual([]);
    expect(logged).toEqual(['[telegram/payments-bot] reaction not set: not enough time left']);
  });
});
