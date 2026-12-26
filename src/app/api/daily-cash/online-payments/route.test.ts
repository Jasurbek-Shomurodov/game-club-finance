import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  paymentDays: vi.fn(async () => undefined),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/telegram/paymentDayDelivery', () => ({ sendWaitingPaymentDayMessages: mocks.paymentDays }));
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));

import { GET, POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const OTHER = '390c5c33-9dfa-464a-a072-ef5a231f5308';
const USER = 'user-1';
const DATE = '2026-12-25';
const COUNT = '5b1f0f2e-0c4e-4b57-9a53-7f2f3c9a1b10';
const payment = (clubId: string, source: string, paidAt: string, amount: number) => ({ club_id: clubId, source, paid_at: paidAt, amount, telegram_chat_id: -1, service_number: null });
const TABLES = {
  clubs: [{ id: CLUB, business_day_start_hour: 6 }, { id: OTHER, business_day_start_hour: 6 }],
  payment_groups: [
    { club_id: CLUB, source: 'Click', service_id: 700 }, { club_id: CLUB, source: 'Payme', service_id: 701 }, { club_id: OTHER, source: 'Click', service_id: 700 },
  ],
  monitored_payments: [
    payment(CLUB, 'Click', '2026-12-25T10:00:00.000Z', 400_000.4),
    payment(CLUB, 'Click', '2026-12-25T18:39:59.000Z', 70_000),
    // After the tap, and another club's.
    payment(CLUB, 'Click', '2026-12-25T18:41:00.000Z', 1),
    payment(OTHER, 'Click', '2026-12-25T10:00:00.000Z', 9_000),
  ],
  payment_message_flags: [{ club_id: CLUB, paid_at: '2026-12-25T11:00:00.000Z', received_at: '2026-12-25T11:00:00.000Z' }],
  payment_day_counts: [],
};

function setUp({ user = { id: USER } as object | null, membership = { club_id: CLUB, user_id: USER, role: 'admin', feature_access: ['daily_cash'] } as Record<string, unknown>, membershipFails = false, tables = TABLES as Record<string, Array<Record<string, unknown>>>, held = [] as unknown[], failTables = [] as string[], recordFails = false } = {}) {
  const own = fakeSupabase({ tables: { club_memberships: [membership] }, failTables: membershipFails ? ['club_memberships'] : [] });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, from: own.supabase.from });
  const service = fakeSupabase({
    tables, failTables,
    rpc: {
      get_held_online_payments: () => ({ data: held, error: null }),
      record_payment_day_count: () => (recordFails ? { data: null, error: { message: 'down' } } : { data: COUNT, error: null }),
    },
  });
  mocks.createServiceClient.mockReturnValue(service.supabase);
  return { service, recorded: () => service.rpcCalls.filter(({ name }) => name === 'record_payment_day_count').map(({ args }) => args) };
}
async function call(body: unknown = { clubId: CLUB, date: DATE }) {
  const response = await POST(new Request('https://example.test/api/daily-cash/online-payments', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  // 23:40 on the 25th in Tashkent.
  vi.useFakeTimers({ now: new Date('2026-12-25T18:40:00.000Z'), toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('POST /api/daily-cash/online-payments', () => {
  it('counts the club\'s day up to now, keeps the count and has the group told', async () => {
    const { recorded } = setUp({ held: [{ service_id: 800, name: 'Uzum', payment_count: 1, total: 5000 }] });
    const services = [{ name: 'Click', count: 2, total: 470_000.4 }, { name: 'Payme', count: 0, total: 0 }];
    expect(await call()).toEqual({
      status: 200,
      body: {
        status: 'counted', id: COUNT, total: 470_000, services, countedFrom: '2026-12-25T01:00:00.000Z', countedUntil: '2026-12-25T18:40:00.000Z',
        inEntry: 'none', flags: 1, unapproved: [{ name: 'Uzum', count: 1, total: 5000 }],
      },
    });
    expect(recorded()).toEqual([{
      p_club_id: CLUB, p_date: DATE, p_counted_from: '2026-12-25T01:00:00.000Z', p_counted_until: '2026-12-25T18:40:00.000Z', p_services: services, p_total: 470_000.4, p_counted_by: USER,
    }]);
    expect(mocks.paymentDays).toHaveBeenCalledWith(CLUB, expect.any(Number));
  });

  it('counts a day that is closed the next morning up to now, and one closed too late to its cutoff', async () => {
    const tables = { ...TABLES, monitored_payments: [...TABLES.monitored_payments, payment(CLUB, 'Click', '2026-12-26T03:00:00.000Z', 100)] };
    vi.setSystemTime(new Date('2026-12-26T04:00:00Z'));
    setUp({ tables });
    expect((await call()).body).toMatchObject({ total: 470_101, countedUntil: '2026-12-26T04:00:00.000Z' });
    vi.setSystemTime(new Date('2026-12-26T14:00:00Z'));
    setUp({ tables });
    expect((await call()).body).toMatchObject({ total: 470_001, countedUntil: '2026-12-26T01:00:00.000Z' });
  });

  it('counts no day while the one before it can still be closed, and says which', async () => {
    const next = { clubId: CLUB, date: '2026-12-26' };
    const refused = { status: 409, body: { failure: 'day_before_open', date: DATE } };
    for (const now of ['2026-12-26T01:00:00.000Z', '2026-12-26T04:00:00.000Z', '2026-12-26T13:00:00.000Z']) {
      vi.setSystemTime(new Date(now));
      const test = setUp();
      expect(await call(next), now).toEqual(refused);
      expect(test.recorded()).toEqual([]);
    }
    expect(mocks.paymentDays).not.toHaveBeenCalled();
    // Too late to be closed; or the next day has its entry.
    const later = [...TABLES.monitored_payments, payment(CLUB, 'Click', '2026-12-26T03:00:00.000Z', 100)];
    vi.setSystemTime(new Date('2026-12-26T13:00:00.001Z'));
    setUp({ tables: { ...TABLES, monitored_payments: later } });
    expect((await call(next)).body).toMatchObject({ status: 'counted', total: 100, countedFrom: '2026-12-26T01:00:00.000Z' });
    vi.setSystemTime(new Date('2026-12-26T04:00:00Z'));
    const entered = (date: string, at: string) => ({ club_id: CLUB, date, created_at: at, terminal_income: 0, payment_count_id: null });
    setUp({ tables: { ...TABLES, monitored_payments: later, daily_cash_entries: [entered('2026-12-26', '2026-12-26T03:58:00Z')] } });
    expect((await call(next)).body).toMatchObject({ status: 'counted', total: 100, countedFrom: '2026-12-26T01:00:00.000Z' });
    // The day before was entered after it.
    const test = setUp({ tables: { ...TABLES, monitored_payments: later, daily_cash_entries: [entered('2026-12-26', '2026-12-26T03:55:00Z'), entered(DATE, '2026-12-26T03:58:00Z')] } });
    expect(await call(next)).toEqual({ status: 409, body: { failure: 'day_before_unclear', date: DATE } });
    expect(test.recorded()).toEqual([]);
  });

  it('counts a day from the moment the one before it was first saved', async () => {
    setUp({ tables: { ...TABLES, daily_cash_entries: [{ club_id: CLUB, date: '2026-12-24', created_at: '2026-12-25T10:00:00.001Z' }] } });
    expect((await call()).body).toMatchObject({ total: 70_000, countedFrom: '2026-12-25T10:00:00.001Z' });
  });

  it('keeps no count and tells nobody when there is nothing to count, no group, or a part cannot be read', async () => {
    let test = setUp({ tables: { ...TABLES, monitored_payments: [] } });
    expect(await call()).toEqual({ status: 200, body: { status: 'no_payments', flags: 1, unapproved: [] } });
    expect(test.recorded()).toEqual([]);
    // Its group waits for its service.
    test = setUp({ tables: { clubs: TABLES.clubs, payment_groups: [{ club_id: CLUB, source: 'Click', service_id: null }] } });
    expect((await call()).body).toMatchObject({ status: 'no_group' });
    expect(test.recorded()).toEqual([]);
    for (const table of ['payment_groups', 'monitored_payments', 'payment_message_flags', 'payment_day_counts', 'clubs', 'daily_cash_entries', 'daily_cash_collections']) {
      test = setUp({ failTables: [table] });
      expect(await call()).toEqual({ status: 500, body: { failure: 'failed' } });
      expect(test.recorded()).toEqual([]);
    }
    setUp({ recordFails: true });
    expect(await call()).toEqual({ status: 500, body: { failure: 'failed' } });
    expect(mocks.paymentDays).not.toHaveBeenCalled();
  });

  it('refuses a club without a linked group, also with saved payments, and counts, keeps and sends nothing', async () => {
    const others = TABLES.payment_groups.filter(({ club_id }) => club_id === OTHER);
    for (const monitored_payments of [TABLES.monitored_payments, []]) {
      const { service, recorded } = setUp({ tables: { ...TABLES, payment_groups: others, monitored_payments } });
      expect(await call()).toEqual({ status: 200, body: { status: 'no_group', flags: 0, unapproved: [] } });
      expect(recorded()).toEqual([]);
      expect(service.reads.some(({ table }) => table === 'monitored_payments')).toBe(false);
    }
    expect(mocks.paymentDays).not.toHaveBeenCalled();
  });

  it('refuses everyone but the club\'s members with Daily Cash, before anything is read', async () => {
    setUp({ user: null });
    expect((await call()).status).toBe(401);
    setUp();
    expect(await call({ clubId: OTHER, date: DATE })).toEqual({ status: 403, body: { failure: 'forbidden' } });
    setUp({ membership: { club_id: CLUB, user_id: USER, role: 'admin', feature_access: ['closing_stock'] } });
    expect((await call()).status).toBe(403);
    setUp({ membershipFails: true });
    expect((await call()).status).toBe(500);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('says what the saved entry holds of the online payments', async () => {
    const entry = (over = {}) => [{ club_id: CLUB, date: DATE, terminal_income: '650000.00', created_at: '2026-12-25T18:35:00Z', updated_at: '2026-12-25T18:36:00Z', payment_count_id: 'saved', ...over }];
    const saved = { id: 'saved', club_id: CLUB, date: DATE, saved_at: '2026-12-25T15:00:00Z', counted_at: '2026-12-25T14:59:00Z', total: '300000.40', counted_from: '2026-12-25T01:00:00Z', counted_until: '2026-12-25T15:00:00Z' };
    const inEntry = async (daily_cash_entries: object[], payment_day_counts: object[]) => {
      setUp({ tables: { ...TABLES, daily_cash_entries, payment_day_counts } as Record<string, Array<Record<string, unknown>>> });
      const { status, body } = await call();
      expect(status).toBe(200);
      return body.inEntry;
    };
    expect(await inEntry(entry(), [saved])).toBe(300_000);
    expect(await inEntry(entry({ terminal_income: 250_000 }), [saved])).toBe('unknown');
    expect(await inEntry([], [saved])).toBe('none');
    const unnamed = entry({ payment_count_id: null });
    expect([await inEntry(unnamed, []), await inEntry(unnamed, [saved]), await inEntry(unnamed, [{ ...saved, saved_at: null }])]).toEqual(['none', 'unknown', 'unknown']);
    // Counted after its last save, and not used.
    expect(await inEntry(unnamed, [{ ...saved, saved_at: null, counted_at: '2026-12-25T18:39:00Z' }])).toBe('none');
    // Another club's or day's count is not this entry's.
    for (const other of [{ club_id: OTHER }, { date: '2026-12-24' }]) {
      expect([await inEntry(entry(), [{ ...saved, ...other }]), await inEntry(unnamed, [{ ...saved, ...other }])]).toEqual(['unknown', 'none']);
    }
  });

  it('counts no day that the person may not save any more', async () => {
    const entry = (createdAt: string) => ({ ...TABLES, daily_cash_entries: [{ club_id: CLUB, date: DATE, created_at: createdAt, payment_count_id: null }] });
    const membership = (role: string) => ({ club_id: CLUB, user_id: USER, role, feature_access: ['daily_cash'] });
    const locked = { status: 409, body: { failure: 'locked' } };
    // An admin's window is fifteen minutes; an owner's never ends.
    setUp({ tables: entry('2026-12-25T18:26:00Z') });
    expect((await call()).status).toBe(200);
    const late = setUp({ tables: entry('2026-12-25T18:25:00Z') });
    expect(await call()).toEqual(locked);
    expect(late.recorded()).toEqual([]);
    setUp({ tables: entry('2026-12-20T10:00:00Z'), membership: membership('owner') });
    expect((await call()).status).toBe(200);
    // Collected: closed to the owner too.
    const collected = setUp({ tables: { ...TABLES, daily_cash_collections: [{ club_id: CLUB, date: DATE }] }, membership: membership('owner') });
    expect(await call()).toEqual(locked);
    expect(collected.recorded()).toEqual([]);
    setUp({ tables: { ...TABLES, daily_cash_collections: [{ club_id: OTHER, date: DATE }, { club_id: CLUB, date: '2026-12-24' }] } });
    expect((await call()).status).toBe(200);
    // A viewer writes no entry, whatever pages they were given.
    setUp({ membership: membership('viewer') });
    expect((await call()).status).toBe(403);
  });

  it('counts nothing into Terminal on a day with the QR field, and as before on any other (243)', async () => {
    const field = { status: 409, body: { failure: 'qr_field' } };
    const from = (qr_income_from: string) => ({ ...TABLES, clubs: [{ id: CLUB, business_day_start_hour: 6, qr_income_from }, TABLES.clubs[1]] });
    const saved = (qr_kind: string | null) => [{ club_id: CLUB, date: DATE, created_at: '2026-12-25T18:30:00Z', payment_count_id: null, terminal_income: 0, qr_kind }];
    const started = setUp({ tables: from(DATE) });
    expect(await call()).toEqual(field);
    expect(started.recorded()).toEqual([]);
    setUp({ tables: from('2026-12-26') });
    expect((await call()).status).toBe(200);
    // A saved day is what its entry says, whatever the club has now.
    for (const kind of ['auto', 'manual']) {
      setUp({ tables: { ...TABLES, daily_cash_entries: saved(kind) } });
      expect(await call(), kind).toEqual(field);
    }
    setUp({ tables: { ...from(DATE), daily_cash_entries: saved(null) } });
    expect((await call()).status).toBe(200);
  });

  it('refuses a malformed request and a day after today', async () => {
    const { recorded } = setUp();
    for (const body of ['{', {}, { clubId: 'x', date: DATE }, { clubId: CLUB, date: '25.12.2026' }, { clubId: CLUB, date: '2026-02-31' }, { clubId: CLUB, date: '2026-12-26' }]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(recorded()).toEqual([]);
  });
});

describe('GET /api/daily-cash/online-payments', () => {
  const PAID = [{ payment_id: 'secretpayment1', id: 'row-1', telegram_message_id: 991 }, { payment_id: 'secretpayment2', id: 'row-2' }];
  const tables = {
    ...TABLES,
    monitored_payments: TABLES.monitored_payments.map((row, index) => ({ ...row, ...PAID[index] })),
    daily_cash_entries: [{ club_id: CLUB, date: '2026-12-24', created_at: '2026-12-24T18:00:00Z', terminal_income: '1200.00' }, { club_id: OTHER, date: DATE, created_at: '2026-12-25T18:00:00Z', terminal_income: 9 }],
  };
  const membership = (role: string, features: string[]) => ({ club_id: CLUB, user_id: USER, role, feature_access: features });
  async function look(query: Record<string, string> = {}) {
    const response = await GET(new Request(`https://example.test/api/daily-cash/online-payments?${new URLSearchParams({ clubId: CLUB, date: DATE, ...query })}`));
    await Promise.all(mocks.afterTasks.splice(0));
    expect(response.headers.get('cache-control')).toBe('no-store');
    return { status: response.status, body: await response.json() };
  }

  it('shows the day without counting it, telling anybody or naming a payment', async () => {
    const { service, recorded } = setUp({ tables, held: [{ service_id: 800, name: 'Uzum', payment_count: 1, total: 5000 }] });
    const { status, body } = await look();
    expect([status, body]).toEqual([200, {
      use: 'linked', date: DATE, range: { from: '2026-12-24T18:00:00.000Z', until: '2026-12-25T18:40:00.000Z' }, end: 'open', count: 2, total: 470_000.4,
      services: [{ name: 'Click', firstDate: DATE, count: 2, total: 470_000.4 }, { name: 'Payme', firstDate: null, count: 0, total: 0 }],
      flags: 1, unapproved: [{ name: 'Uzum', count: 1, total: 5000 }], waitingFor: null, next: null,
    }]);
    expect(JSON.stringify(body)).not.toMatch(/secretpayment|row-1|991/);
    expect(recorded()).toEqual([]);
    expect(new Set(service.rpcCalls.map(({ name }) => name))).toEqual(new Set(['get_held_online_payments']));
    expect(mocks.paymentDays).not.toHaveBeenCalled();
    // Only this club's rows.
    expect(service.reads.filter(({ table }) => table !== 'clubs').every(({ filters }) => filters.club_id === CLUB)).toBe(true);
  });

  it('says that a club has nothing of them, or only what its unlinked group left', async () => {
    const payment_groups = TABLES.payment_groups.filter(({ club_id }) => club_id === OTHER);
    setUp({ tables: { ...tables, payment_groups } });
    expect((await look()).body).toMatchObject({ use: 'history', total: 470_000.4 });
    setUp({ tables: { ...tables, payment_groups, monitored_payments: TABLES.monitored_payments.filter(({ club_id }) => club_id === OTHER) } });
    expect(await look()).toMatchObject({ status: 200, body: { use: 'none', services: [], count: 0, range: null } });
  });

  it('shows a collected day and one an admin may not edit any more', async () => {
    const locked = { ...tables, daily_cash_entries: [{ club_id: CLUB, date: DATE, created_at: '2026-12-25T15:00:00Z', terminal_income: 1 }], daily_cash_collections: [{ club_id: CLUB, date: DATE }] };
    setUp({ tables: locked });
    expect((await call()).status).toBe(409);
    setUp({ tables: locked });
    expect(await look()).toMatchObject({ status: 200, body: { end: 'closed', total: 400_000.4 } });
  });

  it('shows the month\'s days up to today, with Terminal, to who sees the month', async () => {
    const { service } = setUp({ tables, membership: membership('admin', ['daily_cash', 'reports']) });
    const { status, body } = await look({ view: 'month', date: '2026-12-03' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ range: { from: '2026-12-01', to: DATE }, firstDate: DATE, total: 470_001.4 });
    expect(body.days).toHaveLength(25);
    expect(body.days.slice(-2)).toEqual([{ date: '2026-12-24', count: 0, total: 0, terminal: 1200 }, { date: DATE, count: 3, total: 470_001.4, terminal: null }]);
    expect(service.rpcCalls.map(({ name }) => name)).toEqual(['get_held_online_payments']);
    // Once today is closed, the day after it too; it is still no day to open or count.
    const closed = { ...tables, daily_cash_entries: [...tables.daily_cash_entries, { club_id: CLUB, date: DATE, created_at: '2026-12-25T18:39:59Z', terminal_income: 5 }] };
    setUp({ tables: closed, membership: membership('owner', []) });
    expect((await look({ view: 'month' })).body.range).toEqual({ from: '2026-12-01', to: '2026-12-26' });
    expect((await look()).body).toMatchObject({ end: 'closed', next: { date: '2026-12-26', from: '2026-12-25T18:39:59.000Z', count: 1, total: 70_000 } });
    expect([(await look({ date: '2026-12-26' })).status, (await call({ clubId: CLUB, date: '2026-12-26' })).status]).toEqual([400, 400]);
    setUp({ tables, membership: membership('owner', []) });
    expect((await look({ view: 'month', date: '2026-11-15' })).body.range).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    setUp({ tables });
    expect(await look({ view: 'month' })).toEqual({ status: 403, body: { failure: 'forbidden' } });
    expect(mocks.createServiceClient).toHaveBeenCalledTimes(6);
  });

  it('refuses whom the button refuses, before anything is read', async () => {
    setUp({ user: null });
    expect((await look()).status).toBe(401);
    setUp();
    expect((await look({ clubId: OTHER })).status).toBe(403);
    for (const refused of [membership('admin', ['reports']), membership('viewer', ['daily_cash', 'reports'])]) {
      setUp({ membership: refused });
      expect((await look()).status).toBe(403);
      setUp({ membership: refused });
      expect((await look({ view: 'month' })).status).toBe(403);
    }
    setUp({ membershipFails: true });
    expect((await look()).status).toBe(500);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('refuses a malformed request and a day after today, and says when it could not read', async () => {
    const refused: Array<Record<string, string>> = [{ clubId: 'x' }, { date: '2026-02-31' }, { date: '' }, { view: 'all' }, { date: '2026-12-26' }, { date: '2027-01-01', view: 'month' }];
    for (const query of refused) {
      setUp({ membership: membership('owner', []) });
      expect(await look(query)).toEqual({ status: 400, body: { failure: 'invalid' } });
    }
    for (const table of ['payment_groups', 'monitored_payments', 'payment_message_flags', 'payment_day_counts', 'clubs', 'daily_cash_entries']) {
      setUp({ failTables: [table] });
      expect(await look()).toEqual({ status: 500, body: { failure: 'failed' } });
    }
  });
});
