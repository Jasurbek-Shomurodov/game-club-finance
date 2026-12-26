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
  // Each day's own money by line, all of it still in the till.
  tills = {} as Record<string, Record<string, number>>,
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
    if (name === 'get_day_close_ledger') {
      if (closedError) return Promise.resolve({ data: null, error: closedError });
      const month = String(args.p_date).slice(0, 7);
      const lines = Object.fromEntries(['cash', 'terminal', 'card', 'playstation', 'bar'].map((line) => {
        let balance = 0;
        return [line, Object.keys(tills).filter((day) => day.startsWith(month) && tills[day][line]).sort().map((day) => {
          balance += tills[day][line];
          return { day, net: tills[day][line], collected: 0, collected_own: 0, balance };
        })];
      }));
      return Promise.resolve({ data: { lines, carried: 0, closed, requests: { game_club: [], bar: [] } }, error: null });
    }
    if (name === 'collect_day_money') return Promise.resolve({ data: collectError ? null : true, error: collectError });
    return Promise.resolve({ data: null, error: null });
  });
  const ledgerReads = () => rpc.mock.calls.filter(([name]) => name === 'get_day_close_ledger').map(([, args]) => args);
  const rechecks = () => reads.map((read) => read.filters);
  return { supabase: { from, rpc } as unknown as SupabaseClient, from, rpc, ledgerReads, rechecks };
}

const collects = (rpc: ReturnType<typeof vi.fn>) => rpc.mock.calls.filter(([name]) => name === 'collect_day_money').map(([, args]) => args);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterTasks.splice(0);
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
  vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-100123');
  mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: -100123 }, message_id: 7 } });
});

describe('recollectClosedDays', () => {
  it('collects every closed day\'s own money of the date\'s month, later days too, earliest first, and leaves an open day\'s', async () => {
    const { supabase, rpc, ledgerReads, rechecks } = mockSupabase({
      closed: ['2026-12-05', '2026-12-01', '2026-12-02', '2026-12-04'],
      tills: { '2026-12-01': { cash: 40000 }, '2026-12-02': { cash: 330000.6 }, '2026-12-03': { cash: 700000 }, '2026-12-05': { terminal: 9000 } },
    });
    expect(await recollectClosedDays(supabase, CLUB, ['2026-12-03'])).toEqual([
      { date: '2026-12-01', taken: { cash: 40000 } },
      { date: '2026-12-02', taken: { cash: 330000 } },
      { date: '2026-12-05', taken: { terminal: 9000 } },
    ]);
    // The month once, then each day with something to take just before its collect.
    expect(ledgerReads()).toEqual(['2026-12-01', '2026-12-01', '2026-12-02', '2026-12-05'].map((p_date) => ({ p_club_id: CLUB, p_date })));
    expect(rechecks()).toEqual(['2026-12-01', '2026-12-02', '2026-12-05'].map((date) => [['eq', 'club_id', CLUB], ['eq', 'date', date]]));
    expect(collects(rpc)).toEqual([
      expect.objectContaining({ p_club_id: CLUB, p_date: '2026-12-01', p_amounts: { cash: 40000 }, p_comment: null }),
      expect.objectContaining({ p_club_id: CLUB, p_date: '2026-12-02', p_amounts: { cash: 330000 }, p_comment: null }),
      expect.objectContaining({ p_club_id: CLUB, p_date: '2026-12-05', p_amounts: { terminal: 9000 }, p_comment: null }),
    ]);
  });

  it('never takes the bar\'s cash: only closing a day does', async () => {
    const { supabase, rpc } = mockSupabase({ closed: ['2026-12-01', '2026-12-02'], tills: { '2026-12-01': { bar: 300_000 }, '2026-12-02': { cash: 100, bar: 50_000 } } });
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
    expect(collects(failed.rpc)).toEqual([]);
    expect(log).toHaveBeenCalledWith('[collections] collecting a closed day again failed', expect.objectContaining({ date: '2026-12-02', error: 'connection reset' }));
  });

  it('ignores closed days of another month', async () => {
    const { supabase, rpc } = mockSupabase({ closed: ['2026-11-30'], tills: { '2026-11-30': { cash: 1000 }, '2026-12-05': { cash: 1000 } } });
    expect(await recollectClosedDays(supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(collects(rpc)).toEqual([]);
  });

  it('collects each closed day once across dates, earliest first', async () => {
    const { supabase, rpc, ledgerReads } = mockSupabase({
      closed: ['2026-11-15', '2026-12-02', '2026-12-09'],
      tills: { '2026-11-15': { terminal: 50 }, '2026-12-02': { cash: 100 }, '2026-12-09': { card: 200 } },
    });
    const result = await recollectClosedDays(supabase, CLUB, ['2026-12-10', '2026-12-03', '2026-12-04', '2026-11-20', 'not a date']);
    expect(result.map(({ date }) => date)).toEqual(['2026-11-15', '2026-12-02', '2026-12-09']);
    expect(collects(rpc).map((args) => args.p_date)).toEqual(['2026-11-15', '2026-12-02', '2026-12-09']);
    // One read per month, then one per day collected.
    expect(ledgerReads().map((args) => args.p_date)).toEqual(['2026-11-01', '2026-11-15', '2026-12-01', '2026-12-02', '2026-12-09']);
  });

  it('does nothing without valid dates', async () => {
    const { supabase, from, rpc } = mockSupabase({ closed: ['2026-12-01'] });
    expect(await recollectClosedDays(supabase, CLUB, [])).toEqual([]);
    expect(await recollectClosedDays(supabase, CLUB, ['03.12.2026'])).toEqual([]);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('never throws: an unreadable month or a failed collect is logged and skipped', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lookup = mockSupabase({ closedError: { code: '08006', message: 'connection reset' } });
    expect(await recollectClosedDays(lookup.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(collects(lookup.rpc)).toEqual([]);
    expect(log).toHaveBeenCalledWith('[collections] closed days lookup failed', expect.objectContaining({ clubId: CLUB, month: '2026-12' }));

    const collect = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } }, collectError: { code: 'XX000', message: 'boom' } });
    expect(await recollectClosedDays(collect.supabase, CLUB, ['2026-12-03'])).toEqual([]);

    const thrown = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } } });
    const answer = thrown.rpc.getMockImplementation()!;
    thrown.rpc.mockImplementation((name: string, args: Record<string, unknown>) => (
      name === 'collect_day_money' ? Promise.reject(new Error('network down')) : answer(name, args)));
    expect(await recollectClosedDays(thrown.supabase, CLUB, ['2026-12-03'])).toEqual([]);
    expect(log).toHaveBeenCalledWith('[collections] collecting a closed day again failed', expect.objectContaining({ date: '2026-12-02' }));
  });

  it('skips a member without collect rights silently', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const denied = mockSupabase({ closed: ['2026-12-02'], tills: { '2026-12-02': { cash: 100 } }, collectError: { code: '42501', message: 'denied' } });
    expect(await recollectClosedDays(denied.supabase, CLUB, ['2026-12-03'])).toEqual([]);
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
