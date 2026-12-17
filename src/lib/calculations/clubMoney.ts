import { buildBarSummary, type BarSalesRow, type BarSummaryShortageSalaryRow, type StockPurchaseCostRow } from './barSummary';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import { roundMoneyFields } from './roundMoney';

/**
 * One period's Game Club and Bar money, computed once
 * (docs/plans/unified-repositories-use-cases.md, slice 3a). The Dashboard,
 * Financial Analysis and Telegram (`calculateDashboardTotals`) and the daily
 * and monthly reports, Daily Cash and the Dashboard's day sheet
 * (`calculateFinancialReportTotals`) both take their totals from
 * `buildClubMoney`, so a formula fix lands in every one of them. The game club
 * and the bar are separate businesses: every figure belongs to one side and
 * none adds the two together (`totalExpenses` exists only for category
 * breakdowns).
 */

/** A saved stock count as the period's bar figures read it. */
export interface ClubMoneyStockRow extends BarSalesRow {
  /** Cost of goods sold, already less `charge_credit`. */
  bar_cost: number;
  /** What bar shortages charged to staff took off the row's write-off cost (228); absent: none. */
  charge_credit?: number | null;
  /** Units sold; only the per-product rows of a day carry it. */
  sold_quantity?: number | null;
  /** Sales minus cost of the units sold; only the per-product rows of a day carry it. */
  bar_profit?: number | null;
}

/** An expense as the period's totals read it: who paid it, and whether the owner reserve did (136, 143). */
export interface ClubMoneyExpenseRow {
  amount: number;
  payment_source?: 'game_club' | 'bar' | null;
  /** Paid from the owner reserve's sums (136): it takes nothing from either side's money left (156). */
  paid_from_reserve?: boolean | null;
  /** `usd` marks a purchase the reserve's dollars paid (143). */
  payment_method?: string | null;
}

/** The period's rows, each side's own. */
export interface ClubMoneyRows {
  /** Game Club takings of the period's daily cash entries: cash + terminal + card + PlayStation. */
  collected: number;
  /** New debt principal of the period: Game Club income, though no cash came in. */
  debtIncome?: number;
  /** Debt payments received in the period: cash the Game Club took in. Only money left reads it. */
  debtPaymentsCollected?: number;
  stockRows: readonly ClubMoneyStockRow[];
  purchaseRows: readonly StockPurchaseCostRow[];
  expenseRows: readonly ClubMoneyExpenseRow[];
  /** Money moved into or out of the owner reserve in the period (156); only money left reads them. */
  reserveMoves?: readonly ReserveMove[];
  /**
   * Shortages repaid from salary in the period (`shortageSalaryRows`): a
   * salary expense of the side that pays the employee, with no cash moving.
   * They lower that side's profit only, never its money left.
   */
  shortageSalaryRows: readonly BarSummaryShortageSalaryRow[];
}

export interface ClubMoney {
  /** Collections plus new debt principal. */
  gameClubIncome: number;
  /** Every expense the Bar did not pay, whichever Game Club money (or the reserve) paid it. */
  gameClubExpenses: number;
  /** Shortages repaid from salaries the Game Club pays: in its profit, not its money left. */
  gameClubSalaryRepaidShortages: number;
  /** Accounting result: income minus Game Club expenses minus `gameClubSalaryRepaidShortages`. */
  gameClubProfit: number;
  /**
   * Cash left: collections plus debt payments minus Game Club expenses, minus
   * the net money put into the owner reserve; a purchase the reserve paid takes
   * nothing from it (156). Exchanges between methods never change it.
   */
  gameClubMoneyLeft: number;
  /** Gross bar revenue recorded by closing stock. */
  barSales: number;
  /** Cost of the products sold, promo giveaways and write-offs in the period, less `barChargedToStaff`. */
  barCost: number;
  /** What bar shortages charged to staff took off `barCost` (the stock rows' `charge_credit`). */
  barChargedToStaff: number;
  /** Units the bar sold, summed over the stock rows that carry a quantity. */
  barUnitsSold: number;
  /** Bar sales minus cost of goods, summed from the stock rows' own profit (before bar expenses). */
  barGrossProfit: number;
  /** Stock bought for the bar at cost, from `STOCK_PURCHASE_DEDUCTION_START_DATE` on. */
  stockPurchaseCost: number;
  /** Expenses paid from bar money, the reserve's part included. */
  barExpenses: number;
  /** Shortages repaid from salaries the bar pays: in its profit, not its money left. */
  barSalaryRepaidShortages: number;
  /** Accounting result: sales minus cost of goods sold minus bar expenses minus `barSalaryRepaidShortages`. */
  barProfit: number;
  /**
   * Bar cash left (`buildBarSummary`'s `moneyLeft`): sales minus stock purchases,
   * the expenses the bar paid and its net deposits into the owner reserve.
   */
  barMoneyLeft: number;
  /** Every expense, whichever side paid it; for expense-category breakdowns only, never a club + bar figure. */
  totalExpenses: number;
}

