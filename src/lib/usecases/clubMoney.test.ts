import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { buildDailyReport } from '@/lib/calculations/dailyReportView';
import { buildMonthlyReport } from '@/lib/calculations/monthlyReport';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { EMPTY_DAILY_REPORT, EMPTY_MONTHLY_REPORT, loadDailyReport, loadMonthlyReport } from './clubMoney';

// The shortages repaid from salary are their own read (`fetchShortageSalaryRows`, tested with it).
const repaid = vi.hoisted(() => ({ rows: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []) }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageSalaryRows: repaid.rows }));
const REPAID = [{ date: '2026-11-02', amount: 30_000, payment_source: 'bar' as const }];

/**
 * The day and month report use case: the two reads the pages made themselves
 * (the report snapshot and the reserve moves), started together, then the
 * pure builders. Every figure is checked against the old pages' path: the
 * same two reads, then the page's own computation (now `buildDailyReport` /
 * `buildMonthlyReport`, whose golden tests hold them to the old page code).
 */

const SNAPSHOT = {
  cashRows: [
    { id: 'c1', club_id: 'club-1', date: '2026-11-02', cash_income: 500_000, terminal_income: 100_000, card_income: 0, playstation_income: 20_000 },
    { id: 'c2', club_id: 'club-1', date: '2026-11-03', cash_income: 300_000, terminal_income: 0, card_income: 50_000, playstation_income: 0 },
  ],
  stockTotalRows: [{ date: '2026-11-02', bar_income: 90_000, bar_cost: 41_666.666666666664 }],
  stockCountRows: [
    { id: 's2', date: '2026-11-02', product_id: 'b', product_name: 'Chips', sort_order: 2, sold_quantity: 3, bar_income: 18_000, bar_cost: 7_536.75, bar_profit: 10_463.25 },
    { id: 's1', date: '2026-11-02', product_id: 'a', product_name: 'Cola', sort_order: 1, sold_quantity: 7, bar_income: 70_000, bar_cost: 35_233.33, bar_profit: 34_766.67 },
  ],
  purchaseRows: [{ id: 'p1', date: '2026-11-03', quantity: 12, cost_price: 4_166.666666666667, product_name: 'Cola' }],
  expenseRows: [
    { id: 'e2', date: '2026-11-02', amount: 25_000, payment_source: 'bar', payment_method: 'cash', created_at: '2026-11-02T12:00:00Z' },
    { id: 'e1', date: '2026-11-02', amount: 40_000, payment_source: 'game_club', payment_method: 'cash', created_at: '2026-11-02T09:00:00Z' },
  ],
  debtRows: [{ id: 'd1', date: '2026-11-03', amount: 200_000 }],
};
const MOVES = [
  { date: '2026-11-02', source: 'bar', method: null, amount: 40_000 },
  { date: '2026-11-03', source: 'game_club', method: 'cash', amount: 100_000 },
];

interface Pending {
  name: string;
  args: Record<string, unknown>;
  resolve: (value: unknown) => void;
}

/** A client whose RPCs stay pending until the test settles them, so it can see what was asked before anything answered. */
function pendingDb() {
  const calls: Pending[] = [];
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => new Promise((resolve) => { calls.push({ name, args, resolve }); }));
  return { db: { rpc } as unknown as SupabaseClient, calls };
}

