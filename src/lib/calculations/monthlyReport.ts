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
import type { ShortageSalaryRow } from './shortageCharges';
import { roundMoney } from './roundMoney';

/**
 * The Monthly Report's figures (docs/plans/unified-repositories-use-cases.md,
 * slice 3b): one row per day of the period, each day's totals from
 * `calculateFinancialReportTotals` (the daily report's own formula, over
 * `buildClubMoney`, rounded to the tiyin per day), and the period's totals as
 * the same formula over all of the period's rows in one pass, rounded once
 * (D6), so the month is the Dashboard's and Reports' month to the tiyin and
 * may differ from its day column added up by a tiyin (MR-R04 to R07). The page
 * and the level-2 agreement test both read it through `loadMonthlyReport`.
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
  /** Net of what shortages charged to staff brought back (`barChargedToStaff`). */
  barCost: number;
  /** What bar shortages charged to staff took off `barCost` (the stock rows' `charge_credit`). */
  barChargedToStaff: number;
  /** Shortages repaid from salaries the bar pays: in `barProfit`, no cash. */
  barSalaryRepaidShortages: number;
  /** Shortages repaid from salaries the Game Club pays: in `gameClubProfit`, no cash. */
  gameClubSalaryRepaidShortages: number;
  stockPurchaseCost: number;
  barExpenses: number;
  barCashLeft: number;
  barProfit: number;
}

export type MonthlyReportTotals = Omit<MonthlyReportDay, 'date'>;

export interface MonthlyReport {
  /** Newest date first; only dates with any activity. */
  days: MonthlyReportDay[];
  /** The period in one pass over all its rows (MR-R06): not `days` added up, which can be a tiyin off. */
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
  barChargedToStaff: 0,
  barSalaryRepaidShortages: 0,
  gameClubSalaryRepaidShortages: 0,
  stockPurchaseCost: 0,
  barExpenses: 0,
  barCashLeft: 0,
  barProfit: 0,
};

function groupRowsByDate<T extends { date: string }>(items: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const rows = grouped.get(item.date);
    if (rows) rows.push(item);
    else grouped.set(item.date, [item]);
  }
  return grouped;
}

/** The period's rows by date; a date's first cash entry is the one that counts (MR-R05). */
interface RowsByDate {
  cash: Map<string, (DailyCashEntry & Dated)[]>;
  stock: Map<string, (FinancialReportStockRow & Dated)[]>;
  purchases: Map<string, StockPurchaseCostRow[]>;
  expenses: Map<string, (FinancialReportExpenseRow & Dated)[]>;
  debts: Map<string, (Dated & { amount: number })[]>;
  barReserve: Map<string, ReserveMove[]>;
  repaidShortages: Map<string, ShortageSalaryRow[]>;
}

function groupMonthlyReportRows(data: MonthlyReportRows, reserveMoves: readonly ReserveMove[], shortageSalaryRows: readonly ShortageSalaryRow[]): RowsByDate {
  return {
    cash: groupRowsByDate(data.cashRows),
    stock: groupRowsByDate(data.stockTotalRows),
    purchases: groupRowsByDate(data.purchaseRows),
    expenses: groupRowsByDate(data.expenseRows),
    debts: groupRowsByDate(data.debtRows),
    barReserve: groupRowsByDate(reserveMoves.filter((move) => move.source === 'bar')),
    repaidShortages: groupRowsByDate(shortageSalaryRows),
  };
}

/** Manual income of a date's first cash entry (MR-R05). */
function manualIncomeOn(byDate: RowsByDate, date: string): number {
  const cashEntry = byDate.cash.get(date)?.[0];
  return cashEntry ? calculateManualIncome(cashEntry) : 0;
}

type ReportFigures = Omit<MonthlyReportTotals, 'manualIncome' | 'debtIncome'>;