/** An expense paid from bar money; anything else (including no source) is game-club money. */
export function isBarPaidExpense(row: { payment_source?: string | null }): boolean {
  return row.payment_source === 'bar';
}

/** Debt income of a period: the amounts of its debt rows, with a missing amount read as zero. */
export function sumDebtIncome(rows: ReadonlyArray<{ amount?: number | string | null }>): number {
  return rows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
}

function sumAmounts<T extends { amount?: number | string | null }>(rows: readonly T[], keep: (row: T) => boolean = () => true): number {
  return rows.reduce((sum, row) => (keep(row) ? sum + Number(row.amount ?? 0) : sum), 0);
}

/** Every money figure of `ClubMoney`: all but the units sold. */
const CLUB_MONEY_FIELDS = [
  'gameClubIncome', 'gameClubExpenses', 'gameClubSalaryRepaidShortages', 'gameClubProfit', 'gameClubMoneyLeft',
  'barSales', 'barCost', 'barChargedToStaff', 'barGrossProfit', 'stockPurchaseCost', 'barExpenses',
  'barSalaryRepaidShortages', 'barProfit', 'barMoneyLeft', 'totalExpenses',
] as const satisfies readonly (keyof ClubMoney)[];

/**
 * The period's Game Club and Bar money from its rows: the one formula every
 * totals surface uses. Each figure is rounded to the tiyin at its end
 * (`roundMoney`, D6). A period's total is one call over all of its rows, not
 * days already rounded added up (those can be a tiyin off).
 */
export function buildClubMoney({
  collected,
  debtIncome = 0,
  debtPaymentsCollected = 0,
  stockRows,
  purchaseRows,
  expenseRows,
  reserveMoves = [],
  shortageSalaryRows,
}: ClubMoneyRows): ClubMoney {
  // Every bar figure from the one bar function (docs/plans/one-bar-use-case.md), already rounded.
  const bar = buildBarSummary({ stockRows, purchaseRows, expenseRows, reserveMoves, shortageSalaryRows });
  const totalExpenses = sumAmounts(expenseRows);
  const barExpenses = sumAmounts(expenseRows, isBarPaidExpense);
  const gameClubExpenses = totalExpenses - barExpenses;
  // Money left keeps the reserve out (156): purchases it paid stay in expenses
  // and profit, but take nothing from the side; money put into it leaves the side.
  const reservePaidGameClub = sumAmounts(expenseRows, (row) => isReservePaidExpense(row) && !isBarPaidExpense(row));
  const gameClubIncome = collected + debtIncome;
  // Shortages repaid from salary: a salary expense with no cash (shortage-charge-bar-cost-credit.md); the bar's are in `bar.profit`.
  const gameClubSalaryRepaidShortages = sumAmounts(shortageSalaryRows, (row) => !isBarPaidExpense(row));

  return roundMoneyFields({
    gameClubIncome,
    gameClubExpenses,
    gameClubSalaryRepaidShortages,
    gameClubProfit: gameClubIncome - gameClubExpenses - gameClubSalaryRepaidShortages,
    gameClubMoneyLeft: collected + debtPaymentsCollected - gameClubExpenses
      + reservePaidGameClub - reservedNetBy(reserveMoves, 'game_club'),
    barSales: bar.sales,
    barCost: bar.goodsCost,
    barChargedToStaff: bar.chargedToStaff,
    barUnitsSold: stockRows.reduce((sum, row) => sum + Number(row.sold_quantity ?? 0), 0),
    barGrossProfit: stockRows.reduce((sum, row) => sum + Number(row.bar_profit ?? 0), 0),
    stockPurchaseCost: bar.purchases,
    barExpenses: bar.expenses,
    barSalaryRepaidShortages: bar.salaryRepaidShortages,
    barProfit: bar.profit,
    barMoneyLeft: bar.moneyLeft,
    totalExpenses,
  }, CLUB_MONEY_FIELDS);
}
