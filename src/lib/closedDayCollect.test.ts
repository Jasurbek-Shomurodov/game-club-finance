import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient, User } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  sendTelegramMessage: vi.fn(),
  afterTasks: [] as Promise<unknown>[],
}));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', () => ({ sendTelegramMessage: mocks.sendTelegramMessage }));

import { recollectClosedDays, recollectClosedDaysAndNotify } from './closedDayCollect';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const USER = { id: 'u1', email: 'o@example.test', user_metadata: {} } as unknown as User;

type DbError = { code?: string; message: string; hint?: string };

function mockSupabase({
  closed = [] as string[],
  closedError = null as DbError | null,
  tills = {} as Record<string, Record<string, number>>,
  bar = null as { till: number; shown_till: number } | null,
  balancesError = null as DbError | null,
  collectError = null as DbError | null,
  // Days reopened after the list of closed days was read.
  reopened = [] as string[],
  recheckError = null as DbError | null,
} = {}) {
  const reads: Array<{ table: string; filters: Array<[string, string, unknown]> }> = [];
  const from = vi.fn((table: string) => {
    const read = { table, filters: [] as Array<[string, string, unknown]> };
    reads.push(read);
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => { read.filters.push(['eq', column, value]); return builder; };
    builder.gte = (column: string, value: unknown) => { read.filters.push(['gte', column, value]); return builder; };
    builder.lte = (column: string, value: unknown) => { read.filters.push(['lte', column, value]); return builder; };
    builder.order = () => {
      const from = read.filters.find(([op]) => op === 'gte')?.[2] as string;
      const to = read.filters.find(([op]) => op === 'lte')?.[2] as string;
      return Promise.resolve(closedError
        ? { data: null, error: closedError }
        : { data: closed.filter((date) => date >= from && date <= to).map((date) => ({ date })), error: null });
    };
    builder.maybeSingle = () => {
      if (table === 'profiles') return Promise.resolve({ data: { full_name: 'Owner Name' }, error: null });
      if (recheckError) return Promise.resolve({ data: null, error: recheckError });
      // The re-check just before a collect: still closed unless reopened.
      const date = read.filters.find(([op, column]) => op === 'eq' && column === 'date')?.[2] as string;
      return Promise.resolve({ data: closed.includes(date) && !reopened.includes(date) ? { date } : null, error: null });
    };
    return builder;
  });
  const rpc = vi.fn((name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: DbError | null }> => {
    if (name === 'get_collection_balances') {
      if (balancesError) return Promise.resolve({ data: null, error: balancesError });
      const till = tills[String(args.p_date)] ?? {};
      return Promise.resolve({ data: { ...Object.fromEntries(Object.entries(till).map(([method, amount]) => [method, { till: amount, collected: 0 }])), ...(bar ? { bar } : {}) }, error: null });
    }
    if (name === 'collect_money') return Promise.resolve({ data: collectError ? null : true, error: collectError });
    return Promise.resolve({ data: null, error: null });
  });
  // The month reads of the closed days (the re-checks read one date each).
  const monthReads = () => reads.filter((read) => read.filters.some(([op]) => op === 'gte'));
  const rechecks = () => reads.filter((read) => !read.filters.some(([op]) => op === 'gte')).map((read) => read.filters);
  return { supabase: { from, rpc } as unknown as SupabaseClient, from, rpc, monthReads, rechecks };
}

const collects = (rpc: ReturnType<typeof vi.fn>) => rpc.mock.calls.filter(([name]) => name === 'collect_money').map(([, args]) => args);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterTasks.splice(0);
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
  vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-100123');
  mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: -100123 }, message_id: 7 } });
});

