import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import {
  countOnlinePayments, hasOnlinePayments, loadCurrentPaymentDay, loadOnlinePayments, loadOnlinePaymentsDay, loadOnlinePaymentsMonth, loadOnlinePaymentsPeriod, loadOnlinePaymentsUntil,
  loadRecentOnlinePayments, loadUnlinkedOnlinePayments,
} from './onlinePayments';

const CLUB = 'club-1';
const OTHER = 'club-2';
const payment = (clubId: string, source: string, paidAt: string, amount: number) => (
  { club_id: clubId, source, paid_at: paidAt, amount, telegram_chat_id: -1, service_number: null }
);
const tables = {
  payment_groups: [
    { club_id: CLUB, source: 'Click', service_id: 700, linked_at: '2026-12-01T10:00:00Z' },
    { club_id: CLUB, source: 'Payme', service_id: 701, linked_at: '2026-12-02T10:00:00Z' },
    // Its bot has not posted yet.
    { club_id: CLUB, source: 'Beepul', service_id: null },
    { club_id: OTHER, source: 'Uzum', service_id: 702, linked_at: '2026-11-01T10:00:00Z' },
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
/** Only this club's rows: its own, or the club itself (for its QR start date). */
const isOwnClub = ({ table, filters }: { table: string; filters: Record<string, unknown> }) => (table === 'clubs' ? filters.id : filters.club_id) === CLUB;
const day = (date: string) => ({ from: date, to: date });
const options = { ranges: [day('2026-12-25'), day('2026-12-24'), { from: '2026-12-01', to: '2026-12-25' }], startHour: 6, now: new Date('2026-12-25T18:40:00Z') };
/** Long after every day here. */
const LATER = new Date('2027-01-31T10:00:00Z');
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
    expect(reads.every(isOwnClub)).toBe(true);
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

describe('loadRecentOnlinePayments', () => {
  it('has today, yesterday and the month of the club\'s current day, by one read of its closings, and every payment once', async () => {
    const closed = { ...tables, daily_cash_entries: [{ club_id: CLUB, date: '2026-12-25', created_at: '2026-12-25T10:00:00Z' }, { club_id: OTHER, date: '2026-12-24', created_at: '2026-12-25T09:00:00Z' }] };
    const read = async (rows: typeof tables, now: string) => {
      const fake = fakeSupabase({ tables: rows, rpc });
      const { ranges, since, payments } = await loadRecentOnlinePayments(fake.supabase, CLUB, { startHour: 6, now: new Date(now) });
      // One read for all three, and one around the first payment ever, which is before them.
      expect(fake.reads.filter(({ table }) => table === 'daily_cash_entries').map(({ bounds }) => bounds.date)).toEqual([{ gte: '2026-11-29', lte: '2026-12-28' }, { gte: '2026-11-27', lte: '2026-12-02' }]);
      expect(fake.reads.every(isOwnClub)).toBe(true);
      expect(await loadCurrentPaymentDay(fake.supabase, CLUB, { startHour: 6, now: new Date(now) })).toEqual({ date: ranges[0].from, since });
      return { today: ranges[0].from, month: ranges[2], since, totals: ranges.map((_, place) => payments.services.reduce((sum, { totals }) => sum + totals[place].total, 0)) };
    };
    expect(await read(tables, '2026-12-25T13:30:00Z')).toEqual({ today: '2026-12-25', month: { from: '2026-12-01', to: '2026-12-25' }, since: { at: new Date('2026-12-25T01:00:00Z'), kind: 'open' }, totals: [240, 100, 340] });
    // Closed at the very moment of the payment of 40: it is the next day's.
    expect(await read(closed, '2026-12-25T13:30:00Z')).toEqual({ today: '2026-12-26', month: { from: '2026-12-01', to: '2026-12-26' }, since: { at: new Date('2026-12-25T10:00:00Z'), kind: 'closed' }, totals: [40, 200, 340] });
  });

  it('knows how yesterday began when it is in the month before the last date\'s, as the card and the period do', async () => {
    const entry = (date: string, at: string) => ({ club_id: CLUB, date, created_at: at });
    // The 29th and the 30th were entered 45 minutes apart, so neither closed the 30th: it ended at 06:00. 1 January is not closed at 09:00 on the 2nd.
    const { supabase } = fakeSupabase({ rpc, tables: {
      ...tables,
      daily_cash_entries: [entry('2026-12-29', '2026-12-30T12:30:00Z'), entry('2026-12-30', '2026-12-30T13:15:00Z'), entry('2026-12-31', '2026-12-31T18:30:00Z')],
      monitored_payments: [payment(CLUB, 'Click', '2026-12-30T15:00:00.000Z', 9_000), payment(CLUB, 'Click', '2026-12-31T10:00:00.000Z', 70)],
    } });
    const at = { startHour: 6, now: new Date('2027-01-02T04:00:00Z') };
    const { ranges, payments } = await loadRecentOnlinePayments(supabase, CLUB, at);
    expect([ranges[0].from, ranges[1].from]).toEqual(['2027-01-01', '2026-12-31']);
    expect(payments.services[0].totals[1]).toEqual({ count: 1, total: 70 });
    expect(await loadOnlinePaymentsDay(supabase, CLUB, { ...at, date: '2026-12-31' })).toMatchObject({ total: 70 });
    expect((await loadOnlinePaymentsPeriod(supabase, CLUB, { ...at, range: day('2026-12-31'), listDays: false })).payments.services[0].totals).toEqual([{ count: 1, total: 70 }]);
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
  /** A count that was made. */
  const counted = async (...args: Parameters<typeof countOnlinePayments>) => {
    const answer = await countOnlinePayments(...args);
    if (answer && 'why' in answer) throw new Error(`blocked by ${answer.dayBefore}`);
    return answer;
  };
  const click = (payments: { services: Array<{ totals: Array<{ total: number }> }> } | undefined) => payments?.services[0].totals.map(({ total }) => total);
  const totals = async (counts: ReturnType<typeof count>[]) => click(await loadOnlinePayments(database(counts), CLUB, {
    ranges: [day('2026-12-25'), day('2026-12-26'), { from: '2026-12-01', to: '2026-12-25' }, { from: '2026-12-01', to: '2026-12-31' }], startHour: 6, now: LATER,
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
    const payments = await loadOnlinePayments(fake.supabase, CLUB, { ranges: [day('2026-12-25'), day('2026-12-26'), { from: '2026-01-01', to: '2026-12-25' }], startHour: 6, now: LATER });
    expect(click(payments)).toEqual([4_123, 50_000, 4_123]);
    expect(payments.closes[0]).toEqual({ at: new Date('2026-12-26T04:00:00Z'), kind: 'closed' });
    for (const table of ['daily_cash_entries', 'payment_day_counts', 'monitored_payments']) expect(fake.reads.filter((read) => read.table === table && Object.keys(read.bounds).length > 0), table).toHaveLength(1);
  });

  it('dates the first payment by the same rule', async () => {
    const late = { ...days, monitored_payments: days.monitored_payments.slice(1), payment_day_counts: closed };
    expect((await loadOnlinePayments(fakeSupabase({ tables: late, rpc }).supabase, CLUB, options)).services[0].firstDate).toBe('2026-12-26');
  });

  it('dates it so also when the days asked for are far from it', async () => {
    const late = { ...days, monitored_payments: days.monitored_payments.slice(1), payment_day_counts: closed };
    for (const asked of ['2026-12-25', '2026-12-26', '2026-12-28', '2027-01-20', '2026-10-05']) {
      const fake = fakeSupabase({ tables: late, rpc });
      expect((await loadOnlinePayments(fake.supabase, CLUB, { ranges: [day(asked)], startHour: 6, now: LATER })).services[0].firstDate, asked).toBe('2026-12-26');
      expect(fake.reads.every(isOwnClub)).toBe(true);
    }
  });

  it('is counted again up to now, and read up to its saved count', async () => {
    const now = new Date('2026-12-25T19:30:00Z');
    const again = await counted(database(closed), CLUB, { date: '2026-12-25', startHour: 6, now });
    expect([click(again?.payments), again?.until]).toEqual([[120], now]);
    const read = await loadOnlinePaymentsUntil(database(closed), CLUB, { date: '2026-12-25', startHour: 6, now });
    expect([click(read?.payments), read?.until.toISOString()]).toEqual([[100], '2026-12-25T18:40:00.000Z']);
    // The next day has what is left, from the same moment on.
    const next = await counted(database(closed), CLUB, { date: '2026-12-26', startHour: 6, now: new Date('2026-12-26T10:00:00Z') });
    expect(click(next?.payments)).toEqual([23]);
  });

  it('counted again after the next day was saved, leaves the night\'s payments with that day, in every reader', async () => {
    const next = count(CLUB, '2026-12-26', '2026-12-26T19:00:00Z', '2026-12-26T19:00:00Z', '2026-12-25T18:40:00Z');
    const later = new Date('2026-12-27T05:00:00Z');
    // Both saved, and the 25th deleted after that.
    for (const counts of [[...closed, next], [next]]) {
      const again = await counted(database(counts), CLUB, { date: '2026-12-25', startHour: 6, now: later });
      expect([click(again?.payments), again?.from.toISOString(), again?.until.toISOString()]).toEqual([[100], '2026-12-25T01:00:00.000Z', '2026-12-25T18:40:00.000Z']);
      expect(click((await loadOnlinePaymentsUntil(database(counts), CLUB, { date: '2026-12-25', startHour: 6, now: later }))?.payments)).toEqual([100]);
      // /payments and the 08:00 report.
      expect(await totals(counts)).toEqual([100, 23, 100, 123]);
    }
  });

  it('counted the next morning, ends at that moment, too late at its cutoff; before it starts there is nothing', async () => {
    const morning = new Date('2026-12-26T05:00:00Z');
    expect((await counted(database([]), CLUB, { date: '2026-12-25', startHour: 6, now: morning }))?.until.toISOString()).toBe(morning.toISOString());
    expect((await counted(database([]), CLUB, { date: '2026-12-25', startHour: 6, now: new Date('2026-12-26T14:00:00Z') }))?.until.toISOString()).toBe('2026-12-26T01:00:00.000Z');
    expect(await counted(database([]), CLUB, { date: '2026-12-27', startHour: 6, now: morning })).toBeNull();
    expect(await loadOnlinePaymentsUntil(database([]), CLUB, { date: '2026-12-27', startHour: 6, now: morning })).toBeNull();
    // The 26th waits for it, and no payment is read for that answer.
    const fake = fakeSupabase({ tables: days, rpc });
    expect(await countOnlinePayments(fake.supabase, CLUB, { date: '2026-12-26', startHour: 6, now: morning })).toEqual({ dayBefore: '2026-12-25', why: 'open' });
    expect([fake.reads.map(({ table }) => table).sort(), fake.rpcCalls]).toEqual([['clubs', 'daily_cash_entries', 'payment_day_counts'], []]);
    expect(await loadOnlinePaymentsUntil(database([]), CLUB, { date: '2026-12-26', startHour: 6, now: morning })).toBeNull();
  });
});

describe('what Daily Cash shows', () => {
  const entry = (date: string, createdAt: string, terminal: number | string, clubId = CLUB) => ({ club_id: clubId, date, created_at: createdAt, terminal_income: terminal });
  const shown = {
    ...tables,
    monitored_payments: [
      payment(CLUB, 'Click', '2026-12-23T10:00:00.000Z', 1_000.4),
      payment(CLUB, 'Payme', '2026-12-24T09:00:00.000Z', 500),
      // At the 24th's close, so the 25th's; then the day after the 25th's start hour.
      payment(CLUB, 'Click', '2026-12-24T19:00:00.000Z', 40),
      payment(CLUB, 'Click', '2026-12-25T10:00:00.000Z', 2_000),
      payment(OTHER, 'Click', '2026-12-25T10:00:00.000Z', 9_000),
    ],
    daily_cash_entries: [entry('2026-12-24', '2026-12-24T19:00:00Z', '700.00'), entry('2026-12-25', '2026-12-25T10:00:00Z', 77, OTHER)],
  };
  const now = new Date('2026-12-25T18:40:00Z');
  const see = (date: string, at = now, over = {}) => loadOnlinePaymentsDay(fakeSupabase({ tables: { ...shown, ...over }, rpc }).supabase, CLUB, { date, startHour: 6, now: at });

  it('is the open day since the last close, with each source and what is not counted', async () => {
    expect(await see('2026-12-25')).toEqual({
      use: 'linked', date: '2026-12-25', range: { from: '2026-12-24T19:00:00.000Z', until: '2026-12-25T18:40:00.000Z' }, end: 'open', count: 2, total: 2_040,
      services: [{ name: 'Click', firstDate: '2026-12-23', count: 2, total: 2_040 }, { name: 'Payme', firstDate: '2026-12-24', count: 0, total: 0 }],
      flags: 2, unapproved: [{ name: 'New', count: 1, total: 30 }], waitingFor: null, next: null,
    });
  });

  it('ends a day at its close, or at the start hour when nothing tells when it was closed', async () => {
    expect(await see('2026-12-24')).toMatchObject({ end: 'closed', range: { until: '2026-12-24T19:00:00.000Z' }, total: 500 });
    expect(await see('2026-12-23')).toMatchObject({ end: 'cutoff', range: { until: '2026-12-24T01:00:00.000Z' }, total: 1_000.4 });
    // Its entry was made days later, which tells nothing either.
    expect(await see('2026-12-23', now, { daily_cash_entries: [entry('2026-12-23', '2026-12-25T10:00:00Z', 1)] })).toMatchObject({ end: 'cutoff' });
    // Today, once it is saved.
    expect(await see('2026-12-25', now, { daily_cash_entries: [entry('2026-12-25', '2026-12-25T18:00:00Z', 1)] })).toMatchObject({ end: 'closed', range: { until: '2026-12-25T18:00:00.000Z' } });
  });

  it('has no sources without a group, and no range for a day that has only just begun', async () => {
    const awaiting = { payment_groups: [{ club_id: CLUB, source: 'Click', service_id: null }], monitored_payments: [] };
    expect(await see('2026-12-25', now, awaiting)).toMatchObject({ use: 'linked', services: [], count: 0, range: { until: now.toISOString() } });
    expect(await see('2026-12-25', new Date('2026-12-24T19:00:00Z'))).toEqual({ use: 'linked', date: '2026-12-25', range: null, end: 'open', services: [], count: 0, total: 0, flags: 0, unapproved: [], waitingFor: null, next: null });
  });

  it('says whether the club has any online payments: another club\'s group or payments are not its own', async () => {
    const others = { payment_groups: tables.payment_groups.filter(({ club_id }) => club_id === OTHER), monitored_payments: [payment(OTHER, 'Click', '2026-12-25T10:00:00.000Z', 9_000)] };
    expect(await see('2026-12-25', now, others)).toEqual({
      use: 'none', date: '2026-12-25', range: null, end: 'open', services: [], count: 0, total: 0, flags: 0, unapproved: [], waitingFor: null, next: null,
    });
    // Its group was unlinked: what was saved stays to look at.
    expect(await see('2026-12-25', now, { payment_groups: others.payment_groups })).toMatchObject({ use: 'history', count: 2, total: 2_040 });
  });

  it('gives a closed day\'s next one while it is current: the payments since the closing', async () => {
    const saved = { daily_cash_entries: [...shown.daily_cash_entries, entry('2026-12-25', '2026-12-25T18:00:00Z', 1)] };
    const night = { ...saved, monitored_payments: [...shown.monitored_payments, payment(CLUB, 'Click', '2026-12-25T18:00:00.000Z', 60), payment(CLUB, 'Payme', '2026-12-25T18:30:00.000Z', 7), payment(OTHER, 'Click', '2026-12-25T18:30:00.000Z', 9_000)] };
    const next = { date: '2026-12-26', from: '2026-12-25T18:00:00.000Z', count: 2, total: 67 };
    expect(await see('2026-12-25', now, night)).toMatchObject({ end: 'closed', total: 2_040, next });
    expect(await see('2026-12-25', now, saved)).toMatchObject({ next: { ...next, count: 0, total: 0 } });
    // The 24th is not the last closed day any more, and the 23rd was never closed.
    expect((await see('2026-12-24', now, night)).next).toBeNull();
    expect((await see('2026-12-23', now, night)).next).toBeNull();
    // The 25th is still open, so the 24th's next day is current: the same figure as the 25th's own.
    expect((await see('2026-12-24')).next).toEqual({ date: '2026-12-25', from: '2026-12-24T19:00:00.000Z', count: 2, total: 2_040 });

    // The month has the new day, and still adds up.
    const month = (range: { from: string; to: string }, at = now) => loadOnlinePaymentsMonth(fakeSupabase({ tables: { ...shown, ...night }, rpc }).supabase, CLUB, { range, startHour: 6, now: at });
    const december = await month({ from: '2026-12-01', to: '2026-12-31' });
    expect(december.range.to).toBe('2026-12-26');
    expect(december.days.at(-1)).toEqual({ date: '2026-12-26', count: 2, total: 67, terminal: null });
    expect(december.days.reduce((sum, { total }) => sum + total, 0)).toBeCloseTo(december.total);
    // An earlier month ends with its own last day.
    expect((await month({ from: '2026-11-01', to: '2026-11-30' })).range.to).toBe('2026-11-30');
  });

  it('keeps a day that is not closed current after its cutoff, in the card, the count, the month, the period and the report alike', async () => {
    // 08:30 and 09:00 on the 26th: a payment since the start hour, and the 25th without an entry.
    const morning = new Date('2026-12-26T04:00:00Z');
    const rows = { ...shown, monitored_payments: [...shown.monitored_payments, payment(CLUB, 'Click', '2026-12-26T03:30:00.000Z', 300)] };
    const db = (over = {}) => fakeSupabase({ tables: { ...rows, ...over }, rpc }).supabase;
    const at = (date: string, over = {}, now = morning) => loadOnlinePaymentsDay(db(over), CLUB, { date, startHour: 6, now });
    const range = { from: '2026-12-24T19:00:00.000Z', until: morning.toISOString() };
    expect(await at('2026-12-25')).toMatchObject({ end: 'open', range, count: 3, total: 2_340, waitingFor: null, next: null });
    expect(await at('2026-12-26')).toMatchObject({ end: 'open', range: null, services: [], count: 0, waitingFor: '2026-12-25', next: null });
    const answer = await countOnlinePayments(db(), CLUB, { date: '2026-12-25', startHour: 6, now: morning });
    expect(answer).toMatchObject({ from: new Date(range.from), until: morning, payments: { services: [{ totals: [{ count: 3, total: 2_340 }] }, { totals: [zero] }] } });
    expect(await loadCurrentPaymentDay(db(), CLUB, { startHour: 6, now: morning })).toMatchObject({ date: '2026-12-25' });
    // What the 08:00 report asks for.
    const report = await loadOnlinePayments(db(), CLUB, { ranges: [day('2026-12-25')], startHour: 6, now: morning });
    expect([report.services[0].totals, report.closes]).toEqual([[{ count: 3, total: 2_340 }], [{ at: morning, kind: 'waiting' }]]);
    const month = await loadOnlinePaymentsMonth(db(), CLUB, { range: { from: '2026-12-01', to: '2026-12-31' }, startHour: 6, now: morning });
    expect([month.range.to, month.days.at(-1)]).toEqual(['2026-12-25', { date: '2026-12-25', count: 3, total: 2_340, terminal: null }]);
    const period = await loadOnlinePaymentsPeriod(db(), CLUB, { range: { from: '2026-12-25', to: '2026-12-26' }, startHour: 6, now: morning, listDays: true });
    expect(period.days.map(({ total }) => total)).toEqual([2_340, 0]);
    expect([period.unclosed, period.waitingFor]).toEqual([[], null]);

    // Closed at 09:00: the 26th is current from there, with nothing yet.
    const closed = { daily_cash_entries: [...shown.daily_cash_entries, entry('2026-12-25', morning.toISOString(), 1)] };
    const after = new Date('2026-12-26T04:30:00Z');
    expect(await at('2026-12-25', closed, after)).toMatchObject({ end: 'closed', range, total: 2_340, next: { date: '2026-12-26', count: 0 } });
    // The 26th entered first, or nobody closed it in twelve hours: it ended at the start hour, and the payment is the 26th's.
    const entered = { daily_cash_entries: [...shown.daily_cash_entries, entry('2026-12-26', morning.toISOString(), 1)] };
    for (const [over, moment] of [[entered, after], [{}, new Date('2026-12-26T13:00:00.001Z')]] as const) {
      expect(await at('2026-12-25', over, moment)).toMatchObject({ end: 'cutoff', range: { until: '2026-12-26T01:00:00.000Z' }, total: 2_040 });
      expect(await at('2026-12-26', over, moment)).toMatchObject({ total: 300, waitingFor: null });
    }
  });

  it('has only the empty first day of a month whose day before is not closed yet', async () => {
    const month = (range: { from: string; to: string }) => loadOnlinePaymentsMonth(fakeSupabase({ tables: { ...shown, monitored_payments: [payment(CLUB, 'Click', '2027-01-01T02:00:00.000Z', 8)] }, rpc }).supabase, CLUB, { range, startHour: 6, now: new Date('2027-01-01T04:00:00Z') });
    expect(await month({ from: '2027-01-01', to: '2027-01-31' })).toMatchObject({ range: { from: '2027-01-01', to: '2027-01-01' }, total: 0, days: [{ date: '2027-01-01', count: 0 }] });
    const december = await month({ from: '2026-12-01', to: '2026-12-31' });
    expect([december.total, december.days.at(-1)]).toEqual([8, { date: '2026-12-31', count: 1, total: 8, terminal: null }]);
  });

  it('stops at the month\'s last day when the current day is the next month\'s', async () => {
    const tablesAtYearEnd = { ...shown, daily_cash_entries: [entry('2026-12-31', '2026-12-31T18:00:00Z', 5)] };
    const month = await loadOnlinePaymentsMonth(fakeSupabase({ tables: tablesAtYearEnd, rpc }).supabase, CLUB, { range: { from: '2026-12-01', to: '2026-12-31' }, startHour: 6, now: new Date('2026-12-31T18:40:00Z') });
    expect([month.range.to, month.days.length]).toEqual(['2026-12-31', 31]);
  });

  it('has the totals /payments has, for every day and the month', async () => {
    const range = { from: '2026-12-01', to: '2026-12-25' };
    const fake = fakeSupabase({ tables: shown, rpc });
    const month = await loadOnlinePaymentsMonth(fake.supabase, CLUB, { range: { from: '2026-12-01', to: '2026-12-31' }, startHour: 6, now });
    const period = await loadOnlinePaymentsPeriod(fakeSupabase({ tables: shown, rpc }).supabase, CLUB, { range, startHour: 6, now, listDays: true });
    expect(month).toMatchObject({ range, firstDate: '2026-12-23', count: 4, total: 3_540.4 });
    expect(month.total).toBe(period.payments.services.reduce((sum, { totals: [{ total }] }) => sum + total, 0));
    expect(month.days.map(({ date, count, total }) => ({ date, count, total }))).toEqual(period.days.map(({ date, count, total }) => ({ date, count, total })));
    // The saved Terminal amount of the club's own entries; a day without one has none.
    expect(month.days.slice(-3)).toEqual([
      { date: '2026-12-23', count: 1, total: 1_000.4, terminal: null }, { date: '2026-12-24', count: 1, total: 500, terminal: 700 }, { date: '2026-12-25', count: 2, total: 2_040, terminal: null },
    ]);
    for (const { date, count, total } of month.days.slice(-3)) {
      expect(await see(date)).toMatchObject({ count, total });
      const [{ totals }, other] = (await loadOnlinePayments(fakeSupabase({ tables: shown, rpc }).supabase, CLUB, { ranges: [day(date)], startHour: 6, now })).services;
      expect(totals[0].total + other.totals[0].total).toBe(total);
    }
    expect(fake.reads.every(isOwnClub)).toBe(true);
  });

  it('throws when a part cannot be read, so that no figure is short', async () => {
    for (const table of ['payment_groups', 'monitored_payments', 'payment_message_flags', 'daily_cash_entries', 'payment_day_counts']) {
      const db = () => fakeSupabase({ tables: shown, rpc, failTables: [table] }).supabase;
      await expect(loadOnlinePaymentsDay(db(), CLUB, { date: '2026-12-25', startHour: 6, now })).rejects.toMatchObject({ message: `${table} unavailable` });
      await expect(loadOnlinePaymentsMonth(db(), CLUB, { range: day('2026-12-25'), startHour: 6, now })).rejects.toMatchObject({ message: `${table} unavailable` });
    }
  });
});

describe('the QR field of a day (243)', () => {
  const START = '2026-12-25';
  const at = { startHour: 6, now: new Date('2026-12-25T18:40:00Z') };
  const club = (over: Record<string, Array<Record<string, unknown>>> = {}) => fakeSupabase({ rpc, tables: { ...tables, clubs: [{ id: CLUB, qr_income_from: START }], ...over } }).supabase;
  const see = (date: string, over = {}, now = at.now) => loadOnlinePaymentsDay(club(over), CLUB, { ...at, date, now });
  const entry = (date: string, createdAt: string, over = {}) => ({ club_id: CLUB, date, created_at: createdAt, terminal_income: 9, ...over });
  const fixed = { qr_kind: 'auto', qr_income: '200.00', qr_counted_from: '2026-12-25T01:00:00Z', qr_counted_until: '2026-12-25T10:30:00Z', qr_services: [{ name: 'Click', count: 1, total: 200 }] };

  it('is there from the club\'s start on, and before it everything is as without one', async () => {
    expect((await see('2026-12-24')).qr).toBeNull();
    const [before, without] = [await see('2026-12-24'), await loadOnlinePaymentsDay(fakeSupabase({ tables, rpc }).supabase, CLUB, { ...at, date: '2026-12-24' })];
    // The answer of a club without a start date is as before the field: it does not name it.
    expect(before).toEqual({ ...without, qr: null });
    expect('qr' in without).toBe(false);
    expect(await see(START)).toMatchObject({ total: 240, count: 2, qr: { kind: 'auto', late: null } });
  });

  it('shows what a save now would count, also while the day before is not saved yet', async () => {
    // At 07:00 the 24th is still open, so the card would keep the night's payment for it. The 25th begins at the start hour.
    const morning = new Date('2026-12-25T02:00:00Z');
    const old = await loadOnlinePaymentsDay(fakeSupabase({ tables, rpc }).supabase, CLUB, { ...at, date: START, now: morning });
    expect(old).toMatchObject({ range: null, total: 0, waitingFor: '2026-12-24' });
    expect(await see(START, {}, morning)).toMatchObject({ range: { from: '2026-12-25T01:00:00.000Z', until: '2026-12-25T02:00:00.000Z' }, total: 200, waitingFor: '2026-12-24', qr: { kind: 'auto' } });
  });

  it('is typed without a group, and with one whose bot nobody knows yet', async () => {
    expect(await see(START, { payment_groups: [], monitored_payments: [] })).toMatchObject({ use: 'none', range: null, qr: { kind: 'manual', late: null } });
    expect((await see(START, { payment_groups: [{ club_id: CLUB, source: 'Beepul', service_id: null }], monitored_payments: [] })).qr).toEqual({ kind: 'manual', late: null });
    // Another club's group is not its own.
    expect((await see(START, { payment_groups: [{ club_id: OTHER, source: 'Click', service_id: 700 }] })).qr).toEqual({ kind: 'manual', late: null });
  });

  it('is typed until every group was linked by the day\'s own start, whatever older payments were saved', async () => {
    const now = new Date('2026-12-27T10:00:00Z');
    const linked = (date: string, payme: string, over = {}) => see(date, { payment_groups: [
      { club_id: CLUB, source: 'Beepul', service_id: null, linked_at: '2026-12-26T10:00:00Z' }, { club_id: OTHER, source: 'Click', service_id: 702, linked_at: '2026-12-26T10:00:00Z' },
      { club_id: CLUB, source: 'Click', service_id: 700, linked_at: '2026-12-01T10:00:00Z' }, { club_id: CLUB, source: 'Payme', service_id: 701, linked_at: payme },
    ], monitored_payments: [payment(CLUB, 'Click', '2026-12-25T09:00:00.000Z', 500)], ...over }, now);
    expect(await linked(START, '2026-12-25T01:00:00Z')).toMatchObject({ total: 500, qr: { kind: 'auto' } });
    // Linked during the day, or after it was closed: the card still has what was heard.
    for (const payme of ['2026-12-25T01:00:00.001Z', '2026-12-25T10:00:00Z', '2026-12-25T18:30:00Z']) {
      expect(await linked(START, payme), payme).toMatchObject({ use: 'linked', total: 500, qr: { kind: 'manual', late: null } });
      expect((await linked('2026-12-26', payme)).qr, payme).toEqual({ kind: 'auto', late: null });
    }
    // The start hour of the date, not the close of the day before.
    const closed = { daily_cash_entries: [entry('2026-12-24', '2026-12-24T18:00:00Z')] };
    expect((await linked(START, '2026-12-24T18:30:00Z', closed)).qr).toEqual({ kind: 'auto', late: null });
  });

  it('tells the bot\'s answers which of the days are typed, and is not read for a club without the field', async () => {
    const typedQr = async (over: Record<string, Array<Record<string, unknown>>>, range: { from: string; to: string }) => {
      const now = new Date('2026-12-27T10:00:00Z');
      const [{ payments }, all] = await Promise.all([
        loadOnlinePaymentsPeriod(club(over), CLUB, { range, startHour: 6, now, listDays: false }), loadOnlinePayments(club(over), CLUB, { ranges: [range], startHour: 6, now }),
      ]);
      expect(all.typedQr).toBe(payments.typedQr);
      return payments.typedQr;
    };
    const late = { payment_groups: [{ club_id: CLUB, source: 'Click', service_id: 700, linked_at: '2026-12-25T10:00:00Z' }] };
    expect(await typedQr({}, { from: '2026-12-01', to: '2026-12-27' })).toBeUndefined();
    expect(await typedQr(late, { from: '2026-12-01', to: '2026-12-25' })).toBe('all');
    expect(await typedQr(late, { from: START, to: '2026-12-27' })).toBe('some');
    expect(await typedQr(late, day('2026-12-26'))).toBeUndefined();
    // Before the start no day has the field, and a saved day is what its entry says.
    expect(await typedQr(late, day('2026-12-24'))).toBeUndefined();
    expect(await typedQr({ daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z', { qr_kind: 'manual', qr_income: 70 })] }, day(START))).toBe('all');
    const { supabase, reads } = fakeSupabase({ tables, rpc });
    await loadOnlinePayments(supabase, CLUB, options);
    expect(reads.filter(({ table }) => table === 'payment_groups')).toHaveLength(1);
  });

  it('stays what the saved entry says when a group is linked or unlinked later', async () => {
    expect((await see(START, { daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z', { qr_kind: 'manual', qr_income: 70 })] })).qr).toEqual({ kind: 'manual', late: null });
    expect((await see(START, { payment_groups: [], monitored_payments: [], daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z', fixed)] })).qr).toEqual({ kind: 'auto', late: null });
    expect((await see(START, { daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z')] })).qr).toBeNull();
  });

  it('covers the counted time once it is saved, and says what came for it later', async () => {
    const saved = await see(START, { daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z', fixed)] });
    expect(saved).toMatchObject({ range: { from: '2026-12-25T01:00:00.000Z', until: '2026-12-25T10:30:00.000Z' }, total: 240, qr: { kind: 'auto', late: { count: 1, total: 40 } } });
    expect((await see('2026-12-26', { daily_cash_entries: [entry(START, '2026-12-25T10:30:00Z', fixed)] }, new Date('2026-12-26T10:00:00Z'))).range?.from).toBe('2026-12-25T10:30:00.000Z');
  });

  it('is in the month beside Terminal: an amount, null while it is not counted, absent on a day without it', async () => {
    const { days } = await loadOnlinePaymentsMonth(club({ daily_cash_entries: [
      entry('2026-12-23', '2026-12-23T18:00:00Z'), entry('2026-12-24', '2026-12-24T18:00:00Z', { qr_kind: 'auto', qr_income: null }), entry(START, '2026-12-25T10:30:00Z', fixed),
    ] }), CLUB, { range: { from: '2026-12-01', to: '2026-12-31' }, ...at });
    const shown = days.filter(({ date }) => date >= '2026-12-22' && date <= START).map(({ terminal, ...rest }) => [terminal, 'qr' in rest ? rest.qr : 'none']);
    expect(shown).toEqual([[null, 'none'], [9, 'none'], [9, null], [9, 200]]);
  });

  it('gives every reader the start date, so none calls income "for checking"', async () => {
    const [recent, period] = [
      await loadRecentOnlinePayments(club(), CLUB, at),
      await loadOnlinePaymentsPeriod(club(), CLUB, { ...at, range: { from: START, to: START }, listDays: false }),
    ];
    expect([recent.payments.qrIncomeFrom, period.payments.qrIncomeFrom]).toEqual([START, START]);
    expect((await loadRecentOnlinePayments(fakeSupabase({ tables, rpc }).supabase, CLUB, at)).payments).not.toHaveProperty('qrIncomeFrom');
  });

  it('throws when the start date cannot be read, so the form never takes a counted day for a typed one', async () => {
    await expect(loadOnlinePaymentsDay(fakeSupabase({ tables, rpc, failTables: ['clubs'] }).supabase, CLUB, { ...at, date: START })).rejects.toMatchObject({ message: 'clubs unavailable' });
    await expect(loadOnlinePaymentsDay(fakeSupabase({ tables: { ...tables, clubs: [{ id: CLUB, qr_income_from: START }] }, rpc, failTables: ['payment_groups'] }).supabase, CLUB, { ...at, date: START })).rejects.toMatchObject({ message: 'payment_groups unavailable' });
  });
});
