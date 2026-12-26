import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { NOT_TEXT, WRONG_WORDS } from '@/lib/telegram/__tests__/wrongUpdates';
import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { errorText, linkResultText, linkUsageText, noClubsText, notLinkedText } from '@/lib/telegram/ownerBot/texts';
import { CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { accountLinkedText, privateHelpText } from '@/lib/telegram/paymentsBot/texts';
import { TelegramSendError } from '@/lib/telegram/sendDailyFinanceReport';
import { POST } from './route';

/** The payments bot in its admin's private chat, with the real handlers. */

const SECRET = 'test-payments-secret_0123456789';
const TOKEN = 'payments-token';
const ADMIN = 42;
const BOT = 'hoggish_hisobchi_bot';
const direct = (text: string | null, over: Record<string, unknown> = {}, id = ADMIN) => ({
  update_id: 1,
  message: { message_id: 3, chat: { id, type: 'private' }, from: { id, is_bot: false, username: 'pixel_owner' }, ...(text === null ? {} : { text }), ...over },
});
const GROUP = { id: -5, type: 'supergroup', title: 'Оплаты' };
const PAYMENT = { update_id: 2, message: { message_id: 10, chat: GROUP, from: { id: 700, is_bot: true, first_name: 'CLICKUZ' }, text: CLICK_MESSAGE } };

function database({ linked = true, clubs = [{ id: 'sq', name: 'Pixel Gaming' }, { id: 'al', name: 'Pixel Gaming' }], rpc = {}, failTables = [] }: {
  linked?: boolean; clubs?: Array<{ id: string; name: string }>; rpc?: Record<string, RpcAnswer>; failTables?: string[];
} = {}) {
  const fake = fakeSupabase({
    failTables,
    tables: {
      owner_telegram_links: linked ? [{ telegram_user_id: ADMIN, user_id: 'u' }] : [],
      clubs: [{ id: 'sq', business_day_start_hour: 6 }, { id: 'al', business_day_start_hour: 6 }],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }, { club_id: 'al', translations: { branch: { ru: 'Algoritm' } } }],
      payment_groups: [{ club_id: 'sq', source: 'Click', service_id: 700 }],
    },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      payments_bot_link_group: () => ({ data: [{ status: 'linked', source: 'Click', bot_found: true, previous_club_id: null, counted_payments: 0, service_names: [] }], error: null }),
      owner_bot_owner_clubs: () => ({ data: clubs, error: null }),
      owner_bot_redeem_link_code_limited: () => ({ data: 'linked', error: null }),
      get_held_online_payments: () => ({ data: [], error: null }),
      ...rpc,
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  const count = (wanted: string) => fake.rpcCalls.filter(({ name }) => name === wanted).length;
  return { ...fake, count, saves: () => count('payments_bot_save') };
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify(body),
}))).status;
/** What was sent since the last look, all of it to the admin's own chat by the payments bot. */
function answers(): string[] {
  const texts = mocks.sendTelegramMessage.mock.calls.map(([{ chatId, botToken, text }]) => {
    expect([chatId, botToken]).toEqual([String(ADMIN), TOKEN]);
    return text as string;
  });
  mocks.sendTelegramMessage.mockClear();
  return texts;
}

