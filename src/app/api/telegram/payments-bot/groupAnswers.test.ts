import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), sendTelegramMessage: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>(),
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { WRONG_WORDS } from '@/lib/telegram/__tests__/wrongUpdates';
import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { CLICK_MESSAGE } from '@/lib/telegram/paymentsBot/__tests__/messages';
import { memberAnswer, stubReactions } from '@/lib/telegram/paymentsBot/__tests__/reactions';
import { TELEGRAM_MESSAGE_MAX_LENGTH, TelegramSendError } from '@/lib/telegram/sendDailyFinanceReport';
import { POST } from './route';

/** `/payments` answered in the group itself: in a payment group and in a club's own group, to their administrators only. */

const SECRET = 'test-payments-secret_0123456789';
const TOKEN = 'payments-token';
const OWNER = 42;
const MANAGER = 50;
const CLICK_GROUP = -100_500;
const PAYME_GROUP = -100_501;
const SQUARE_GROUP = -1;
const ALGORITM_GROUP = -2;
const STAFF_GROUP = -3;
const OWNERS_GROUP = -4;
const MESSAGE = 77;
const GROUP_BOT = { id: 1_087_968_824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' };

const write = (chatId: number, text: string, over: Record<string, unknown> = {}, field = 'message') => ({
  update_id: 1, [field]: { message_id: MESSAGE, chat: { id: chatId, type: 'supergroup', title: 'Группа' }, from: { id: MANAGER, is_bot: false }, text, ...over },
});
const anonymous = (chatId: number) => ({ from: GROUP_BOT, sender_chat: { id: chatId, type: 'supergroup' } });
const PAYMENT = write(CLICK_GROUP, CLICK_MESSAGE, { message_id: 78, from: { id: 700, is_bot: true, first_name: 'CLICKUZ' } });
const paid = (club: string, source: string, at: string, amount: number, number: number | null = null) => (
  { club_id: club, source, paid_at: at, amount, telegram_chat_id: CLICK_GROUP, service_number: number }
);
const yes: RpcAnswer = () => ({ data: true, error: null });
const down: RpcAnswer = () => ({ data: null, error: { message: 'Failing row contains (Klientov)', code: '57P01' } });

const TABLES = {
  owner_telegram_links: [{ telegram_user_id: OWNER, user_id: 'u' }],
  clubs: [{ id: 'sq', name: 'Pixel Gaming', business_day_start_hour: 6 }, { id: 'al', name: 'Pixel Gaming', business_day_start_hour: 6 }],
  club_showcases: [{ club_id: 'sq', translations: { branch: { ru: 'Square' } } }, { club_id: 'al', translations: { branch: { ru: 'Algoritm' } } }],
  payment_groups: [
    { telegram_chat_id: CLICK_GROUP, club_id: 'sq', source: 'Click', service_id: 700 },
    { telegram_chat_id: PAYME_GROUP, club_id: 'sq', source: 'Payme', service_id: 701 },
    { telegram_chat_id: -100_502, club_id: 'al', source: 'Click', service_id: 700 },
  ],
  // The 24th was closed at 23:40.
  daily_cash_entries: [{ club_id: 'sq', date: '2026-12-24', created_at: '2026-12-24T18:40:00Z', terminal_income: 123_456 }],
  monitored_payments: [
    // Two numbers of one service in one group: a warning only the owner gets.
    paid('sq', 'Click', '2026-12-01T10:00:00Z', 3_000, 1), paid('sq', 'Click', '2026-12-24T19:00:00Z', 470_000, 2), paid('sq', 'Click', '2026-12-25T10:00:00Z', 30_000, 1),
    paid('sq', 'Payme', '2026-12-25T11:00:00Z', 146_000), paid('al', 'Click', '2026-12-25T10:00:00Z', 777_000),
  ],
  payment_message_flags: [{ club_id: 'sq', paid_at: null, received_at: '2026-12-25T10:00:00Z' }],
};

function database({ tables = {}, rpc = {}, failTables = [] }: { tables?: Partial<Record<keyof typeof TABLES, Array<Record<string, unknown>>>>; rpc?: Record<string, RpcAnswer>; failTables?: string[] } = {}) {
  const fake = fakeSupabase({
    failTables,
    tables: { ...TABLES, ...tables },
    rpc: {
      payments_bot_save: () => ({ data: 'saved', error: null }),
      payments_bot_claim_service_notices: () => ({ data: [], error: null }),
      payments_bot_claim_group_reply: yes,
      owner_bot_owner_clubs: () => ({ data: [{ id: 'sq', name: 'Pixel Gaming' }, { id: 'al', name: 'Pixel Gaming' }], error: null }),
      get_held_online_payments: () => ({ data: [{ service_id: 800, name: 'Uzum', payment_count: 1, total: 55_000 }], error: null }),
      ...rpc,
    },
  });
  mocks.createServiceClient.mockReturnValue(fake.supabase);
  const count = (wanted: string) => fake.rpcCalls.filter(({ name }) => name === wanted).length;
  return { ...fake, saves: () => count('payments_bot_save'), claims: () => count('payments_bot_claim_group_reply') };
}

const call = async (body: unknown) => (await POST(new Request('https://example.test/api/telegram/payments-bot', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify(body),
}))).status;
/** What was sent since the last look, per chat. */
function sent(): Array<[chatId: number, text: string]> {
  const all = mocks.sendTelegramMessage.mock.calls.map(([{ chatId, botToken, text, replyToMessageId }]): [number, string] => {
    // In a group always below the command.
    expect([botToken, replyToMessageId]).toEqual([TOKEN, Number(chatId) < 0 ? MESSAGE : undefined]);
    return [Number(chatId), text];
  });
  mocks.sendTelegramMessage.mockClear();
  return all;
}
/** The one answer in the group, and nothing anywhere else. */
async function ask(chatId: number, text = '/payments', over: Record<string, unknown> = {}): Promise<string> {
  expect(await call(write(chatId, text, over))).toBe(200);
  const answers = sent();
  expect(answers.map(([chat]) => chat), text).toEqual([chatId]);
  return answers[0][1];
}

