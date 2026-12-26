import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { errorText, noClubsText, notLinkedText } from '@/lib/telegram/ownerBot/texts';
import { CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { TelegramSendError } from '@/lib/telegram/sendDailyFinanceReport';
import { POST } from './route';

/**
 * `/payments` the admin writes in a payment group: the private chat's own answer, in the private chat, and 👍 or 👎 in
 * the group. To Telegram they are an ordinary member here, so the group itself gets no answer (groupAnswers.test.ts).
 */

const SECRET = 'test-payments-secret_0123456789';
const TOKEN = 'payments-token';
const ADMIN = 42;
const CHAT = -100_500;
const MESSAGE = 77;
const BOT = 'hoggish_hisobchi_bot';
const chat = { id: CHAT, type: 'supergroup', title: 'Оплаты' };
const person = { id: ADMIN, is_bot: false, username: 'pixel_owner' };
const group = (text: string, over: Record<string, unknown> = {}, field = 'message') => ({ update_id: 1, [field]: { message_id: MESSAGE, chat, from: person, text, ...over } });
const direct = (text: string) => group(text, { chat: { id: ADMIN, type: 'private' } });
const PAYMENT = group(CLICK_MESSAGE, { message_id: 78, from: { id: 700, is_bot: true, first_name: 'CLICKUZ' } });
const down: RpcAnswer = () => ({ data: null, error: { message: 'Failing row contains (Klientov)', code: '57P01' } });

function database({ inGroups = [CHAT], linked = true, clubs = ['sq', 'al'], rpc = {}, failTables = [] }: {
  inGroups?: number[]; linked?: boolean; clubs?: string[]; rpc?: Record<string, RpcAnswer>; failTables?: string[];
} = {}) {
  const fake = fakeSupabase({
    failTables,
    tables: {
      owner_telegram_links: linked ? [{ telegram_user_id: ADMIN, user_id: 'u' }] : [],
      clubs: [{ id: 'sq', business_day_start_hour: 6 }, { id: 'al', business_day_start_hour: 6 }],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }, { club_id: 'al', translations: { branch: { ru: 'Algoritm' } } }],
      payment_groups: inGroups.map((id) => ({ telegram_chat_id: id, club_id: 'sq', source: 'Click', service_id: 700 })),
      monitored_payments: [{ club_id: 'sq', source: 'Click', paid_at: '2026-12-25T10:00:00Z', amount: 470_000, telegram_chat_id: CHAT, service_number: null }],
    },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      owner_bot_owner_clubs: () => ({ data: clubs.map((id) => ({ id, name: 'Pixel Gaming' })), error: null }),
      get_held_online_payments: () => ({ data: [], error: null }),
      ...rpc,
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  return { ...fake, saves: () => fake.rpcCalls.filter(({ name }) => name === 'payments_bot_save').length };
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify(body),
}))).status;
/** What was sent since the last look, all of it to the admin's own chat: a figure never goes to the group. */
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
}

let reactions: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z'), toFake: ['Date'] });
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 1 } });
  reactions = stubReactions(TOKEN);
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', TOKEN);
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/payments in a payment group', () => {
  it.each(['/payments', `/payments@${BOT}`, '/Payments@Hoggish_Hisobchi_Bot square', '/payments click 01.12-25.12', '/payments вчера', '/payments bunker', '/payments 32.12', `/payments ${'я'.repeat(500)}`])(
    '"%.40s": exactly the private chat\'s answer, there, and 👍 on the command',
    async (text) => {
      const fake = database();
      expect(await call(direct(text))).toBe(200);
      const inPrivate = answers();
      expect(inPrivate.length).toBeGreaterThan(0);
      expect(reactions.taken()).toEqual([]);
      expect(await call(group(text))).toBe(200);
      expect(answers()).toEqual(inPrivate);
      expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]);
      await expectNextPaymentSaved(fake);
      expect(logged).toEqual([]);
    },
  );

  it('answers in private that the account is not linked or owns no club', async () => {
    database({ linked: false });
    expect(await call(group('/payments'))).toBe(200);
    expect(answers()).toEqual([notLinkedText()]);
    database({ clubs: [] });
    expect(await call(group('/payments'))).toBe(200);
    expect(answers()).toEqual([noClubsText()]);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍'], [CHAT, MESSAGE, '👍']]);
  });

  it('is met with silence from anyone else, for another bot, forwarded, edited, in a group that is not linked, and so is any other command', async () => {
    const fake = database();
    for (const body of [
      group('/payments@other_bot'),
      group('/payments', { sender_chat: { id: -100_9, type: 'channel' } }),
      group('/payments', { forward_origin: { type: 'user' } }),
      group('/payments', { edit_date: 5 }, 'edited_message'),
      ...['/paymentsx', 'payments', '/help', '/link ABCD2345', '/today'].map((text) => group(text)),
    ]) expect(await call(body)).toBe(200);
    expect([fake.reads, fake.rpcCalls]).toEqual([[], []]);
    for (const [from, admin] of [[{ id: 50, is_bot: false }, String(ADMIN)], [person, '']] as const) {
      vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', admin);
      expect(await call(group('/payments', { from }))).toBe(200);
    }
    expect([fake.reads.map(({ table }) => table), fake.rpcCalls]).toEqual([['payment_groups', 'payment_groups'], []]);
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
    const elsewhere = database({ inGroups: [-5] });
    expect(await call(group('/payments'))).toBe(200);
    expect(elsewhere.reads.map(({ table, filters }) => [table, filters])).toEqual([['payment_groups', { telegram_chat_id: CHAT }]]);
    expect([answers(), reactions.taken(), logged]).toEqual([[], [], []]);
  });
});

