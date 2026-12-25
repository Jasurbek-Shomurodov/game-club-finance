import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { countOnlinePayments, hasOnlinePayments, loadOnlinePayments, loadOnlinePaymentsUntil, loadUnlinkedOnlinePayments } from './onlinePayments';

const CLUB = 'club-1';
const OTHER = 'club-2';
const payment = (clubId: string, source: string, paidAt: string, amount: number) => (
  { club_id: clubId, source, paid_at: paidAt, amount, telegram_chat_id: -1, service_number: null }
);
const tables = {
  payment_groups: [
    { club_id: CLUB, source: 'Click', service_id: 700 },
    { club_id: CLUB, source: 'Payme', service_id: 701 },
    // Its bot has not posted yet.
    { club_id: CLUB, source: 'Beepul', service_id: null },
    { club_id: OTHER, source: 'Uzum', service_id: 702 },
  ],
  monitored_payments: [
    payment(CLUB, 'Click', '2026-11-30T20:00:00.000Z', 5),
    payment(CLUB, 'Click', '2026-12-25T00:59:59.000Z', 100),
    payment(CLUB, 'Click', '2026-12-25T01:00:00.000Z', 200),
    // Counted before the group got its present source.
    payment(CLUB, 'Old', '2026-12-25T10:00:00.000Z', 40),
    payment(OTHER, 'Click', '2026-12-25T10:00:00.000Z', 9_000),
  ],
  payment_message_flags: [
    { club_id: CLUB, paid_at: null, received_at: '2026-12-25T10:00:00.000Z' },
    { club_id: CLUB, paid_at: '2026-12-25T10:00:00.000Z', received_at: '2026-12-25T10:00:01.000Z' },
    { club_id: null, paid_at: null, received_at: '2026-12-25T10:00:00.000Z' },
  ],
};
const rpc = {
  get_held_online_payments: ({ p_club_id: clubId, p_from: from }: Record<string, unknown>) => ({
    // Nothing on the 24th.
    data: from === '2026-12-24T01:00:00.000Z' ? [] : [{ service_id: 800, name: 'New', payment_count: 1, total: clubId === null ? '70000.00' : 30 }],
    error: null,
  }),
};
const day = (date: string) => ({ from: date, to: date });
const options = { ranges: [day('2026-12-25'), day('2026-12-24'), { from: '2026-12-01', to: '2026-12-25' }], startHour: 6 };
const zero = { count: 0, total: 0 };

beforeEach(() => {
  vi.stubEnv('TELEGRAM_PIXEL_CLUB_ID', CLUB);
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', '');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('loadOnlinePayments', () => {
  it('totals each source over the club\'s business days, keeping a held service apart', async () => {
    const { supabase, reads, rpcCalls } = fakeSupabase({ tables, rpc });
    expect(await loadOnlinePayments(supabase, CLUB, options)).toEqual({
      services: [
        // The month starts at 06:00 on the 1st: the payment at 01:00 on 1 December is November's.
        { name: 'Click', totals: [{ count: 1, total: 200 }, { count: 1, total: 100 }, { count: 2, total: 300 }], firstDate: '2026-11-30', mixedNumbers: [] },
        { name: 'Payme', totals: [zero, zero, zero], firstDate: null, mixedNumbers: [] },
        { name: 'Old', totals: [{ count: 1, total: 40 }, zero, { count: 1, total: 40 }], firstDate: '2026-12-25', mixedNumbers: [] },
      ],
      unapproved: [{ name: 'New', totals: [{ count: 1, total: 30 }, zero, { count: 1, total: 30 }] }],
      flags: [2, 0, 2],
      // Nobody closed these days.
      closes: ['2026-12-26', '2026-12-25', '2026-12-26'].map((date) => ({ at: new Date(`${date}T01:00:00.000Z`), kind: 'open' })),
    });
    // Never another club's rows, nor an unlinked group's.
    expect(reads.every(({ filters }) => filters.club_id === CLUB)).toBe(true);
    expect(rpcCalls.map(({ args }) => args)).toEqual([
      { p_club_id: CLUB, p_from: '2026-12-25T01:00:00.000Z', p_to: '2026-12-26T01:00:00.000Z' },
      { p_club_id: CLUB, p_from: '2026-12-24T01:00:00.000Z', p_to: '2026-12-25T01:00:00.000Z' },
      { p_club_id: CLUB, p_from: '2026-12-01T01:00:00.000Z', p_to: '2026-12-26T01:00:00.000Z' },
    ]);
  });

  it('throws when any part cannot be read, so that no total is short', async () => {
    for (const table of ['payment_groups', 'monitored_payments', 'payment_message_flags', 'payment_day_counts', 'daily_cash_entries']) {
      await expect(loadOnlinePayments(fakeSupabase({ tables, rpc, failTables: [table] }).supabase, CLUB, options)).rejects.toMatchObject({ message: `${table} unavailable` });
    }
    // A database before 238.
    await expect(loadOnlinePayments(fakeSupabase({ tables }).supabase, CLUB, options)).rejects.toMatchObject({ code: 'PGRST202' });
  });
});