let telegram: ReturnType<typeof stubReactions>;
let logged: string[];
beforeEach(() => {
  // 20:00 on 25 December in Tashkent.
  vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z'), toFake: ['Date'] });
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true, result: { message_id: 1 } });
  telegram = stubReactions(TOKEN);
  telegram.member.mockImplementation(async (_chat, user) => memberAnswer(user === OWNER ? 'creator' : user === MANAGER ? 'administrator' : 'member'));
  for (const [name, value] of Object.entries({
    PAYMENTS_BOT_WEBHOOK_SECRET: SECRET, PAYMENTS_ADMIN_USER_ID: String(OWNER), PAYMENTS_BOT_TOKEN: TOKEN,
    PIXEL_CLUB_ID: 'sq', PIXEL_CHAT_ID: String(SQUARE_GROUP), PIXEL_STAFF_CHAT_ID: String(STAFF_GROUP), PIXEL_OWNER_CHAT_ID: String(OWNERS_GROUP),
    MAIN_CLUB_ID: 'al', MAIN_CHAT_ID: String(ALGORITM_GROUP), MAIN_STAFF_CHAT_ID: String(STAFF_GROUP), MAIN_OWNER_CHAT_ID: '',
  })) vi.stubEnv(`TELEGRAM_${name}`, value);
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/payments in a payment group', () => {
  it('has only the group\'s own source in its own club: number, total and moments', async () => {
    const fake = database();
    expect(await ask(CLICK_GROUP)).toBe([
      '📲 Онлайн-оплаты · 25 декабря 2026',
      '',
      '🏢 Square',
      '🔵 Click: 500 000 UZS (2 платежа)',
      '🕓 С 23:40, 24 декабря, до этой минуты',
    ].join('\n'));
    expect(await ask(PAYME_GROUP)).toContain('🏢 Square\n🔵 Payme: 146 000 UZS (1 платёж)\n🕓');
    // The database is asked for nothing it must not show, and never about another club.
    expect(fake.rpcCalls.map(({ name }) => name)).toEqual(['payments_bot_claim_group_reply', 'payments_bot_claim_group_reply']);
    expect(fake.reads.every(({ filters }) => [filters.club_id, filters.id].every((id) => id === undefined || id === 'sq'))).toBe(true);
    expect(logged).toEqual([]);
  });

  it('answers for a day or a period, both ends included, without the days or how they were closed', async () => {
    database();
    expect(await ask(CLICK_GROUP, '/payments@Hoggish_Hisobchi_Bot 01.12-25.12')).toBe([
      '📲 Онлайн-оплаты · 1 – 25 декабря 2026', '', '🏢 Square', '🔵 Click: 503 000 UZS (3 платежа)', '🕓 С 06:00, 1 декабря, до этой минуты',
    ].join('\n'));
    expect(await ask(CLICK_GROUP, '/payments 24.12-25.12')).toBe([
      '📲 Онлайн-оплаты · 24 – 25 декабря 2026', '', '🏢 Square', '🔵 Click: 500 000 UZS (2 платежа)', '🕓 С 06:00, 24 декабря, до этой минуты',
    ].join('\n'));
    expect(await ask(CLICK_GROUP, '/payments вчера')).toContain('🔵 Click: нет данных\n🕓 С 06:00, 24 декабря, до 23:40, 24 декабря');
    // Its own names may be said.
    for (const words of ['click', 'square', 'сегодня square click']) expect(await ask(CLICK_GROUP, `/payments ${words}`)).toContain('🔵 Click: 500 000 UZS (2 платежа)');
  });

  it('has no other source, club, sum, held payment, flag, service number, Terminal or closing in any answer', async () => {
    database();
    for (const words of ['', ' вчера', ' 01.12-25.12', ' 20.12-25.12', ' декабрь', ' 2 месяца', ' 26.12', ' payme', ' algoritm', ' square payme', ' click algoritm 24.12', ' bunker']) {
      const text = await ask(CLICK_GROUP, `/payments${words}`);
      expect(text, words).not.toMatch(/Payme(?!nts)|Algoritm|146 000|646 000|649 000|777 000|55 000|123 456|Uzum|Всего|проверк|⚠️|номера|закры|доход/i);
    }
  });

  it('answers a club, source or word that is not the group\'s own with the same short help about periods', async () => {
    database();
    const help = await ask(CLICK_GROUP, '/payments bunker');
    expect(help).toBe([
      '❓ Не понял. Здесь можно спросить о дне или периоде.',
      '📲 Сегодня: /payments',
      '📅 День: /payments вчера, /payments 02.12',
      '🗓 Период: /payments 01.12-25.12, /payments декабрь, /payments 2 месяца',
    ].join('\n'));
    for (const words of ['payme', 'algoritm', 'payme 25.12', 'square algoritm', ...Object.values(WRONG_WORDS)]) expect(await ask(CLICK_GROUP, `/payments ${words}`)).toBe(help);
    expect(await ask(CLICK_GROUP, '/payments 32.12')).toMatch(/^❓ Такой даты нет\. /);
    expect(await ask(CLICK_GROUP, '/payments 27.12.2026')).toMatch(/^❓ Это ещё не наступило\. /);
    expect(logged).toEqual([]);
  });

  it('says "no data" while the group waits for its service, never 0 and never the others\' payments', async () => {
    database({ tables: { payment_groups: [{ telegram_chat_id: CLICK_GROUP, club_id: 'sq', source: 'Beepul', service_id: null }, ...TABLES.payment_groups.slice(1)] } });
    expect(await ask(CLICK_GROUP)).toContain('🏢 Square\n🔵 Beepul: нет данных\n🕓');
  });

  it('gives the owner the group\'s answer there, and the full one with 👍 in private', async () => {
    database();
    expect(await call(write(CLICK_GROUP, '/payments', { from: { id: OWNER, is_bot: false } }))).toBe(200);
    const answers = sent();
    expect(answers.map(([chat]) => chat).sort((a, b) => a - b)).toEqual([CLICK_GROUP, OWNER, OWNER, OWNER, OWNER]);
    expect(answers.find(([chat]) => chat === CLICK_GROUP)![1]).toBe(await ask(CLICK_GROUP));
    expect(answers.filter(([chat]) => chat === OWNER).map(([, text]) => text).join()).toContain('🧮 Все клубы (2)');
    expect(telegram.taken()).toEqual([[CLICK_GROUP, MESSAGE, '👍']]);
  });

  it('the owner\'s two answers do not depend on each other', async () => {
    const owner = write(CLICK_GROUP, '/payments square', { from: { id: OWNER, is_bot: false } });
    const refused = new TelegramSendError('Forbidden', [], false);
    for (const [failing, reaction] of [[CLICK_GROUP, '👍'], [OWNER, '👎']] as const) {
      const fake = database();
      mocks.sendTelegramMessage.mockImplementation(async ({ chatId }) => { if (Number(chatId) === failing) throw refused; });
      expect(await call(owner)).toBe(200);
      expect(sent()).toHaveLength(2);
      expect(telegram.taken()).toEqual([[CLICK_GROUP, MESSAGE, reaction]]);
      expect(await call(PAYMENT)).toBe(200);
      expect(fake.saves()).toBe(1);
    }
    mocks.sendTelegramMessage.mockReset().mockResolvedValue({ ok: true });
    // A limit is the group's, not the private chat's.
    database({ rpc: { payments_bot_claim_group_reply: () => ({ data: false, error: null }) } });
    expect(await call(owner)).toBe(200);
    expect(sent().map(([chat]) => chat)).toEqual([OWNER]);
  });
});