describe('/payments in a group that fails', () => {
  it('👎 when the private chat was never opened, or only a part of the answer arrived', async () => {
    const forbidden = new TelegramSendError('Forbidden: bot can\'t initiate conversation with a user', [], false);
    for (const delivered of [0, 1]) {
      mocks.sendTelegramMessage.mockReset().mockRejectedValue(forbidden);
      if (delivered) mocks.sendTelegramMessage.mockResolvedValueOnce({ ok: true });
      const fake = database();
      expect(await call(group('/payments'))).toBe(200);
      expect(answers()).toHaveLength(delivered + 1);
      expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👎']]);
      await expectNextPaymentSaved(fake);
    }
    expect(logged).toEqual(Array(2).fill(`[telegram/payments-bot] answer not sent: ${forbidden.message}`));
  });

  it('a failed database: "try again" in private; silence when it cannot tell whether the group is linked', async () => {
    let fake = database({ rpc: { owner_bot_owner_clubs: down } });
    expect(await call(group('/payments Klientov'))).toBe(200);
    expect(answers()).toEqual([errorText()]);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]);
    await expectNextPaymentSaved(fake);
    fake = database({ failTables: ['payment_groups'] });
    expect(await call(group('/payments Klientov'))).toBe(200);
    expect([answers(), reactions.taken()]).toEqual([[], []]);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual(['[telegram/payments-bot] private message not handled: 57P01', '[telegram/payments-bot] command not handled: unknown']);
  });

  it('a reaction that is refused changes nothing about the answer; without the token nothing is read', async () => {
    reactions.answer.mockImplementation(async () => Response.json({ ok: false, error_code: 400, description: 'Bad Request: REACTION_INVALID' }, { status: 400 }));
    let fake = database();
    expect(await call(group('/payments square'))).toBe(200);
    expect(answers()).toEqual([expect.stringContaining('470 000 UZS')]);
    expect(reactions.taken()).toHaveLength(1);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual(['[telegram/payments-bot] reaction not set: Telegram setMessageReaction failed: Bad Request: REACTION_INVALID']);
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', '');
    fake = database();
    expect(await call(group('/payments'))).toBe(200);
    expect(fake.reads).toEqual([]);
    expect(logged.at(-1)).toBe('[telegram/payments-bot] private message not answered: TELEGRAM_PAYMENTS_BOT_TOKEN is not set');
    await expectNextPaymentSaved(fake);
  });

  it('the reaction waits for the answer, and its five seconds are kept free of it', async () => {
    let send = () => {};
    mocks.sendTelegramMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { send = resolve; }));
    database();
    const deadlineAt = Date.now() + 20_000;
    const response = call(group('/payments square'));
    await vi.waitFor(() => expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ deadlineAt }));
    expect(reactions.taken()).toEqual([]);
    send();
    expect(await response).toBe(200);
    expect(reactions.taken()).toEqual([[CHAT, MESSAGE, '👍']]);
  });
});