function pickFigures(totals: ReturnType<typeof calculateFinancialReportTotals>): ReportFigures {
  return {
    barSales: totals.barSales,
    gameClubIncome: totals.gameClubIncome,
    gameClubExpenses: totals.gameClubExpenses,
    gameClubProfit: totals.gameClubProfit,
    barCost: totals.barCost,
    barChargedToStaff: totals.barChargedToStaff,
    barSalaryRepaidShortages: totals.barSalaryRepaidShortages,
    gameClubSalaryRepaidShortages: totals.gameClubSalaryRepaidShortages,
    stockPurchaseCost: totals.stockPurchaseCost,
    barExpenses: totals.barExpenses,
    barCashLeft: totals.barCashLeft,
    barProfit: totals.barProfit,
  };
}

/**
 * One report row per date that has any cash, stock, purchase, expense, debt or
 * bar reserve activity, newest first. Bar cash left counts the day's owner
 * reserve moves (156). Each row is that day's Daily Report, rounded per day.
 */
function buildMonthlyReportDays(byDate: RowsByDate): MonthlyReportDay[] {
  const datesSet = new Set<string>([
    ...byDate.cash.keys(),
    ...byDate.stock.keys(),
    ...byDate.purchases.keys(),
    ...byDate.expenses.keys(),
    ...byDate.debts.keys(),
    ...byDate.barReserve.keys(),
    ...byDate.repaidShortages.keys(),
  ]);
  const dates = Array.from(datesSet).sort().reverse();

  return dates.map((date) => {
    const manualIncome = manualIncomeOn(byDate, date);
    const debtIncome = sumDebtIncome(byDate.debts.get(date) ?? []);
    const totals = calculateFinancialReportTotals({
      manualIncome,
      debtIncome,
      stockRows: byDate.stock.get(date) ?? [],
      purchaseRows: byDate.purchases.get(date) ?? [],
      expenseRows: byDate.expenses.get(date) ?? [],
      reserveMoves: byDate.barReserve.get(date) ?? [],
      shortageSalaryRows: byDate.repaidShortages.get(date) ?? [],
    });
    const { barSales, ...rest } = pickFigures(totals);
    return { date, manualIncome, barSales, debtIncome, ...rest };
  });
}

/**
 * The period's totals (MR-R06, D6): `calculateFinancialReportTotals` once over
 * all of the period's rows (each date's first cash entry, every new debt,
 * stock total, purchase, expense and bar reserve move), each figure rounded to
 * the tiyin once at its end, as the Dashboard and Reports count the month. The
 * day rows are rounded per day, so their column added up can differ by a tiyin.
 */
function buildMonthlyReportTotals(data: MonthlyReportRows, byDate: RowsByDate): MonthlyReportTotals {
  const manualIncome = roundMoney([...byDate.cash.keys()].reduce((sum, date) => sum + manualIncomeOn(byDate, date), 0));
  const debtIncome = roundMoney(sumDebtIncome(data.debtRows));
  const totals = calculateFinancialReportTotals({
    manualIncome,
    debtIncome,
    stockRows: data.stockTotalRows,
    purchaseRows: data.purchaseRows,
    expenseRows: data.expenseRows,
    reserveMoves: [...byDate.barReserve.values()].flat(),
    shortageSalaryRows: [...byDate.repaidShortages.values()].flat(),
  });
  const { barSales, ...rest } = pickFigures(totals);
  return { manualIncome, barSales, debtIncome, ...rest };
}

/** The period's day rows and its totals. */
export function buildMonthlyReport(
  data: MonthlyReportRows,
  reserveMoves: readonly ReserveMove[],
  shortageSalaryRows: readonly ShortageSalaryRow[],
): MonthlyReport {
  const byDate = groupMonthlyReportRows(data, reserveMoves, shortageSalaryRows);
  const days = buildMonthlyReportDays(byDate);
  return { days, totals: buildMonthlyReportTotals(data, byDate) };
}

/** The month of no rows: what the page shows before its first load, after a failed one, or with no club. */
export const EMPTY_MONTHLY_REPORT: MonthlyReport = { days: [], totals: EMPTY_TOTALS };