let reactions: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  reactions = stubReactions(TOKEN);
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 1 } });
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', TOKEN);
  vi.stubEnv('TELEGRAM_OWNER_BOT_TOKEN', '');
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the payments bot in its admin\'s private chat', () => {
  it.each(['', `@${BOT}`, '@Hoggish_Hisobchi_Bot'])('/payments%s: every form, for the clubs the linked account owns', async (name) => {
    const fake = database();
    expect(await call(direct(`/payments${name}`))).toBe(200);
    expect(answers()).toEqual([expect.stringContaining('🏢 Square'), expect.stringContaining('🏢 Algoritm'), expect.stringContaining('🧮 Все клубы (2)')]);
    expect(await call(direct(`/payments${name} square`))).toBe(200);
    expect(answers()).toEqual([expect.stringContaining('🏢 Square · онлайн-оплаты')]);
    expect(await call(direct(`/payments${name} 01.12-25.12`))).toBe(200);
    expect(answers()).toHaveLength(1);
    expect(fake.rpcCalls.filter(({ name: rpc }) => rpc === 'owner_bot_owner_clubs').every(({ args }) => args.p_telegram_user_id === ADMIN)).toBe(true);
    expect(logged).toEqual([]);
  });

  it.each(Object.entries(WRONG_WORDS))('/payments with %s: the forms that work', async (_name, words) => {
    database();
    expect(await call(direct(`/payments ${words}`))).toBe(200);
    expect(answers()).toEqual([expect.stringMatching(/^❓ Не понял «[\s\S]*✏️ Можно так: \/payments square/)]);
  });

  it.each([
    '/start', '/help', `/start@${BOT}`, `/help@${BOT}`, '/today', '/clubs', '/unknown', 'привет', '🙂', '/',
    // The group's command written here: no one-time code has two words, and a wrong code counts towards the limit.
    '/start square click', `/start@${BOT} algoritm payme`,
  ])('"%s": the short help, without the commands this bot does not have', async (text) => {
    const fake = database();
    expect(await call(direct(text))).toBe(200);
    const [help, ...others] = answers();
    expect(others).toEqual([]);
    expect(help).toBe(privateHelpText());
    expect(help).toMatch(/\/payments 01\.12-25\.12[\s\S]*\/start@hoggish_hisobchi_bot/);
    expect(help).not.toMatch(/\/today|\/clubs/);
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each(['/start ABCD2345', `/start@${BOT} ABCD2345`, '/link ABCD2345', `/link@${BOT} ABCD2345`])('"%s" links the account with the code', async (text) => {
    const fake = database({ linked: false });
    expect(await call(direct(text))).toBe(200);
    expect(fake.rpcCalls).toEqual([{ name: 'owner_bot_redeem_link_code_limited', args: { p_code: 'ABCD2345', p_telegram_user_id: ADMIN, p_username: 'pixel_owner' } }]);
    const [answer] = answers();
    expect(answer).toBe(accountLinkedText());
    expect(answer).toMatch(/^✅ Telegram подключён\.\n📲 \/payments/);
    expect(answer).not.toMatch(/\/today|\/clubs/);
  });

  it('a code that does not work, or none', async () => {
    database({ linked: false, rpc: { owner_bot_redeem_link_code_limited: () => ({ data: 'expired', error: null }) } });
    await call(direct('/link ABCD2345'));
    await call(direct('/link'));
    expect(answers()).toEqual([linkResultText('expired'), linkUsageText()]);
  });

  it('not linked: how to link, whatever is written; linked without a club: no clubs', async () => {
    const fake = database({ linked: false });
    for (const text of ['/start', '/help', '/payments', '/payments декабрь', 'привет']) {
      expect(await call(direct(text))).toBe(200);
      expect(answers()).toEqual([notLinkedText()]);
    }
    expect(fake.rpcCalls).toEqual([]);
    database({ clubs: [] });
    await call(direct('/payments'));
    expect(answers()).toEqual([noClubsText()]);
  });

  it('is silent to anyone else, linked or not, and to everybody without an admin', async () => {
    const fake = database();
    for (const text of ['/start', '/start ABCD2345', '/link ABCD2345', '/payments', '/help', 'привет']) expect(await call(direct(text, {}, 50))).toBe(200);
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', '');
    expect(await call(direct('/payments'))).toBe(200);
    expect([answers(), fake.rpcCalls, fake.reads, logged]).toEqual([[], [], [], []]);
  });

  it('is silent to another bot\'s command, a press, an edit and what is no text', async () => {
    const fake = database();
    const press = { update_id: 3, callback_query: { id: 'q', from: { id: ADMIN, is_bot: false }, data: 'v1:yes:x', message: { message_id: 7, chat: { id: ADMIN, type: 'private' } } } };
    const { message } = direct('/payments');
    for (const body of [direct('/payments@other_bot'), direct('/link@other_bot ABCD2345'), press, { update_id: 4, edited_message: { ...message, edit_date: 5 } }, ...Object.values(NOT_TEXT).map((content) => direct(null, content))]) {
      expect(await call(body)).toBe(200);
    }
    expect([answers(), fake.rpcCalls, fake.reads]).toEqual([[], [], []]);
  });

  it('never writes to a group, whatever its admin writes in one that is not linked', async () => {
    const fake = database();
    for (const text of ['/payments', `/payments@${BOT}`, '/help', '/link ABCD2345', 'привет']) expect(await call(direct(text, { chat: GROUP }))).toBe(200);
    expect([answers(), fake.rpcCalls, reactions.taken()]).toEqual([[], [], []]);
    expect(await call(direct(`/start@${BOT} square click`, { chat: GROUP }))).toBe(200);
    expect(fake.count('payments_bot_link_group')).toBe(1);
    expect(answers()).toEqual([expect.stringMatching(/^✅ Группа/)]);
    expect(reactions.taken()).toEqual([[GROUP.id, 3, '👍']]);
  });
});

describe('a private command that fails', () => {
  async function expectNextPaymentSaved(fake: ReturnType<typeof database>) {
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  }

  it('without the token: 200, a code is not spent, a group is still linked', async () => {
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', '');
    vi.stubEnv('TELEGRAM_OWNER_BOT_TOKEN', 'owner-token');
    const fake = database();
    expect(await call(direct('/link ABCD2345'))).toBe(200);
    expect(fake.rpcCalls).toEqual([]);
    expect(await call(direct('/start square click', { chat: GROUP }))).toBe(200);
    expect(fake.count('payments_bot_link_group')).toBe(1);
    await expectNextPaymentSaved(fake);
    // Not through the owner money bot either.
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(logged).toEqual([
      '[telegram/payments-bot] private message not answered: TELEGRAM_PAYMENTS_BOT_TOKEN is not set',
      '[telegram/payments-bot] reaction not set: TELEGRAM_PAYMENTS_BOT_TOKEN is not set',
      '[telegram/payments-bot] answer not sent: TELEGRAM_PAYMENTS_BOT_TOKEN is not set',
    ]);
    // The notices stay for when there is a token.
    expect(fake.count('payments_bot_claim_service_notices')).toBe(0);
  });

  it('in the database: 200, one short answer, and nothing of the row or the message in the log', async () => {
    const down: RpcAnswer = () => ({ data: null, error: { message: 'Failing row contains (Klientov)', code: '57P01' } });
    for (const [text, failing] of [
      ['/link ABCD2345', { rpc: { owner_bot_redeem_link_code_limited: down } }],
      ['/payments Klientov', { rpc: { owner_bot_owner_clubs: down } }],
      ['/start', { failTables: ['owner_telegram_links'] }],
    ] as const) {
      const fake = database({ ...failing, failTables: [...('failTables' in failing ? failing.failTables : [])] });
      expect(await call(direct(text))).toBe(200);
      expect(answers()).toEqual([errorText()]);
      await expectNextPaymentSaved(fake);
    }
    expect(logged).toHaveLength(3);
    expect(logged.join('\n')).not.toMatch(/Klientov|ABCD2345/);
  });

  it('because the chat was never opened (403): 200, logged, the other answers not tried, a group link kept', async () => {
    const forbidden = new TelegramSendError('Telegram send failed after 1 attempt: Forbidden: bot can\'t initiate conversation with a user', [], false);
    mocks.sendTelegramMessage.mockRejectedValue(forbidden);
    const fake = database();
    expect(await call(direct('/payments'))).toBe(200);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(await call(direct('/start square click', { chat: GROUP }))).toBe(200);
    expect(fake.count('payments_bot_link_group')).toBe(1);
    await expectNextPaymentSaved(fake);
    expect(logged).toEqual(Array(2).fill(`[telegram/payments-bot] answer not sent: ${forbidden.message}`));
  });
});