describe('loadUnlinkedOnlinePayments', () => {
  it('reads the groups without a club for a report target only', async () => {
    const { supabase, reads } = fakeSupabase({ tables, rpc });
    const unlinked = await loadUnlinkedOnlinePayments(supabase, [OTHER, CLUB], options);
    expect(unlinked).toMatchObject({ services: [], unapproved: [{ name: 'New', totals: [{ count: 1, total: 70_000 }, zero, { count: 1 }] }], flags: [1, 0, 1] });
    expect(hasOnlinePayments(unlinked)).toBe(true);
    expect(reads.every(({ filters }) => filters.club_id === null)).toBe(true);

    const other = fakeSupabase({ tables, rpc });
    expect(await loadUnlinkedOnlinePayments(other.supabase, [OTHER], options)).toBeNull();
    expect([other.reads, other.rpcCalls]).toEqual([[], []]);
    expect(hasOnlinePayments(null)).toBe(false);
  });
});

describe('a day that was closed with a count', () => {
  const count = (clubId: string, date: string, until: string, savedAt: string | null = until, from = `${date}T01:00:00Z`) => ({
    club_id: clubId, date, counted_from: from, counted_until: until, saved_at: savedAt,
  });
  // The 25th was counted at 23:40 in Tashkent.
  const closed = [count(CLUB, '2026-12-25', '2026-12-25T18:40:00Z')];
  const days = {
    ...tables,
    payment_message_flags: [],
    monitored_payments: [
      payment(CLUB, 'Click', '2026-12-25T18:39:59.000Z', 100),
      payment(CLUB, 'Click', '2026-12-25T18:40:00.000Z', 20),
      payment(CLUB, 'Click', '2026-12-25T20:00:00.000Z', 3),
    ],
  };
  const database = (counts: ReturnType<typeof count>[]) => fakeSupabase({ tables: { ...days, payment_day_counts: counts }, rpc }).supabase;
  const click = (payments: { services: Array<{ totals: Array<{ total: number }> }> } | undefined) => payments?.services[0].totals.map(({ total }) => total);
  const totals = async (counts: ReturnType<typeof count>[]) => click(await loadOnlinePayments(database(counts), CLUB, {
    ranges: [day('2026-12-25'), day('2026-12-26'), { from: '2026-12-01', to: '2026-12-25' }, { from: '2026-12-01', to: '2026-12-31' }], startHour: 6,
  }));

  it('ends at the count, and its later payments are the next day\'s', async () => {
    expect(await totals(closed)).toEqual([100, 23, 100, 123]);
    expect(await totals([])).toEqual([123, 0, 123, 123]);
  });

  it('is not changed by an unsaved count or another club\'s', async () => {
    expect(await totals([count(CLUB, '2026-12-25', '2026-12-25T18:40:00Z', null), count(OTHER, '2026-12-25', '2026-12-25T18:40:00Z')])).toEqual([123, 0, 123, 123]);
  });

  it('ends at its first save without a count, also the next morning, and reads a long range at once', async () => {
    // The 25th was closed at 09:00 on the 26th.
    const fake = fakeSupabase({ tables: { ...days, daily_cash_entries: [{ club_id: CLUB, date: '2026-12-25', created_at: '2026-12-26T04:00:00Z' }, { club_id: OTHER, date: '2026-12-24', created_at: '2026-12-25T18:39:59Z' }],
      monitored_payments: [...days.monitored_payments, payment(CLUB, 'Click', '2026-12-26T03:59:59.000Z', 4_000), payment(CLUB, 'Click', '2026-12-26T04:00:00.000Z', 50_000)] }, rpc });
    const payments = await loadOnlinePayments(fake.supabase, CLUB, { ranges: [day('2026-12-25'), day('2026-12-26'), { from: '2026-01-01', to: '2026-12-25' }], startHour: 6 });
    expect(click(payments)).toEqual([4_123, 50_000, 4_123]);
    expect(payments.closes[0]).toEqual({ at: new Date('2026-12-26T04:00:00Z'), kind: 'closed' });
    for (const table of ['daily_cash_entries', 'payment_day_counts', 'monitored_payments']) expect(fake.reads.filter((read) => read.table === table && Object.keys(read.bounds).length > 0), table).toHaveLength(1);
  });

  it('dates the first payment by the same rule', async () => {
    const late = { ...days, monitored_payments: days.monitored_payments.slice(1), payment_day_counts: closed };
    expect((await loadOnlinePayments(fakeSupabase({ tables: late, rpc }).supabase, CLUB, options)).services[0].firstDate).toBe('2026-12-26');
  });

  it('is counted again up to now, and read up to its saved count', async () => {
    const now = new Date('2026-12-25T19:30:00Z');
    const again = await countOnlinePayments(database(closed), CLUB, { date: '2026-12-25', startHour: 6, now });
    expect([click(again?.payments), again?.until]).toEqual([[120], now]);
    const read = await loadOnlinePaymentsUntil(database(closed), CLUB, { date: '2026-12-25', startHour: 6, now });
    expect([click(read?.payments), read?.until.toISOString()]).toEqual([[100], '2026-12-25T18:40:00.000Z']);
    // The next day has what is left, from the same moment on.
    const next = await countOnlinePayments(database(closed), CLUB, { date: '2026-12-26', startHour: 6, now: new Date('2026-12-26T10:00:00Z') });
    expect(click(next?.payments)).toEqual([23]);
  });

  it('counted again after the next day was saved, leaves the night\'s payments with that day, in every reader', async () => {
    const next = count(CLUB, '2026-12-26', '2026-12-26T19:00:00Z', '2026-12-26T19:00:00Z', '2026-12-25T18:40:00Z');
    const later = new Date('2026-12-27T05:00:00Z');
    // Both saved, and the 25th deleted after that.
    for (const counts of [[...closed, next], [next]]) {
      const again = await countOnlinePayments(database(counts), CLUB, { date: '2026-12-25', startHour: 6, now: later });
      expect([click(again?.payments), again?.from.toISOString(), again?.until.toISOString()]).toEqual([[100], '2026-12-25T01:00:00.000Z', '2026-12-25T18:40:00.000Z']);
      expect(click((await loadOnlinePaymentsUntil(database(counts), CLUB, { date: '2026-12-25', startHour: 6, now: later }))?.payments)).toEqual([100]);
      // /payments and the 08:00 report.
      expect(await totals(counts)).toEqual([100, 23, 100, 123]);
    }
  });

  it('counted the next morning, ends at that moment, too late at its cutoff; before it starts there is nothing', async () => {
    const morning = new Date('2026-12-26T05:00:00Z');
    expect((await countOnlinePayments(database([]), CLUB, { date: '2026-12-25', startHour: 6, now: morning }))?.until.toISOString()).toBe(morning.toISOString());
    expect((await countOnlinePayments(database([]), CLUB, { date: '2026-12-25', startHour: 6, now: new Date('2026-12-26T14:00:00Z') }))?.until.toISOString()).toBe('2026-12-26T01:00:00.000Z');
    expect(await countOnlinePayments(database([]), CLUB, { date: '2026-12-27', startHour: 6, now: morning })).toBeNull();
    expect(await loadOnlinePaymentsUntil(database([]), CLUB, { date: '2026-12-27', startHour: 6, now: morning })).toBeNull();
  });
});