describe('/payments in a club\'s own group', () => {
  it('has every source of that club and their sum since the last close', async () => {
    const fake = database();
    expect(await ask(SQUARE_GROUP)).toBe([
      '📲 Онлайн-оплаты · 25 декабря 2026',
      '',
      '🏢 Square',
      '💰 Всего: 646 000 UZS (3 платежа)',
      '🔵 Click: 500 000 UZS (2 платежа)',
      '🟢 Payme: 146 000 UZS (1 платёж)',
      '🕓 С 23:40, 24 декабря, до этой минуты',
      '',
      'ℹ️ Для сверки, в доход не входит',
    ].join('\n'));
    expect(fake.reads.every(({ filters }) => [filters.club_id, filters.id].every((id) => id === undefined || id === 'sq'))).toBe(true);
    expect(await ask(ALGORITM_GROUP)).toContain('🏢 Algoritm\n💰 Всего: 777 000 UZS (1 платёж)\n🔵 Click: 777 000 UZS (1 платёж)\n🕓 С 06:00, 25 декабря, до этой минуты');
  });

  it('answers for a period by the closings, a short one day by day', async () => {
    database();
    expect(await ask(SQUARE_GROUP, '/payments 01.12-25.12')).toContain('💰 Всего: 649 000 UZS (4 платежа)\n🔵 Click: 503 000 UZS (3 платежа)\n🟢 Payme: 146 000 UZS (1 платёж), данные с 25 декабря\n🕓 С 06:00, 1 декабря, до этой минуты');
    expect(await ask(SQUARE_GROUP, '/payments 24.12-25.12')).toContain('📅 24 декабря: нет данных\n📅 25 декабря: 646 000 UZS (3 платежа)');
    expect(await ask(SQUARE_GROUP, '/payments payme')).toContain('💰 Всего: 146 000 UZS (1 платёж)\n🔵 Payme');
  });

  it('has no other club, held payment, flag, service number or Terminal in any answer', async () => {
    database();
    for (const words of ['', ' вчера', ' 01.12-25.12', ' 20.12-25.12', ' 2 месяца', ' algoritm', ' algoritm click', ' bunker', ' 32.12']) {
      const text = await ask(SQUARE_GROUP, `/payments${words}`);
      expect(text, words).not.toMatch(/Algoritm|777 000|55 000|123 456|Uzum|проверк|⚠️|номера/i);
      for (const line of text.split('\n').filter(Boolean)) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
      expect(text.length).toBeLessThanOrEqual(TELEGRAM_MESSAGE_MAX_LENGTH);
    }
    expect(await ask(SQUARE_GROUP, '/payments algoritm')).toMatch(/^❓ Не понял\. /);
  });

  it('says that no payment groups are linked, never 0', async () => {
    database({ tables: { payment_groups: TABLES.payment_groups.slice(2), monitored_payments: [] } });
    for (const words of ['', ' click', ' 01.12-25.12']) expect(await ask(SQUARE_GROUP, `/payments${words}`)).toBe('🔗 Square: группы платежей ещё не привязаны, показывать пока нечего.');
    // Linked, and nothing came yet.
    expect(await ask(ALGORITM_GROUP)).toContain('📭 Нет данных\n🔵 Click: нет данных');
  });

  it('gives the owner that answer too, and nothing in private', async () => {
    database();
    expect(await ask(SQUARE_GROUP, '/payments', { from: { id: OWNER, is_bot: false } })).toContain('🏢 Square');
    expect(telegram.taken()).toEqual([]);
  });

  it('drops everything else unread: payments, people, moves, in the staff and owners\' groups too', async () => {
    const fake = database();
    for (const chat of [SQUARE_GROUP, ALGORITM_GROUP, STAFF_GROUP, OWNERS_GROUP]) {
      const bot = { from: { id: 700, is_bot: true, first_name: 'CLICKUZ' } };
      for (const body of [
        write(chat, CLICK_MESSAGE, bot), write(chat, CLICK_MESSAGE, { ...bot, edit_date: 5 }, 'edited_message'), write(chat, 'что-то непонятное', bot),
        write(chat, '/payments', bot), write(chat, CLICK_MESSAGE), write(chat, '/help'), write(chat, '/start square click'), write(chat, 'Сколько Click?', anonymous(chat)),
        write(chat, '', { text: undefined, migrate_to_chat_id: -9 }), write(-9, '', { text: undefined, migrate_from_chat_id: chat }),
      ]) expect(await call(body)).toBe(200);
    }
    for (const chat of [STAFF_GROUP, OWNERS_GROUP]) expect(await call(write(chat, '/payments', { from: { id: OWNER, is_bot: false } }))).toBe(200);
    expect([fake.reads, fake.rpcCalls, sent(), telegram.taken(), telegram.member.mock.calls, logged]).toEqual([[], [], [], [], [], []]);
  });

  it('is silent when one chat is set for two clubs, and logs that without the chat', async () => {
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', String(SQUARE_GROUP));
    const fake = database();
    expect(await call(write(SQUARE_GROUP, '/payments'))).toBe(200);
    expect([fake.reads, fake.rpcCalls, sent()]).toEqual([[], [], []]);
    expect(logged).toEqual(['[telegram/payments-bot] /payments not answered: the group is not set up for exactly one club']);
  });

  it('is never linked as a payment group: 👎 and the reason in private', async () => {
    const fake = database();
    const reason = async (chat: number) => {
      expect(await call(write(chat, '/start square click', { from: { id: OWNER, is_bot: false } }))).toBe(200);
      expect(telegram.taken()).toEqual([[chat, MESSAGE, '👎']]);
      const [[to, text], ...more] = sent();
      expect([to, more]).toEqual([OWNER, []]);
      return text;
    };
    expect(await reason(SQUARE_GROUP)).toBe([
      '🚫 Группа «Группа»: ничего не изменено, это группа клуба, а не группа платежей.',
      '🔗 /start нужен только в группах, куда пишут платёжные сервисы.',
      '📲 Здесь привязывать ничего не нужно: администраторы группы пишут /payments.',
    ].join('\n'));
    expect(await reason(STAFF_GROUP)).not.toContain('/payments');
    expect([fake.reads, fake.rpcCalls]).toEqual([[], []]);
  });
});

