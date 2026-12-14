import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import type { CollectionBalances } from '@/lib/calculations/collectedMoney';
import { loadBarSummary, loadBarTillNow } from './bar';
import { loadBarTillNow as reportsBarTillNow } from './moneyWhereabouts';

/**
 * The bar's use case (docs/plans/one-bar-use-case.md): the period's report
 * rows and reserve moves and the bar till, read together through their
 * readers, the figures through `buildBarSummary`.
 */

const reads = vi.hoisted(() => ({ rows: vi.fn(), reserveMoves: vi.fn(), balances: vi.fn() }));
vi.mock('@/lib/supabase/financeReportSnapshot', () => ({ loadFinanceReportRows: reads.rows }));
vi.mock('@/lib/supabase/reserveMoves', () => ({ fetchReserveMoves: reads.reserveMoves }));
vi.mock('@/lib/supabase/moneyCollections', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/moneyCollections')>(),
  fetchCollectionBalances: reads.balances,
}));

const db = {} as SupabaseClient;
const CLUB = 'club-1';
const TODAY = '2026-12-14';
const RANGE = { from: '2026-12-01', to: '2026-12-31' };

const balances = (barTill: number): CollectionBalances => ({
  cash: { till: 0, collected: 0 },
  terminal: { till: 0, collected: 0 },
  card: { till: 0, collected: 0 },
  playstation: { till: 0, collected: 0 },
  bar: { till: barTill, collected: 0, monthSales: 1 },
});

const ROWS = {
  cashRows: [],
  stockTotalRows: [{ date: '2026-12-02', bar_income: 8_196_500, bar_cost: 4_922_889 }],
  stockCountRows: [],
  purchaseRows: [{ date: '2026-12-03', quantity: 1, cost_price: 6_606_638 }],
  expenseRows: [
    { date: '2026-12-04', amount: 50_000, payment_source: 'bar', paid_from_reserve: true },
    { date: '2026-12-05', amount: 70_000, payment_source: 'game_club' },
  ],
  debtRows: [],
};
const MOVES = [{ date: '2026-12-06', source: 'bar' as const, method: null, amount: 100_000 }];

beforeEach(() => {
  for (const read of Object.values(reads)) read.mockReset();
  reads.rows.mockResolvedValue({ data: ROWS, error: null });
  reads.reserveMoves.mockResolvedValue(MOVES);
  reads.balances.mockResolvedValue(balances(3_653_353));
});

describe('loadBarSummary', () => {
  it("reads the period's rows, its reserve moves and the till together, scoped to the club and the period", async () => {
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(reads.rows).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to, 'range');
    expect(reads.reserveMoves).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to);
    expect(reads.balances).toHaveBeenCalledWith(db, CLUB, TODAY);
    expect(result).toEqual({
      period: buildBarSummary({ stockRows: ROWS.stockTotalRows, purchaseRows: ROWS.purchaseRows, expenseRows: ROWS.expenseRows, reserveMoves: MOVES }),
      tillNow: 3_653_353,
    });
    expect(result.period).toMatchObject({ profit: 3_223_611, moneyLeft: 1_489_862 });
  });

  it('still gives the period when the till cannot be read', async () => {
    reads.balances.mockRejectedValue(new Error('offline'));
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(result.tillNow).toBeNull();
    expect(result.period.moneyLeft).toBe(1_489_862);
  });

  it('has no till for a club without bar activity', async () => {
    reads.balances.mockResolvedValue({ ...balances(0), bar: { till: 0, collected: 0, monthSales: 0 } });
    expect((await loadBarSummary(db, CLUB, RANGE, TODAY)).tillNow).toBeNull();
  });

  it('rejects when the period cannot be read', async () => {
    reads.rows.mockResolvedValue({ data: null, error: { message: 'snapshot failed' } });
    await expect(loadBarSummary(db, CLUB, RANGE, TODAY)).rejects.toThrow('snapshot failed');
    reads.rows.mockResolvedValue({ data: ROWS, error: null });
    reads.reserveMoves.mockRejectedValue(new Error('moves failed'));
    await expect(loadBarSummary(db, CLUB, RANGE, TODAY)).rejects.toThrow('moves failed');
  });
});

describe('loadBarTillNow', () => {
  it('is the one till read, re-exported for Reports', async () => {
    expect(reportsBarTillNow).toBe(loadBarTillNow);
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(3_653_353);
  });
});