describe('recollectClosedDays', () => {
  it('collects into every closed day on or before the date in its month, earliest first, scoped to the club', async () => {
    const { supabase, rpc, monthReads, rechecks } = mockSupabase({
      closed: ['2026-12-01', '2026-12-02'],
      tills: { '2026-12-01': { cash: 40000 }, '2026-12-02': { cash: 330000.6, card: 0 } },
    });
    expect(await recollectClosedDays(supabase, CLUB, ['2026-12-03'])).toEqual([
      { date: '2026-12-01', taken: { cash: 40000 } },
      { date: '2026-12-02', taken: { cash: 330000 } },
    ]);
    expect(monthReads()).toEqual([{ table: 'daily_cash_collections', filters: [['eq', 'club_id', CLUB], ['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-03']] }]);
    expect(rechecks()).toEqual([[['eq', 'club_id', CLUB], ['eq', 'date', '2026-12-01']], [['eq', 'club_id', CLUB], ['eq', 'date', '2026-12-02']]]);
    expect(rpc).toHaveBeenCalledWith('get_collection_balances', { p_club_id: CLUB, p_date: '2026-12-02' });
    expect(collects(rpc)).toEqual([
      expect.objectContaining({ p_club_id: CLUB, p_date: '2026-12-01', p_amounts: { cash: 40000 }, p_comment: null }),
      expect.objectContaining({ p_club_id: CLUB, p_date: '2026-12-02', p_amounts: { cash: 330000 }, p_comment: null }),
    ]);
  });

  it('never takes the bar\'s cash: only closing a day does', async () => {
    const { supabase, rpc } = mockSupabase({
      closed: ['2026-12-01', '2026-12-02'], tills: { '2026-12-02': { cash: 100 } }, bar: { till: 300_000, shown_till: 300_000 },
    });
    expect(await recollectClosedDays(supabase, CLUB, ['2026-12-03'])).toEqual([{ date: '2026-12-02', taken: { cash: 100 } }]);
    expect(collects(rpc).map((args) => args.p_amounts)).toEqual([{ cash: 100 }]);
  });

  it('skips a day reopened in between, and a day whose re-check fails', async () => {
    const reopened = mockSupabase({ closed: ['2026-12-01', '2026-12-02'], reopened: ['2026-12-01'], tills: { '2026-12-01': { cash: 10 }, '2026-12-02': { cash: 20 } } });
    expect(await recollectClosedDays(reopened.supabase, CLUB, ['2026-12-03'])).toEqual([{ date: '2026-12-02', taken: { cash: 20 } }]);
    expect(collects(reopened.rpc).map((args) => args.p_date)).toEqual(['2026-12-02']);

    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 20 } }, recheckError: { code: '08006', message: 'connection reset' } });
    expect(await recollectClosedDays(failed.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(failed.rpc).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[collections] collecting a closed day again failed', expect.objectContaining({ date: '2026-12-02', error: 'connection reset' }));
  });

  it('ignores closed days of another month and later closed days', async () => {
    const { supabase, rpc } = mockSupabase({ closed: ['2026-11-30', '2026-12-05'], tills: { '2026-11-30': { cash: 1000 }, '2026-12-05': { cash: 1000 } } });
    expect(await recollectClosedDays(supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('collects each closed day once across dates, earliest first', async () => {
    const { supabase, rpc, monthReads } = mockSupabase({
      closed: ['2026-11-15', '2026-12-02', '2026-12-09'],
      tills: { '2026-11-15': { terminal: 50 }, '2026-12-02': { cash: 100 }, '2026-12-09': { card: 200 } },
    });
    const result = await recollectClosedDays(supabase, CLUB, ['2026-12-10', '2026-12-03', '2026-12-04', '2026-11-20', 'not a date']);
    expect(result.map(({ date }) => date)).toEqual(['2026-11-15', '2026-12-02', '2026-12-09']);
    expect(collects(rpc).map((args) => args.p_date)).toEqual(['2026-11-15', '2026-12-02', '2026-12-09']);
    // One read per month, up to that month's latest date.
    expect(monthReads().map((read) => read.filters.slice(1))).toEqual([
      [['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-10']],
      [['gte', 'date', '2026-11-01'], ['lte', 'date', '2026-11-20']],
    ]);
  });

  it('does nothing without valid dates', async () => {
    const { supabase, from, rpc } = mockSupabase({ closed: ['2026-12-01'] });
    expect(await recollectClosedDays(supabase, CLUB, [])).toEqual([]);
    expect(await recollectClosedDays(supabase, CLUB, ['03.12.2026'])).toEqual([]);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('never throws: an unreadable list of closed days or a failed collect is logged and skipped', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lookup = mockSupabase({ closedError: { code: '08006', message: 'connection reset' } });
    expect(await recollectClosedDays(lookup.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(lookup.rpc).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[collections] closed days lookup failed', expect.objectContaining({ clubId: CLUB }));

    const till = mockSupabase({ closed: ['2026-12-02'], balancesError: { code: '08006', message: 'connection reset' } });
    expect(await recollectClosedDays(till.supabase, CLUB, ['2026-12-03'])).toEqual([]);

    const collect = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } }, collectError: { code: 'XX000', message: 'boom' } });
    expect(await recollectClosedDays(collect.supabase, CLUB, ['2026-12-03'])).toEqual([]);

    const thrown = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } } });
    const answer = thrown.rpc.getMockImplementation()!;
    thrown.rpc.mockImplementation((name: string, args: Record<string, unknown>) => (
      name === 'collect_money' ? Promise.reject(new Error('network down')) : answer(name, args)));
    expect(await recollectClosedDays(thrown.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(log).toHaveBeenCalledWith('[collections] collecting a closed day again failed', expect.objectContaining({ date: '2026-12-02' }));
  });

  it('skips a member without collect rights silently, and collects nothing before migration 096', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const denied = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } }, collectError: { code: '42501', message: 'denied' } });
    expect(await recollectClosedDays(denied.supabase, CLUB, ['2026-12-03'])).toEqual([]);

    const old = mockSupabase({ closedError: { code: 'PGRST205', message: "Could not find the table 'public.daily_cash_collections'" } });
    expect(await recollectClosedDays(old.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('recollectClosedDaysAndNotify', () => {
  it('sends one "money collected" notice per day that took money, after the response', async () => {
    const { supabase } = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 330000 } } });
    expect(await recollectClosedDaysAndNotify(supabase, USER, CLUB, ['2026-12-03'])).toEqual([{ date: '2026-12-02', taken: { cash: 330000 } }]);
    await Promise.all(mocks.afterTasks.splice(0));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    const { chatId, text } = mocks.sendTelegramMessage.mock.calls[0][0];
    expect(chatId).toBe('-100123');
    expect(text).toContain('💼 Деньги собраны: 330 000 UZS');
    expect(text).toContain('Owner Name');
  });

  it('sends nothing when nothing was taken', async () => {
    const { supabase } = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 0 } } });
    expect(await recollectClosedDaysAndNotify(supabase, USER, CLUB, ['2026-12-03'])).toEqual([]);
    expect(mocks.afterTasks).toHaveLength(0);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });
});