describe.each([['a payment group', CLICK_GROUP], ['a club\'s own group', SQUARE_GROUP]])('who is answered in %s', (_name, chat) => {
  it('any administrator, asked of Telegram each time, and an anonymous one', async () => {
    database();
    for (const status of ['creator', 'administrator']) {
      telegram.member.mockResolvedValueOnce(memberAnswer(status));
      expect(await ask(chat, '/payments', { from: { id: 51, is_bot: false } })).toContain('🏢 Square');
    }
    expect(telegram.member.mock.calls).toEqual([[chat, 51], [chat, 51]]);
    expect(await ask(chat, '/payments', anonymous(chat))).toContain('🏢 Square');
    expect(telegram.member).toHaveBeenCalledTimes(2);
    expect(telegram.taken()).toEqual([]);
  });

  it('nobody else, no bot, no forwarded, edited or other bot\'s command, and it uses up no answer', async () => {
    const fake = database();
    for (const status of ['member', 'restricted', 'left', 'kicked', null]) {
      telegram.member.mockResolvedValueOnce(memberAnswer(status));
      expect(await call(write(chat, '/payments'))).toBe(200);
    }
    for (const body of [
      write(chat, '/payments', { forward_origin: { type: 'user' } }), write(chat, '/payments', { edit_date: 5 }, 'edited_message'), write(chat, '/payments@other_bot'),
      write(chat, '/payments', { sender_chat: { id: -100_9, type: 'channel' } }), write(chat, '/payments', { via_bot: { id: 9, is_bot: true } }),
      write(chat, '/payments', { ...anonymous(chat), forward_origin: { type: 'chat' } }),
    ]) expect(await call(body)).toBe(200);
    expect([fake.claims(), sent(), logged]).toEqual([0, [], []]);
  });

  it('is silent when Telegram cannot say who is an administrator', async () => {
    const fake = database();
    for (const answer of [
      async () => Response.json({ ok: false, description: `Bad Request: ${TOKEN}` }, { status: 400 }), async () => { throw new Error(`down ${TOKEN}`); },
      async () => new Response('<html>'), async () => Response.json({ ok: true, result: 'administrator' }), async () => Response.json({ ok: true }),
    ]) {
      telegram.member.mockImplementationOnce(answer);
      expect(await call(write(chat, '/payments Klientov'))).toBe(200);
    }
    expect([fake.claims(), sent()]).toEqual([0, []]);
    expect(logged).toHaveLength(3);
    expect(logged.join()).not.toMatch(new RegExp(`${TOKEN}|Klientov|${chat}|${MANAGER}`));
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });

  it('silence beyond the limits, and while they cannot be counted, as before migration 242', async () => {
    for (const [claim, log] of [
      [() => ({ data: false, error: null }), []], [() => ({ data: null, error: null }), []], [down, ['57P01']],
      [() => ({ data: null, error: { message: 'no function', code: 'PGRST202' } }), ['PGRST202']],
    ] as Array<[RpcAnswer, string[]]>) {
      logged.length = 0;
      const fake = database({ rpc: { payments_bot_claim_group_reply: claim } });
      expect(await call(write(chat, '/payments'))).toBe(200);
      expect(sent()).toEqual([]);
      expect(logged).toEqual(log.map((code) => `[telegram/payments-bot] group not answered: ${code}`));
      expect(await call(PAYMENT)).toBe(200);
      expect(fake.saves()).toBe(1);
    }
  });

  it('counts the same question as one however it is written, and tells the database nothing of its words', async () => {
    const fake = database();
    const marks: unknown[] = [];
    for (const text of ['/payments', `/payments@hoggish_hisobchi_bot `, '/payments Klientov', '/payments  KLIENTOV', '/payments вчера']) {
      await call(write(chat, text));
      const { args } = fake.rpcCalls.filter(({ name }) => name === 'payments_bot_claim_group_reply').at(-1)!;
      expect(args).toEqual({ p_chat_id: chat, p_question: expect.stringMatching(/^[0-9a-f]{4}$/) });
      marks.push(args.p_question);
    }
    expect([marks[1], marks[3]]).toEqual([marks[0], marks[2]]);
    expect(new Set(marks).size).toBe(3);
  });

  it('asks to try again when the payments cannot be read, and never fails', async () => {
    const fake = database({ failTables: ['daily_cash_entries'] });
    expect(await ask(chat, '/payments 25.12')).toBe('⚠️ Square: не удалось прочитать онлайн-оплаты. Попробуйте /payments ещё раз через минуту.');
    // Not even the club's name.
    database({ failTables: ['clubs'] });
    expect(await call(write(chat, '/payments'))).toBe(200);
    expect(sent()).toEqual([]);
    mocks.createServiceClient.mockReturnValue(fake.supabase);
    mocks.sendTelegramMessage.mockRejectedValueOnce(new TelegramSendError('Forbidden: bot was kicked', [], false));
    expect(await call(write(chat, '/payments'))).toBe(200);
    sent();
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', '');
    expect(await call(write(chat, '/payments'))).toBe(200);
    expect(sent()).toEqual([]);
    expect(logged.join('\n')).toContain('[telegram/payments-bot] group not answered: Forbidden: bot was kicked');
    expect(await call(PAYMENT)).toBe(200);
    expect(fake.saves()).toBe(1);
  });
});