/** A client that answers each RPC at once. */
function answeringDb(answers: Record<string, { data: unknown; error: unknown }>) {
  const rpc = vi.fn(async (name: string) => answers[name] ?? { data: null, error: null });
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

const ANSWERS = {
  get_finance_report_snapshot: { data: SNAPSHOT, error: null },
  get_reserve_moves: { data: MOVES, error: null },
};

/** The two reads exactly as the old pages made them. */
async function oldPageReads(db: SupabaseClient, from: string, to: string, detail: 'day' | 'range') {
  const [result, reserveMoves] = await Promise.all([
    loadFinanceReportRows(db, 'club-1', from, to, detail),
    fetchReserveMoves(db, 'club-1', from, to),
  ]);
  if (!result.data) throw new Error(result.error?.message);
  return { rows: result.data, reserveMoves };
}

describe('loadDailyReport', () => {
  it('starts both reads at once, for the one day, with per-product stock counts (DR-R17)', async () => {
    const { db, calls } = pendingDb();
    const loading = loadDailyReport(db, 'club-1', '2026-11-02');
    await Promise.resolve();
    expect(calls.map((call) => [call.name, call.args])).toEqual([
      ['get_finance_report_snapshot', { p_club_id: 'club-1', p_range_from: '2026-11-02', p_range_to: '2026-11-02', p_sections: ['cash', 'stock_counts', 'purchases', 'expenses', 'debts'] }],
      ['get_reserve_moves', { p_club_id: 'club-1', p_from: '2026-11-02', p_to: '2026-11-02' }],
    ]);
    calls[0].resolve({ data: SNAPSHOT, error: null });
    calls[1].resolve({ data: MOVES, error: null });
    await expect(loading).resolves.toMatchObject({ hasData: true });
  });

  it('returns what the old page computed from the same reads', async () => {
    const { db } = answeringDb(ANSWERS);
    const { rows, reserveMoves } = await oldPageReads(db, '2026-11-02', '2026-11-02', 'day');
    const report = await loadDailyReport(db, 'club-1', '2026-11-02');
    expect(report).toStrictEqual(buildDailyReport(rows, reserveMoves, []));
    // Products in their configured order, expenses in the order they were recorded (the reader's sort).
    expect(report.stockCounts.map((row) => row.product_name)).toEqual(['Cola', 'Chips']);
    expect(report.expenses.map((row) => row.id)).toEqual(['e1', 'e2']);
    // The bar's 40 000 into the reserve comes off its cash left.
    expect(report.totals.barCashLeft).toBe(buildDailyReport(rows, [], []).totals.barCashLeft - 40_000);
  });

  it("reads the day's shortages repaid from salary: they lower bar profit, never its cash left", async () => {
    const { db } = answeringDb(ANSWERS);
    repaid.rows.mockResolvedValueOnce(REPAID);
    const report = await loadDailyReport(db, 'club-1', '2026-11-02');
    expect(repaid.rows).toHaveBeenLastCalledWith(db, 'club-1', '2026-11-02', '2026-11-02');
    const without = buildDailyReport((await oldPageReads(db, '2026-11-02', '2026-11-02', 'day')).rows, report.reserveMoves, []);
    expect(report.totals.barSalaryRepaidShortages).toBe(30_000);
    expect(report.totals.barProfit).toBeCloseTo(without.totals.barProfit - 30_000, 6);
    expect(report.totals.barCashLeft).toBe(without.totals.barCashLeft);
  });

  it('throws when the report rows cannot be read, with the database message', async () => {
    const { db } = answeringDb({ ...ANSWERS, get_finance_report_snapshot: { data: null, error: { code: '42501', message: 'Not authorized' } } });
    await expect(loadDailyReport(db, 'club-1', '2026-11-02')).rejects.toThrow('Not authorized');
  });

  it('throws when the reserve moves fail, and reads a database without them as no moves', async () => {
    const failing = answeringDb({ ...ANSWERS, get_reserve_moves: { data: null, error: { code: '42501', message: 'Reserve refused' } } });
    await expect(loadDailyReport(failing.db, 'club-1', '2026-11-02')).rejects.toThrow('Reserve refused');
    const before156 = answeringDb({ ...ANSWERS, get_reserve_moves: { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_reserve_moves' } } });
    await expect(loadDailyReport(before156.db, 'club-1', '2026-11-02')).resolves.toMatchObject({ reserveMoves: [] });
  });

  it('a superseded request computes nothing and returns the empty day', async () => {
    const { db } = answeringDb(ANSWERS);
    await expect(loadDailyReport(db, 'club-1', '2026-11-02', { isCurrent: () => false })).resolves.toBe(EMPTY_DAILY_REPORT);
    expect(EMPTY_DAILY_REPORT).toMatchObject({ cashEntry: null, manualIncome: 0, debtIncome: 0, hasData: false });
  });
});

describe('loadMonthlyReport', () => {
  it('starts both reads at once, for the whole range, with stock totals only (MR-R14)', async () => {
    const { db, calls } = pendingDb();
    const loading = loadMonthlyReport(db, 'club-1', { from: '2026-11-01', to: '2026-11-30' });
    await Promise.resolve();
    expect(calls.map((call) => [call.name, call.args])).toEqual([
      ['get_finance_report_snapshot', { p_club_id: 'club-1', p_range_from: '2026-11-01', p_range_to: '2026-11-30', p_sections: ['cash', 'stock_totals', 'purchases', 'expenses', 'debts'] }],
      ['get_reserve_moves', { p_club_id: 'club-1', p_from: '2026-11-01', p_to: '2026-11-30' }],
    ]);
    calls[0].resolve({ data: SNAPSHOT, error: null });
    calls[1].resolve({ data: MOVES, error: null });
    await expect(loading).resolves.toMatchObject({ days: [{ date: '2026-11-03' }, { date: '2026-11-02' }] });
  });

  it('returns what the old page computed from the same reads', async () => {
    const { db } = answeringDb(ANSWERS);
    const { rows, reserveMoves } = await oldPageReads(db, '2026-11-01', '2026-11-30', 'range');
    expect(await loadMonthlyReport(db, 'club-1', { from: '2026-11-01', to: '2026-11-30' })).toStrictEqual(buildMonthlyReport(rows, reserveMoves, []));
  });

  it('throws when the report rows cannot be read', async () => {
    const { db } = answeringDb({ ...ANSWERS, get_finance_report_snapshot: { data: null, error: { code: '42501', message: 'Not authorized' } } });
    await expect(loadMonthlyReport(db, 'club-1', { from: '2026-11-01', to: '2026-11-30' })).rejects.toThrow('Not authorized');
  });

  it('a superseded request computes nothing and returns the empty month', async () => {
    const { db } = answeringDb(ANSWERS);
    await expect(loadMonthlyReport(db, 'club-1', { from: '2026-11-01', to: '2026-11-30' }, { isCurrent: () => false })).resolves.toBe(EMPTY_MONTHLY_REPORT);
  });
});
