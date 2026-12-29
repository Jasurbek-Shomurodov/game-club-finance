import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_PERIOD_MONEY_REPORT } from '@/lib/calculations/moneyReportView';
import { NO_MONEY_WHEREABOUTS_READS } from './moneyWhereabouts';
import { loadMoneyNow } from './moneyNow';

/** The figures against Reports' on a real database: src/lib/mcp/server.test.ts. Here: what is read, and a part that is not known. */
const reads = vi.hoisted(() => ({ report: vi.fn(), whereabouts: vi.fn(), exchanges: vi.fn(), dollarExpenses: vi.fn() }));
vi.mock('./moneyReport', () => ({ loadMoneyReport: reads.report }));
vi.mock('./moneyWhereabouts', async (importOriginal) => ({ ...await importOriginal<typeof import('./moneyWhereabouts')>(), readMoneyWhereabouts: reads.whereabouts }));
vi.mock('@/lib/supabase/moneyExchanges', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/moneyExchanges')>(), fetchMoneyExchanges: reads.exchanges, fetchDollarExpenses: reads.dollarExpenses,
}));

const db = {} as SupabaseClient;
const TODAY = '2026-12-13';
const load = (reserve = true) => loadMoneyNow(db, 'club-1', { businessToday: TODAY, reserve });
const barMoneyNow = { till: 5_000, collected: 1_700, shortfall: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { cash } = EMPTY_PERIOD_MONEY_REPORT.paymentMethods;
  reads.report.mockResolvedValue({
    report: { ...EMPTY_PERIOD_MONEY_REPORT, usd: 5, paymentMethods: { ...EMPTY_PERIOD_MONEY_REPORT.paymentMethods, cash: { ...cash, left: 900 } } },
    ledgers: { collectedMoves: [{ kind: 'collect', id: 'c1', date: '2026-12-02', method: 'cash', amount: 100, comment: null, createdBy: null, createdAt: '2026-12-02T09:00:00Z' }] },
  });
  reads.whereabouts.mockResolvedValue({ ...NO_MONEY_WHEREABOUTS_READS, reserveSums: 40, barMoneyNow, barTillOnBalanceDay: 5_000, barCollectedOnBalanceDay: 1_700 });
  reads.exchanges.mockResolvedValue([{ id: 'x', date: '2026-11-02', from_method: 'cash', to_method: 'usd', from_amount: 120_000, to_amount: 10, rate: 12_000 }]);
  reads.dollarExpenses.mockResolvedValue([]);
});

describe('loadMoneyNow', () => {
  it('reads the running month as Reports does and keeps the game club, the bar, the reserve and dollars apart', async () => {
    expect(await load()).toEqual({
      gameClub: {
        withAdmin: { cash: 800, terminal: 0, card: 0, playstation: 0, total: 800 },
        collected: { cash: 100, terminal: 0, card: 0, playstation: 0, total: 100 },
      },
      bar: { till: 5_000, collected: 1_700, shortfall: 0, total: 6_700 },
      reserveSums: 40,
      dollars: 15,
      unavailable: [],
    });
    const period = { from: '2026-12-01', to: TODAY };
    expect(reads.report).toHaveBeenCalledWith(db, 'club-1', period, { dollarAmounts: true, collectedPaid: true, debtsWritten: false });
    expect(reads.whereabouts).toHaveBeenCalledWith(db, 'club-1', { period, businessToday: TODAY, reserve: true });
    expect(reads.exchanges).toHaveBeenCalledWith(db, 'club-1', '2000-01-01', '2026-11-30');
  });

  it('does not miss the reserve for a member who is not an owner', async () => {
    reads.whereabouts.mockResolvedValue({ ...NO_MONEY_WHEREABOUTS_READS, barMoneyNow });
    expect(await load(false)).toMatchObject({ reserveSums: null, unavailable: [] });
  });

  it('names each part it could not read, never as zero', async () => {
    reads.report.mockRejectedValueOnce(new Error('down'));
    expect(await load()).toMatchObject({ gameClub: null, dollars: null, bar: { till: 5_000 }, reserveSums: 40, unavailable: ['gameClub', 'dollars'] });
    reads.whereabouts.mockRejectedValueOnce({ message: 'down' });
    expect(await load()).toMatchObject({ gameClub: { withAdmin: { cash: 800 } }, bar: null, reserveSums: null, unavailable: ['bar', 'reserve'] });
    reads.exchanges.mockRejectedValueOnce('down');
    expect(await load()).toMatchObject({ dollars: null, unavailable: ['dollars'] });
    reads.whereabouts.mockResolvedValueOnce({ ...NO_MONEY_WHEREABOUTS_READS, reserveSums: 0, barMoneyNow: { till: 0, collected: 1_700, shortfall: null } });
    expect(await load()).toMatchObject({ bar: { till: 0, collected: 1_700, shortfall: null, total: null }, reserveSums: 0, unavailable: ['barShortfall'] });
  });
});
