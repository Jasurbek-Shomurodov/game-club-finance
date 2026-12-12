import type { StockPurchaseCostRow } from './barMoney';
import {
  calculateFinancialReportTotals,
  calculateManualIncome,
  sumDebtIncome,
  type DailyCashEntry,
  type FinancialReportExpenseRow,
  type FinancialReportStockRow,
} from './dailyReport';
import type { ReserveMove } from './reserveMoves';

/**
 * The Monthly Report's figures (docs/plans/unified-repositories-use-cases.md,
 * slice 3b): one row per day of the period, each day's totals from
 * `calculateFinancialReportTotals` (the daily report's own formula, over
 * `buildClubMoney`), and the period's totals as the plain sum of its days, so
 * the month equals the sum of its daily reports (MR-R04 to R07). The page and
 * the level-2 agreement test both read it through `loadMonthlyReport`.
 */

type Dated = { date: string };

/** The period's rows the month is built from, as `loadFinanceReportRows(..., 'range')` reads them. */
export interface MonthlyReportRows {
  cashRows: (DailyCashEntry & Dated)[];
  /** One stock total per saved count (no per-product detail). */
  stockTotalRows: (FinancialReportStockRow & Dated)[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: (FinancialReportExpenseRow & Dated)[];
  /** New debts of the period: their principal is Game Club income. */
  debtRows: (Dated & { amount: number })[];
}

export interface MonthlyReportDay {
  date: string;
  manualIncome: number;
  barSales: number;
  debtIncome: number;
  /** Entered income plus debt income. */
  gameClubIncome: number;
  gameClubExpenses: number;
  gameClubProfit: number;
  barCost: number;
  stockPurchaseCost: number;
  barExpenses: number;
  barCashLeft: number;
  barProfit: number;
}

export type MonthlyReportTotals = Omit<MonthlyReportDay, 'date'>;

export interface MonthlyReport {
  /** Newest date first; only dates with any activity. */
  days: MonthlyReportDay[];
  /** The plain sum of `days`, in their order. */
  totals: MonthlyReportTotals;
}

const EMPTY_TOTALS: MonthlyReportTotals = {
  manualIncome: 0,
  barSales: 0,
  debtIncome: 0,
  gameClubIncome: 0,
  gameClubExpenses: 0,
  gameClubProfit: 0,
  barCost: 0,
  stockPurchaseCost: 0,
  barExpenses: 0,
  barCashLeft: 0,
  barProfit: 0,
};

function groupRowsByDate<T extends { date: string }>(items: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const rows = grouped.get(item.date);
    if (rows) rows.push(item);
    else grouped.set(item.date, [item]);
  }
  return grouped;
}

/**
 * One report row per date that has any cash, stock, purchase, expense, debt or
 * bar reserve activity, newest first. Bar cash left counts the day's owner
 * reserve moves (156), so the month adds up to the dashboard's figure.
 */
function buildMonthlyReportDays(data: MonthlyReportRows, reserveMoves: readonly ReserveMove[]): MonthlyReportDay[] {
  const cashByDate = groupRowsByDate(data.cashRows);
  const stockByDate = groupRowsByDate(data.stockTotalRows);
  const purchasesByDate = groupRowsByDate(data.purchaseRows);
  const expensesByDate = groupRowsByDate(data.expenseRows);
  const debtsByDate = groupRowsByDate(data.debtRows);
  const barReserveByDate = groupRowsByDate(reserveMoves.filter((move) => move.source === 'bar'));
  const datesSet = new Set<string>([
    ...cashByDate.keys(),
    ...stockByDate.keys(),
    ...purchasesByDate.keys(),
    ...expensesByDate.keys(),
    ...debtsByDate.keys(),
    ...barReserveByDate.keys(),
  ]);
  const dates = Array.from(datesSet).sort().reverse();

  return dates.map((date) => {
    const cashEntry = cashByDate.get(date)?.[0];
    const manualIncome = cashEntry ? calculateManualIncome(cashEntry) : 0;
    const debtIncome = sumDebtIncome(debtsByDate.get(date) ?? []);
    const totals = calculateFinancialReportTotals({
      manualIncome,
      debtIncome,
      stockRows: stockByDate.get(date) ?? [],
      purchaseRows: purchasesByDate.get(date) ?? [],
      expenseRows: expensesByDate.get(date) ?? [],
      reserveMoves: barReserveByDate.get(date) ?? [],
    });
    return {
      date,
      manualIncome,
      barSales: totals.barSales,
      debtIncome,
      gameClubIncome: totals.gameClubIncome,
      gameClubExpenses: totals.gameClubExpenses,
      gameClubProfit: totals.gameClubProfit,
      barCost: totals.barCost,
      stockPurchaseCost: totals.stockPurchaseCost,
      barExpenses: totals.barExpenses,
      barCashLeft: totals.barCashLeft,
      barProfit: totals.barProfit,
    };
  });
}

/** The period's totals: each figure the plain sum of the day rows, in their order (MR-R06). */
function sumMonthlyReportDays(days: readonly MonthlyReportDay[]): MonthlyReportTotals {
  return days.reduce<MonthlyReportTotals>((sum, row) => ({
    manualIncome: sum.manualIncome + row.manualIncome,
    barSales: sum.barSales + row.barSales,
    debtIncome: sum.debtIncome + row.debtIncome,
    gameClubIncome: sum.gameClubIncome + row.gameClubIncome,
    gameClubExpenses: sum.gameClubExpenses + row.gameClubExpenses,
    gameClubProfit: sum.gameClubProfit + row.gameClubProfit,
    barCost: sum.barCost + row.barCost,
    stockPurchaseCost: sum.stockPurchaseCost + row.stockPurchaseCost,
    barExpenses: sum.barExpenses + row.barExpenses,
    barCashLeft: sum.barCashLeft + row.barCashLeft,
    barProfit: sum.barProfit + row.barProfit,
  }), EMPTY_TOTALS);
}

/** The period's day rows and their totals. */
export function buildMonthlyReport(data: MonthlyReportRows, reserveMoves: readonly ReserveMove[]): MonthlyReport {
  const days = buildMonthlyReportDays(data, reserveMoves);
  return { days, totals: sumMonthlyReportDays(days) };
}

/** The month of no rows: what the page shows before its first load, after a failed one, or with no club. */
export const EMPTY_MONTHLY_REPORT: MonthlyReport = { days: [], totals: EMPTY_TOTALS };
