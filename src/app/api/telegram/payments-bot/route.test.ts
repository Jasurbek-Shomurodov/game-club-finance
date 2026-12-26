import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { BEEPUL_MESSAGE, CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { TelegramSendError } from '@/lib/telegram/sendDailyFinanceReport';
import { POST } from './route';

const SECRET = 'test-payments-secret_0123456789';
const ADMIN = 42;
const chat = { id: -5, type: 'supergroup', title: 'Оплаты' };
const service = { id: 700, is_bot: true, first_name: 'CLICKUZ' };
const update = (message: Record<string, unknown>, field = 'message') => ({ update_id: 1, [field]: { message_id: 9, chat, from: service, ...message } });

function database(rpc: Record<string, RpcAnswer> = {}) {
  const fake = fakeSupabase({
    tables: {
      owner_telegram_links: [{ telegram_user_id: ADMIN, user_id: 'u' }],
      club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }],
    },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      payments_bot_release_service_notice: () => ({ data: null, error: null }),
      payments_bot_migrate_group: () => ({ data: true, error: null }),
      payments_bot_link_group: () => ({ data: [{ status: 'linked', source: 'Click', bot_found: true, previous_club_id: null, counted_payments: 0, service_names: [] }], error: null }),
      owner_bot_owner_clubs: () => ({ data: [{ id: 'sq', name: 'Pixel Gaming' }], error: null }),
      ...rpc,
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  return fake;
}

function call(body: unknown, secret: string | null = SECRET) {
  return POST(new Request('https://example.test/api/telegram/payments-bot', {
    method: 'POST',
    headers: secret === null ? {} : { 'x-telegram-bot-api-secret-token': secret },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

let reactions: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  reactions = stubReactions('payments-token');
  vi.clearAllMocks();
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.stubEnv('TELEGRAM_OWNER_BOT_TOKEN', 'owner-token');
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', 'payments-token');
  mocks.sendTelegramMessage.mockResolvedValue({ ok: true, result: { message_id: 1 } });
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('POST /api/telegram/payments-bot', () => {
  it('refuses with 503 while it is not configured and 401 for a wrong secret', async () => {
    const { rpcCalls } = database();
    expect((await call(update({ text: CLICK_MESSAGE }), 'wrong')).status).toBe(401);
    expect((await call(update({ text: CLICK_MESSAGE }), null)).status).toBe(401);
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', 'short');
    expect((await call(update({ text: CLICK_MESSAGE }), 'short')).status).toBe(503);
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET', SECRET);
    mocks.createServiceClient.mockImplementation(() => { throw new Error('no environment'); });
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(503);
    expect(rpcCalls).toEqual([]);
  });

  it('saves a payment with its facts, sending nothing to anyone', async () => {
    const { rpcCalls } = database();
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(rpcCalls[0]).toMatchObject({
      name: 'payments_bot_save',
      args: {
        p_service_id: 700, p_service_name: 'CLICKUZ', p_service_search: 'clickuz', p_chat_id: -5, p_message_id: 9, p_edit_date: 0, p_reason: null,
        p_payment_id: '5500000001', p_amount: 400_000, p_paid_at: '2026-12-25T16:15:35.000Z', p_service_number: 105179,
      },
    });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(reactions.taken()).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('flags an edit into a cancellation and a message without text, and logs ids only', async () => {
    const { rpcCalls } = database({ payments_bot_save: ({ p_reason }) => ({ data: p_reason, error: null }) });
    await call(update({ text: BEEPUL_MESSAGE.replace('Успешно оплачен', 'Отменен'), edit_date: 77 }, 'edited_message'));
    await call(update({ photo: [] }));
    expect(rpcCalls.filter(({ name }) => name === 'payments_bot_save').map(({ args }) => [args.p_reason, args.p_edit_date])).toEqual([['not_successful', 77], ['unparsed', 0]]);
    expect(logged).toEqual([
      '[telegram/payments-bot] message to check: not_successful 700 -5 9',
      '[telegram/payments-bot] message to check: unparsed 700 -5 9',
    ]);
    expect(JSON.stringify(rpcCalls)).not.toMatch(/Vymyshlen|Klientov|0003/);
  });

  it('answers 500 when a save fails, so that Telegram sends it again, without logging the row', async () => {
    database({ payments_bot_save: () => ({ data: null, error: { message: 'Failing row contains (Klientov)', code: '23514' } }) });
    expect((await call(update({ text: BEEPUL_MESSAGE }))).status).toBe(500);
    expect(logged).toEqual(['[telegram/payments-bot] update not saved: bot 23514']);
    database({ payments_bot_migrate_group: () => ({ data: null, error: { message: 'down', code: '57P01' } }) });
    expect((await call(update({ migrate_from_chat_id: -4 }))).status).toBe(500);
  });

  it('answers 200 and saves nothing for people, private chats and broken bodies', async () => {
    const { rpcCalls } = database();
    const person = { id: 50, is_bot: false };
    for (const body of ['{oops', {}, update({ from: person, text: CLICK_MESSAGE }), update({ from: person, chat: { id: 50, type: 'private' }, text: '/start square' })]) {
      expect((await call(body)).status).toBe(200);
    }
    expect(rpcCalls).toEqual([]);
  });

  it('links a group, marks the command and answers the admin in private, by the payments bot itself', async () => {
    const { rpcCalls } = database();
    const command = update({ from: { id: ADMIN, is_bot: false }, text: '/start square click' });
    expect((await call(command)).status).toBe(200);
    expect(rpcCalls.map(({ name }) => name)).toContain('payments_bot_link_group');
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ botToken: 'payments-token', chatId: String(ADMIN), text: expect.stringContaining('Square') }));

    mocks.sendTelegramMessage.mockRejectedValueOnce(new Error('blocked'));
    expect((await call(command)).status).toBe(200);
    expect(reactions.taken()).toEqual([[-5, 9, '👍'], [-5, 9, '👍']]);
    expect(logged).toEqual(['[telegram/payments-bot] answer not sent: blocked']);
  });

  it('tells the admin about a new service, and keeps the notice only when it was certainly not sent', async () => {
    const claimed = { payments_bot_claim_service_notices: () => ({ data: [{ service_id: 700, name: 'CLICKUZ', username: null, telegram_chat_id: null, club_id: null, source: null }], error: null }) };
    const { rpcCalls } = database(claimed);
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: String(ADMIN),
      text: '🆕 Новый сервис «CLICKUZ» пишет в группе «Оплаты».\n⏳ Его платежи сохраняются, но пока не считаются.\n✏️ Чтобы они считались, напишите в той группе: /start square\n🏷 После клуба добавьте источник: одно слово из имени этого бота. Так он будет назван в итогах.',
    }));
    const released = () => rpcCalls.filter(({ name }) => name === 'payments_bot_release_service_notice').length;
    expect(released()).toBe(0);

    mocks.sendTelegramMessage.mockRejectedValueOnce(new TelegramSendError('unknown fate', [], true, true));
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(released()).toBe(0);
    mocks.sendTelegramMessage.mockRejectedValueOnce(new TelegramSendError('busy', [], true));
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(released()).toBe(1);
    // The chat was never opened: nothing was posted, and the notice waits for it.
    mocks.sendTelegramMessage.mockRejectedValueOnce(new TelegramSendError('Forbidden', [], false));
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(released()).toBe(2);
  });

  it('tells the admin which bot became the source a group was waiting for, and gives the notice back by its group', async () => {
    const found = { service_id: 700, name: 'CLICKUZ', username: 'clickuzbot', telegram_chat_id: -5, club_id: 'sq', source: 'Click' };
    const { rpcCalls } = database({ payments_bot_claim_service_notices: () => ({ data: [found, { ...found, telegram_chat_id: -6, club_id: 'other', username: null }], error: null }) });
    mocks.sendTelegramMessage.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new TelegramSendError('busy', [], true));
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    const texts = mocks.sendTelegramMessage.mock.calls.map(([{ chatId, text }]) => [chatId, text]);
    expect(texts).toEqual([
      [String(ADMIN), '✅ Источник Click найден: бот «CLICKUZ» (@clickuzbot).\n📥 Его платежи из группы «Оплаты» теперь считаются для клуба Square.\n⚠️ Если это не тот бот, уберите его из группы и напишите в ней /start square и другое слово из имени нужного.'],
      // Another group's, waiting since an earlier message: its title is not known here.
      [String(ADMIN), '✅ Источник Click найден: бот «CLICKUZ».\n📥 Его платежи теперь считаются.\n⚠️ Если это не тот бот, уберите его из группы и напишите в ней /start, клуб и другое слово из имени нужного.'],
    ]);
    expect(rpcCalls.filter(({ name }) => name === 'payments_bot_release_service_notice').map(({ args }) => args)).toEqual([{ p_service_id: 700, p_chat_id: -6 }]);
  });

  it('claims no notice without an admin, and still saves', async () => {
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', 'oops');
    const { rpcCalls } = database();
    expect((await call(update({ text: CLICK_MESSAGE }))).status).toBe(200);
    expect(rpcCalls.map(({ name }) => name)).toEqual(['payments_bot_save']);
  });
});
