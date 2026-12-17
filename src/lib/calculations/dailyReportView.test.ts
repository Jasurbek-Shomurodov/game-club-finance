import { describe, expect, it } from 'vitest';
import { calculateFinancialReportTotals, calculateManualIncome, sumDebtIncome } from './dailyReport';
import { buildDailyReport as buildDailyReportOf, type DailyReportRows } from './dailyReportView';
import type { ReserveMove } from './reserveMoves';
import type { FinanceReportRows, FinanceStockCountRow } from '@/lib/supabase/financeReportSnapshot';
import type { DailyCashEntry, Expense, StockPurchase } from '@/types';

/** These days have no shortage repaid from salary (the old page had none to read). */
const buildDailyReport = <R extends DailyReportRows>(rows: R, reserveMoves: ReserveMove[]) => buildDailyReportOf(rows, reserveMoves, []);

/**
 * Golden test for the Daily Report's figures moving out of the page
 * (docs/plans/unified-repositories-use-cases.md, slice 3b). `oldDailyReport`
 * is `DailyReportPage.tsx` as it stood on 13 December 2026 (HEAD 40fbf0f),
 * copied verbatim: what its `loadReport` returned from the day's rows and
 * reserve moves, then what its render derived from that (manual income, the
 * one `calculateFinancialReportTotals` call, the empty-day test).
 * `buildDailyReport` must return every one of those values, to the last bit.
 */

// --- The oracle: verbatim copies of the old page code. ---

interface DailyReportData {
  cashEntry: DailyCashEntry | null;
  stockCounts: FinanceStockCountRow[];
  stockPurchases: StockPurchase[];
  expenses: Expense[];
  debtIncome: number;
  /** The day's owner reserve moves (156): bar cash left counts them as the dashboard does. */
  reserveMoves: ReserveMove[];
}

function oldDailyReport(data: FinanceReportRows, reserveMoves: ReserveMove[]) {
  // `loadReport`, after its two reads.
  const loaded: DailyReportData = {
    cashEntry: data.cashRows[0] ?? null,
    stockCounts: data.stockCountRows,
    stockPurchases: data.purchaseRows,
    expenses: data.expenseRows,
    debtIncome: sumDebtIncome(data.debtRows),
    reserveMoves,
  };
  // The render.
  const { cashEntry, stockCounts, stockPurchases, expenses, debtIncome } = loaded;
  const manualIncome = cashEntry ? calculateManualIncome(cashEntry) : 0;

  const reportTotals = calculateFinancialReportTotals({
    manualIncome,
    debtIncome,
    stockRows: stockCounts,
    purchaseRows: stockPurchases,
    expenseRows: expenses,
    reserveMoves,
    shortageSalaryRows: [],
  });

  // A bar reserve move alone still changes the day's bar cash left.
  const hasBarReserveMove = reserveMoves.some((move) => move.source === 'bar');
  const hasData = cashEntry !== null || stockCounts.length > 0 || stockPurchases.length > 0 || expenses.length > 0 || debtIncome > 0 || hasBarReserveMove;
  // The day's shortages repaid from salary (228) came after this page: none here.
  return { ...loaded, shortageSalaryRows: [], manualIncome, totals: reportTotals, hasData };
}

// --- Days to compare on. ---

const DATE = '2026-07-02';
const at = `${DATE}T10:00:00Z`;

const cash = (amounts: [number, number, number, number], id = 'c1'): DailyCashEntry => ({
  id, club_id: 'club', date: DATE, cash_income: amounts[0], terminal_income: amounts[1], card_income: amounts[2], playstation_income: amounts[3],
  comment: 'Shift', created_by: null, created_at: at, updated_at: at,
});

const count = (id: string, sold: number, salePrice: number, costPrice: number): FinanceStockCountRow => ({
  id, club_id: 'club', date: DATE, product_id: id, previous_stock: 100, added_today: 0, closing_stock: 100 - sold, sold_quantity: sold,
  sale_price: salePrice, cost_price: costPrice, bar_income: sold * salePrice, bar_cost: sold * costPrice, bar_profit: sold * (salePrice - costPrice),
  created_by: null, created_at: at, product_name: id, sort_order: null,
} as FinanceStockCountRow);

