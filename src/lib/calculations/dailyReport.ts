import { calculateGameClubIncome } from './dailyCash';
import type { StockPurchaseCostRow } from './barMoney';
import type { BarSummaryShortageSalaryRow } from './barSummary';
import { qrIncomeOf, type QrIncomeRow } from './qrMoney';
import { buildClubMoney, sumDebtIncome, type ClubMoneyExpenseRow, type ClubMoneyStockRow } from './clubMoney';
import type { ReserveMove } from './reserveMoves';

export { sumDebtIncome };

export interface DailyCashEntry extends QrIncomeRow {
  cash_income: number;
  terminal_income: number;
  card_income: number;
  playstation_income?: number;
}

export type FinancialReportStockRow = ClubMoneyStockRow;

export type FinancialReportExpenseRow = ClubMoneyExpenseRow;

export interface FinancialReportInput {
  manualIncome: number;
  debtIncome?: number;
  stockRows: FinancialReportStockRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: FinancialReportExpenseRow[];
  /** Money moved into or out of the owner reserve in the period (156); only bar cash left reads them. */
  reserveMoves?: readonly ReserveMove[];
  /** Shortages repaid from salary in the period (`fetchShortageSalaryRows`): each side's profit only. */
  shortageSalaryRows: readonly BarSummaryShortageSalaryRow[];
}

export interface FinancialReportTotals {
  manualIncome: number;
  debtIncome: number;
  /** Everything the game club took in: the day's entered income plus debt income. */
  gameClubIncome: number;
  /** Units the bar sold, summed over the stock rows that carry a quantity. */
  barUnitsSold: number;
  /** Bar sales minus cost of goods, summed from the stock rows' own profit (before bar expenses). */
  barGrossProfit: number;
  /** Gross bar revenue recorded by closing stock. */
  barSales: number;
  /** Cost of the products sold, giveaways and write-offs during the report period, less `barChargedToStaff`. */
  barCost: number;
  /** What bar shortages charged to staff took off `barCost` (the stock rows' `charge_credit`). */
  barChargedToStaff: number;
  /** Shortages repaid from salaries the bar pays: in `barProfit`, no cash. */
  barSalaryRepaidShortages: number;
  /** Shortages repaid from salaries the Game Club pays: in `gameClubProfit`, no cash. */
  gameClubSalaryRepaidShortages: number;
  /** Inventory cash outflow included in bar money from the configured cutoff date. */
  stockPurchaseCost: number;
  barExpenses: number;
  /** Expenses paid from game-club money. */
  gameClubExpenses: number;
  /**
   * Bar cash left after inventory purchases, the expenses the bar paid and its
   * net deposits into the owner reserve; a purchase the reserve paid takes
   * nothing from it. The same figure as the dashboard and bar money details.
   */
  barCashLeft: number;
  /**
   * The game club and the bar are separate businesses; their money is never
   * added together. Game club: collections plus new debts minus its expenses.
   */
  gameClubProfit: number;
  /** Bar: sales minus cost of goods sold and expenses paid by the bar. */
  barProfit: number;
}

export function calculateManualIncome(entry: DailyCashEntry): number {
  return calculateGameClubIncome({
    cashIncome: entry.cash_income,
    terminalIncome: entry.terminal_income,
    cardIncome: entry.card_income,
    playstationIncome: entry.playstation_income ?? 0,
    qrIncome: qrIncomeOf(entry),
  });
}

/**
 * The report's totals: `buildClubMoney`, the formula the dashboard's totals
 * use too, keeping the game club and the bar separate. Inventory purchases and
 * owner reserve moves affect bar cash left; cost of goods sold affects
 * accounting profit.
 */
export function calculateFinancialReportTotals({
  manualIncome,
  debtIncome = 0,
  stockRows,
  purchaseRows,
  expenseRows,
  reserveMoves = [],
  shortageSalaryRows,
}: FinancialReportInput): FinancialReportTotals {
  const money = buildClubMoney({ collected: manualIncome, debtIncome, stockRows, purchaseRows, expenseRows, reserveMoves, shortageSalaryRows });

  return {
    manualIncome,
    debtIncome,
    gameClubIncome: money.gameClubIncome,
    barUnitsSold: money.barUnitsSold,
    barGrossProfit: money.barGrossProfit,
    barSales: money.barSales,
    barCost: money.barCost,
    barChargedToStaff: money.barChargedToStaff,
    barSalaryRepaidShortages: money.barSalaryRepaidShortages,
    gameClubSalaryRepaidShortages: money.gameClubSalaryRepaidShortages,
    stockPurchaseCost: money.stockPurchaseCost,
    barExpenses: money.barExpenses,
    gameClubExpenses: money.gameClubExpenses,
    barCashLeft: money.barMoneyLeft,
    gameClubProfit: money.gameClubProfit,
    barProfit: money.barProfit,
  };
}
