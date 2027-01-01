import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentDayMessageRow } from '../repositories/paymentDays';

const mocks = vi.hoisted(() => ({ sendTelegramMessage: vi.fn(), createServiceClient: vi.fn() }));
vi.mock('./sendDailyFinanceReport', async () => {
  const actual = await vi.importActual<typeof import('./sendDailyFinanceReport')>('./sendDailyFinanceReport');
  return { ...actual, sendTelegramMessage: mocks.sendTelegramMessage };
});
vi.mock('../supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { fakeSupabase } from './ownerBot/__tests__/fakeSupabase';
import { deliverPaymentDayMessages, expirePaymentDayMessages, queueLatePaymentDays, sendWaitingPaymentDayMessages } from './paymentDayDelivery';
import { TelegramSendError } from './sendDailyFinanceReport';

const SQUARE = 'club-square';
const ALGORITM = 'club-algoritm';
const DAY = '2026-12-25';
const SERVICES = [{ name: 'Click', count: 1, total: 400_000 }];
const FROM = '2026-12-25T01:00:00.000Z';
const UNTIL = '2026-12-25T18:40:00.000Z';
/** The day's cutoff. */
const CUTOFF = '2026-12-26T01:00:00.000Z';

const message = (id: number, over: Partial<PaymentDayMessageRow> = {}): PaymentDayMessageRow => ({
  id, club_id: SQUARE, date: DAY, kind: 'count', services: SERVICES, counted_from: FROM, counted_until: UNTIL, terminal: null, created_at: UNTIL,
  settled_at: null, outcome: null, baseline: false, ...over,
});
const payment = (amount: number, paidAt: string, clubId = SQUARE): Record<string, unknown> => ({ club_id: clubId, source: 'Click', paid_at: paidAt, amount, telegram_chat_id: -1, service_number: null });

/** The outbox of migration 240 in memory: one row at a time per club, in order, and settled rows are history. */
function database(rows: PaymentDayMessageRow[], { payments = [payment(400_000, '2026-12-25T10:00:00.000Z')], entries = [DAY], closedAt = UNTIL as string | null, terminal = {}, failTables = [] as string[] } = {}) {
  const claimed = new Set<number>();
  const find = (id: unknown) => rows.find((row) => row.id === id) as PaymentDayMessageRow;
  const done = { data: null, error: null };
  const { supabase, rpcCalls } = fakeSupabase({
    tables: {
      payment_day_messages: rows as unknown as Array<Record<string, unknown>>,
      clubs: [SQUARE, ALGORITM].map((id) => ({ id, business_day_start_hour: 6 })),
      payment_groups: [SQUARE, ALGORITM].map((club_id) => ({ club_id, source: 'Click', service_id: 700 })),
      monitored_payments: payments,
      daily_cash_entries: entries.map((date) => ({ club_id: SQUARE, date, created_at: closedAt, ...terminal })),
    },
    failTables,
    rpc: {
      get_held_online_payments: () => ({ data: [], error: null }),
      claim_payment_day_message: ({ p_club_id: clubId }) => {
        const open = rows.filter((row) => row.club_id === clubId && row.settled_at === null);
        const row = open.some(({ id }) => claimed.has(id)) ? undefined : open[0];
        if (row) claimed.add(row.id);
        return { data: row ? [{ ...row }] : [], error: null };
      },
      settle_payment_day_message: ({ p_id: id, p_outcome: outcome, p_services: services, p_baseline: baseline, p_counted_from: from, p_counted_until: until }) => {
        const row = find(id);
        Object.assign(row, { settled_at: UNTIL, outcome, services, baseline, counted_from: from ?? row.counted_from, counted_until: until ?? row.counted_until });
        return done;
      },
      release_payment_day_message: ({ p_id: id }) => { claimed.delete(id as number); return done; },
      queue_late_payment_day: () => done,
      expire_payment_day_messages: () => done,
    },
  });
  return { supabase, rpcCalls };
}
const sent = () => mocks.sendTelegramMessage.mock.calls.map(([{ chatId, text }]) => [chatId, (text as string).split('\n')[0]]);
const outcomes = (rows: PaymentDayMessageRow[]) => rows.map(({ outcome }) => outcome);
const refused = new TelegramSendError('chat not found', [], false);
const busy = new TelegramSendError('too many requests', [], true);
const unknown = new TelegramSendError('timed out', [], true, true);

beforeEach(() => {
  mocks.sendTelegramMessage.mockReset().mockResolvedValue({});
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_PIXEL_CLUB_ID', SQUARE);
  vi.stubEnv('TELEGRAM_PIXEL_CHAT_ID', '-1');
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', ALGORITM);
  vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-2');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('deliverPaymentDayMessages', () => {
  it('sends each club\'s messages to that club\'s group', async () => {
    const rows = [message(1), message(2, { club_id: ALGORITM }), message(3, { kind: 'save', terminal: 450_000 })];
    const { supabase } = database(rows);
    expect(await deliverPaymentDayMessages(supabase, SQUARE)).toEqual({ sent: 2 });
    expect(sent()).toEqual([['-1', '💳 Онлайн-оплаты за 25 декабря'], ['-1', '📅 25 декабря']]);
    await deliverPaymentDayMessages(supabase, ALGORITM);
    expect(sent()[2]).toEqual(['-2', '💳 Онлайн-оплаты за 25 декабря']);
    expect(outcomes(rows)).toEqual(['sent', 'sent', 'sent']);
  });

  it('reads the saved Terminal of the row\'s own club and date, and says when it has no report (265)', async () => {
    const rows = [message(1, { kind: 'save', services: null, counted_until: null, terminal: 0 })];
    const { supabase } = database(rows, { terminal: { terminal_income: 0, terminal_kind: 'missing' } });
    await deliverPaymentDayMessages(supabase, SQUARE, { now: () => Date.parse('2026-12-25T20:00:00Z') });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toContain('⚠️ Терминал: 0, нет отчёта. Отправьте фото с подписью /terminal 25.12.2026');
  });

  it('makes one message of two taps with the same totals, also when two senders run at once', async () => {
    const rows = [message(1), message(2)];
    const { supabase } = database(rows);
    await Promise.all([deliverPaymentDayMessages(supabase, SQUARE), deliverPaymentDayMessages(supabase, SQUARE)]);
    expect(sent()).toHaveLength(1);
    expect(outcomes(rows)).toEqual(['sent', 'silent']);
  });

  it('totals a hand-typed save up to the moment it was saved', async () => {
    const { supabase } = database([message(1, { kind: 'save', services: null, counted_until: null, terminal: 500_000 })], {
      payments: [payment(400_000, '2026-12-25T10:00:00.000Z'), payment(7, '2026-12-25T18:40:00.000Z'), payment(9_000, '2026-12-25T10:00:00.000Z', ALGORITM)],
    });
    await deliverPaymentDayMessages(supabase, SQUARE, { now: () => Date.parse('2026-12-25T20:00:00Z') });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe([
      '💳 Онлайн-оплаты за 25 декабря', '🔵 Click: 400 000 UZS (1 платёж)', '💰 Всего: 400 000 UZS (1 платёж)', '🕓 С 06:00 до 23:40',
      '🏧 Терминал в кассе: 500 000 UZS', '⚖️ Терминал − онлайн: +100 000 UZS',
    ].join('\n'));
  });

  it('keeps a message that was certainly not sent, and the ones after it, for the next call', async () => {
    const rows = [message(1), message(2, { kind: 'save', terminal: 1 })];
    const { supabase } = database(rows);
    mocks.sendTelegramMessage.mockRejectedValueOnce(busy);
    expect(await deliverPaymentDayMessages(supabase, SQUARE)).toEqual({ sent: 0 });
    expect(outcomes(rows)).toEqual([null, null]);
    expect(await deliverPaymentDayMessages(supabase, SQUARE)).toEqual({ sent: 2 });
  });

  it('never sends again one whose fate is unknown, and takes the group to have it', async () => {
    const rows = [message(1), message(2)];
    const { supabase } = database(rows);
    mocks.sendTelegramMessage.mockRejectedValueOnce(unknown);
    await deliverPaymentDayMessages(supabase, SQUARE);
    await deliverPaymentDayMessages(supabase, SQUARE);
    expect(sent()).toHaveLength(1);
    expect(outcomes(rows)).toEqual(['failed', 'silent']);
  });

  it('gives the whole with the next one when Telegram refused it', async () => {
    const rows = [message(1), message(2)];
    const { supabase } = database(rows);
    mocks.sendTelegramMessage.mockRejectedValueOnce(refused);
    await deliverPaymentDayMessages(supabase, SQUARE);
    await deliverPaymentDayMessages(supabase, SQUARE);
    expect(outcomes(rows)).toEqual(['failed', 'sent']);
  });

  it('gives a row back when its totals cannot be read, and says nothing', async () => {
    const rows = [message(1, { kind: 'save', services: null, counted_until: null, terminal: 1 })];
    const { supabase } = database(rows, { failTables: ['monitored_payments'] });
    await deliverPaymentDayMessages(supabase, SQUARE);
    expect(sent()).toEqual([]);
    expect(outcomes(rows)).toEqual([null]);
    await deliverPaymentDayMessages(database(rows).supabase, SQUARE);
    expect(sent()).toHaveLength(1);
  });

  it('claims nothing without a group, a bot or time, and never throws', async () => {
    const { supabase, rpcCalls } = database([message(1)]);
    await deliverPaymentDayMessages(supabase, 'club-without-a-group');
    await deliverPaymentDayMessages(supabase, SQUARE, { deadlineAt: 5, now: () => 5 });
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
    await deliverPaymentDayMessages(supabase, SQUARE);
    expect(rpcCalls).toEqual([]);
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
    // A database before 240, a client that fails, and one that cannot be made.
    expect(await deliverPaymentDayMessages(fakeSupabase().supabase, SQUARE)).toEqual({ sent: 0 });
    const broken = { rpc: () => { throw new Error('down'); } } as unknown as SupabaseClient;
    expect(await deliverPaymentDayMessages(broken, SQUARE)).toEqual({ sent: 0 });
    await expirePaymentDayMessages(broken);
    mocks.createServiceClient.mockImplementationOnce(() => { throw new Error('Missing Supabase service environment variables'); });
    await sendWaitingPaymentDayMessages(SQUARE, 5);
  });
});

describe('queueLatePaymentDays', () => {
  // 08:00 on the 26th: the 25th is over.
  const MORNING = new Date('2026-12-26T03:00:00Z');
  const toldRow = (over: Partial<PaymentDayMessageRow> = {}) => message(1, { settled_at: UNTIL, outcome: 'sent', baseline: true, ...over });
  const LATE = [payment(400_000, '2026-12-25T10:00:00.000Z'), payment(50_000, '2026-12-25T18:00:00.000Z')];
  const queued = async (rows: PaymentDayMessageRow[], options: Parameters<typeof database>[1] = { payments: LATE }, now = MORNING) => {
    const { supabase, rpcCalls } = database(rows, options);
    await queueLatePaymentDays(supabase, SQUARE, now);
    return rpcCalls.filter(({ name }) => name === 'queue_late_payment_day').map(({ args }) => args);
  };

  it('asks for an ended, saved day whose payments changed since the group was told', async () => {
    expect(await queued([toldRow()])).toEqual([{ p_club_id: SQUARE, p_date: DAY }]);
  });

  it('leaves alone a day that is running, has nothing new, is not saved, was never told, or has a message waiting', async () => {
    expect(await queued([toldRow()], { payments: LATE }, new Date('2026-12-25T21:30:00Z'))).toEqual([]);
    expect(await queued([toldRow()], {})).toEqual([]);
    expect(await queued([toldRow()], { payments: LATE, entries: [] })).toEqual([]);
    expect(await queued([toldRow({ baseline: false })])).toEqual([]);
    expect(await queued([toldRow(), message(2)])).toEqual([]);
    expect(await queued([toldRow({ club_id: ALGORITM })])).toEqual([]);
  });

  it('says nothing because a boundary moved: the day\'s own, or the one before it', async () => {
    // Told up to 23:40; since then the day's end became its cutoff, or 09:00, with a payment made at 02:00.
    const night = [payment(400_000, '2026-12-25T10:00:00.000Z'), payment(50_000, '2026-12-25T21:00:00.000Z')];
    for (const closedAt of [null, CUTOFF, '2026-12-26T04:00:00.000Z']) expect(await queued([toldRow()], { payments: night, closedAt })).toEqual([]);
    // Told from 06:00; the day before it was closed at 11:00 after that, and has the payment made at 10:00.
    const { supabase, rpcCalls } = database([toldRow()], { payments: [payment(400_000, '2026-12-25T05:00:00.000Z')] });
    await queueLatePaymentDays(supabase, SQUARE, MORNING);
    expect(rpcCalls).toEqual([]);
  });

  it('says nothing of payments that were imported since, and still tells a late one', async () => {
    const imported = { ...payment(30_000, '2026-12-25T09:00:00.000Z'), imported_at: '2026-12-26T02:30:00.000Z' };
    const before = [payment(400_000, '2026-12-25T10:00:00.000Z'), imported];
    expect(await queued([toldRow()], { payments: before })).toEqual([]);
    const rows = [toldRow()];
    expect(await queued(rows, { payments: [...before, payment(50_000, '2026-12-25T18:00:00.000Z')] })).toHaveLength(1);
    // The late message gives the day as it is, and only the late payment as new.
    rows.push(message(2, { kind: 'late', services: null, counted_until: null, created_at: '2026-12-26T03:00:00.000Z' }));
    await deliverPaymentDayMessages(database(rows, { payments: [...before, payment(50_000, '2026-12-25T18:00:00.000Z')] }).supabase, SQUARE, { now: () => MORNING.getTime() });
    const [[{ text }]] = mocks.sendTelegramMessage.mock.calls;
    expect(text).toContain('🔵 Click: 480 000 UZS (3 платежа)');
    expect(text).toContain('➕ Click: 50 000 UZS (1 платёж)');
    // What was imported before the group was told is in what it knows from then on.
    expect(await queued(rows, { payments: [...before, payment(50_000, '2026-12-25T18:00:00.000Z')] })).toEqual([]);
    // Imported a moment before a message was made: less than told is no news either.
    const known = [{ name: 'Click', count: 2, total: 430_000 }];
    const race = [toldRow({ services: known, created_at: '2026-12-26T02:31:00.000Z' }), message(2, { kind: 'late', services: null, counted_until: null, created_at: '2026-12-26T03:00:00.000Z' })];
    mocks.sendTelegramMessage.mockClear();
    await deliverPaymentDayMessages(database(race, { payments: before }).supabase, SQUARE, { now: () => MORNING.getTime() });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(outcomes(race)).toEqual(['sent', 'silent']);
  });

  it('is told once, with what was added', async () => {
    const rows = [toldRow(), message(2, { kind: 'late', services: null, counted_until: null })];
    const { supabase } = database(rows, { payments: LATE });
    await deliverPaymentDayMessages(supabase, SQUARE, { now: () => MORNING.getTime() });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toContain('🔄 Обновление\n💳 Онлайн-оплаты за 25 декабря\n🔵 Click: 450 000 UZS (2 платежа)');
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toContain('➕ Click: 50 000 UZS (1 платёж)');
    expect(await queued(rows)).toEqual([]);
  });

  it('is not asked for again every hour with the totals that Telegram refused for good', async () => {
    const rows = [toldRow(), message(2, { kind: 'late', services: null, counted_until: null })];
    mocks.sendTelegramMessage.mockRejectedValueOnce(refused);
    await deliverPaymentDayMessages(database(rows, { payments: LATE }).supabase, SQUARE, { now: () => MORNING.getTime() });
    expect(outcomes(rows)).toEqual(['sent', 'failed']);
    expect(await queued(rows)).toEqual([]);
    // One more payment: worth another try.
    expect(await queued(rows, { payments: [...LATE, payment(1_000, '2026-12-25T18:30:00.000Z')] })).toHaveLength(1);
  });

  it('never throws', async () => {
    await expect(queued([toldRow()], { payments: LATE, failTables: ['monitored_payments'] })).resolves.toEqual([]);
  });
});