const purchase = (id: string, quantity: number, costPrice: number) => ({
  id, club_id: 'club', date: DATE, product_id: 'cola', quantity, cost_price: costPrice, sale_price: null, payment_method: 'cash',
  comment: null, created_by: null, created_at: at, product_name: 'Cola',
});

const expense = (id: string, amount: number, extra: Partial<Expense> = {}): Expense => ({
  id, club_id: 'club', date: DATE, amount, category: 'supplies', comment: null, payment_method: 'cash', payment_source: 'game_club',
  created_by: null, created_at: at, ...extra,
} as Expense);

const NO_ROWS: FinanceReportRows = { cashRows: [], stockTotalRows: [], stockCountRows: [], purchaseRows: [], expenseRows: [], debtRows: [] };

const DAYS: [string, FinanceReportRows, ReserveMove[]][] = [
  ['a full day with fractional costs', {
    cashRows: [cash([700_000, 200_000, 150_000, 40_000]), cash([1, 1, 1, 1], 'c2')],
    stockTotalRows: [],
    stockCountRows: [count('cola', 12, 10_000, 5_033.333333333333), count('chips', 7, 6_000, 2_512.25)],
    purchaseRows: [purchase('p1', 24, 4_166.666666666667), purchase('p2', 6, 7_000)],
    expenseRows: [
      expense('e1', 40_000),
      expense('e2', 25_000, { payment_source: 'bar' }),
      expense('e3', 300_000, { paid_from_reserve: true }),
      expense('e4', 240_000, { payment_method: 'usd' }),
      expense('e5', 15_000, { payment_source: 'bar', paid_from_reserve: true }),
      expense('e6', 70_000, { paid_from_collected: true }),
    ],
    debtRows: [{ id: 'd1', date: DATE, amount: 200_000 }, { id: 'd2', date: DATE, amount: 50_000 }],
  }, [
    { date: DATE, source: 'bar', method: null, amount: 40_000 },
    { date: DATE, source: 'game_club', method: 'cash', amount: 400_000 },
  ]],
  ['an empty day', NO_ROWS, []],
  ['a day with only a bar reserve move', NO_ROWS, [{ date: DATE, source: 'bar', method: null, amount: -10_000 }]],
  ['a day with only a Game Club reserve move', NO_ROWS, [{ date: DATE, source: 'game_club', method: 'cash', amount: 10_000 }]],
  ['a day with only new debts', { ...NO_ROWS, debtRows: [{ id: 'd1', date: DATE, amount: 80_000 }] }, []],
  ['a day with only a zero debt', { ...NO_ROWS, debtRows: [{ id: 'd1', date: DATE, amount: 0 }] }, []],
  ['a day with only a purchase', { ...NO_ROWS, purchaseRows: [purchase('p1', 3, 1_234.5)] }, []],
  ['the bar\'s first day', { ...NO_ROWS, stockCountRows: [count('cola', 5, 10_000, 5_000)], purchaseRows: [purchase('p1', 10, 5_000)] }, []],
];

describe('golden: buildDailyReport returns what DailyReportPage computed', () => {
  it.each(DAYS)('%s', (_, rows, reserveMoves) => {
    expect(buildDailyReport(rows, reserveMoves)).toStrictEqual(oldDailyReport(rows, reserveMoves));
  });

  it('lists the records as read: the first cash entry, the stock counts, purchases and expenses themselves', () => {
    const [, rows, moves] = DAYS[0];
    const report = buildDailyReport(rows, moves);
    expect(report.cashEntry).toBe(rows.cashRows[0]);
    expect(report.stockCounts).toBe(rows.stockCountRows);
    expect(report.expenses).toBe(rows.expenseRows);
    expect(report.manualIncome).toBe(1_090_000);
    expect(report.debtIncome).toBe(250_000);
  });

  it('shows the report for a bar reserve move alone, not for a Game Club one (DR-R30)', () => {
    expect(buildDailyReport(NO_ROWS, [{ date: DATE, source: 'bar', method: null, amount: 5_000 }]).hasData).toBe(true);
    expect(buildDailyReport(NO_ROWS, [{ date: DATE, source: 'game_club', method: 'cash', amount: 5_000 }]).hasData).toBe(false);
  });
});
