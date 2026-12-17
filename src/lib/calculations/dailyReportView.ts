import type { StockPurchaseCostRow } from './barMoney';
import {
  calculateFinancialReportTotals,
  calculateManualIncome,
  sumDebtIncome,
  type DailyCashEntry,
  type FinancialReportExpenseRow,
  type FinancialReportStockRow,
  type FinancialReportTotals,
} from './dailyReport';
import type { ReserveMove } from './reserveMoves';
import type { ShortageSalaryRow } from './shortageCharges';

/**
 * The Daily Report's figures (docs/plans/unified-repositories-use-cases.md,
 * slice 3b): the day's records as the page lists them, and every card from one
 * `calculateFinancialReportTotals` call over them (DR-R06 to R10). The page
 * reads it through `loadDailyReport`, as does the test checklist's "report
 * path" side.
 */

/** The day's rows, as `loadFinanceReportRows(..., 'day')` reads them (per-product stock counts). */
export interface DailyReportRows {
  cashRows: DailyCashEntry[];
  stockCountRows: FinancialReportStockRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: FinancialReportExpenseRow[];
  /** The day's new debts: their principal is debt income. */
  debtRows: { amount: number }[];
}

export interface DailyReport<R extends DailyReportRows = DailyReportRows> {
  /** The day's first cash entry, or null without one. */
  cashEntry: R['cashRows'][number] | null;
  stockCounts: R['stockCountRows'];
  stockPurchases: R['purchaseRows'];
  expenses: R['expenseRows'];
  /** New debt principal of the day (not payments). */
  debtIncome: number;
  /** The day's owner reserve moves (156): bar cash left counts them as the dashboard does. */
  reserveMoves: ReserveMove[];
  /** The day's shortages repaid from salary: each side's profit, no cash. */
  shortageSalaryRows: ShortageSalaryRow[];
  /** `calculateManualIncome` of the cash entry, 0 without one. */
  manualIncome: number;
  totals: FinancialReportTotals;
  /** Any cash entry, stock count, purchase, expense, debt income or bar reserve move (a bar reserve move alone still counts, DR-R30). */
  hasData: boolean;
}

/** The day's report from its rows, reserve moves and shortages repaid from salary. */
export function buildDailyReport<R extends DailyReportRows>(rows: R, reserveMoves: ReserveMove[], shortageSalaryRows: ShortageSalaryRow[]): DailyReport<R> {
  const cashEntry = rows.cashRows[0] ?? null;
  const stockCounts = rows.stockCountRows;
  const stockPurchases = rows.purchaseRows;
  const expenses = rows.expenseRows;
  const debtIncome = sumDebtIncome(rows.debtRows);
  const manualIncome = cashEntry ? calculateManualIncome(cashEntry) : 0;

  const totals = calculateFinancialReportTotals({
    manualIncome,
    debtIncome,
    stockRows: stockCounts,
    purchaseRows: stockPurchases,
    expenseRows: expenses,
    reserveMoves,
    shortageSalaryRows,
  });

  // A bar reserve move alone still changes the day's bar cash left.
  const hasBarReserveMove = reserveMoves.some((move) => move.source === 'bar');
  const hasData = cashEntry !== null || stockCounts.length > 0 || stockPurchases.length > 0 || expenses.length > 0 || debtIncome > 0 || hasBarReserveMove
    || shortageSalaryRows.length > 0;
  return { cashEntry, stockCounts, stockPurchases, expenses, debtIncome, reserveMoves, shortageSalaryRows, manualIncome, totals, hasData };
}
