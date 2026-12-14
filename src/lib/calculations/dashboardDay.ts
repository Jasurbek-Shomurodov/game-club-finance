import { calculateFinancialReportTotals, sumDebtIncome } from './dailyReport';
import { dayIncomeAndReceived } from './dayIncome';
import { sumGameClubRows } from './dashboardMetrics';
import type { AnalysisLedgers } from './financialAnalysis';

/** The game club's side of one day. */
export interface DashboardDayGameClub {
  /** A daily cash entry or a new debt exists that day; without one the day has no income figures to show. */
  recorded: boolean;
  cash: number;
  terminal: number;
  card: number;
  /** PlayStation money, collected with the day's cash. */
  playstation: number;
  /** Principal of the debts issued that day; it counts as income. */
  debtIncome: number;
  /** The payment methods, PlayStation and new debts together: the day's point on the dashboard charts (`dayIncomeAndReceived`). */
  income: number;
  /** Money in: the payment methods, PlayStation and the debt payments received that day (`dayIncomeAndReceived`, D8). */
  received: number;
  /** The debt payments received that day, part of `received`. */
  debtsPaidBack: number;
  /** Every expense dated that day that the bar did not pay. */
  expenses: number;
  profit: number;
}

/** The bar's side of one day. */
export interface DashboardDayBar {
  /** A closing stock count exists that day. */
  recorded: boolean;
  sales: number;
  /** Cost of the goods sold that day. */
  cost: number;
  /** Expenses dated that day that the bar paid. */
  expenses: number;
  /** Accounting profit: sales minus cost of goods and bar-paid expenses (not bar cash left). */
  profit: number;
}

/** One day of the dashboard's month. The game club and the bar are separate businesses and are never added together. */
export interface DashboardDaySummary {
  date: string;
  gameClub: DashboardDayGameClub;
  bar: DashboardDayBar;
}

/**
 * What a tapped day on the dashboard's trend charts is made of, from the same
 * in-range rows the cards and charts read. Income and money received are
 * `dayIncomeAndReceived`, the one day function Reports' day reads too (D8);
 * expenses and profit are the daily report's own totals
 * (`calculateFinancialReportTotals`) over the day's rows, so `gameClub.income`
 * equals the day's `gameClubIncome` in `buildPeriodTrend` and `bar.sales` its
 * `barSales`.
 */
export function buildDashboardDaySummary(
  ledgers: Pick<AnalysisLedgers, 'cashRows' | 'stockRows' | 'expenseRows' | 'debtRows' | 'debtPaymentRows'>,
  date: string,
): DashboardDaySummary {
  const cashRows = ledgers.cashRows.filter((row) => row.date === date);
  const stockRows = ledgers.stockRows.filter((row) => row.date === date);
  const debtRows = ledgers.debtRows.filter((row) => row.date === date);
  const debtPaymentRows = ledgers.debtPaymentRows.filter((row) => row.date === date);
  const expenseRows = ledgers.expenseRows.filter((row) => row.date === date);

  const collected = sumGameClubRows(cashRows);
  const money = dayIncomeAndReceived({ cashRows, debtRows, debtPaymentRows });
  const totals = calculateFinancialReportTotals({
    manualIncome: collected.gameClubIncome,
    debtIncome: sumDebtIncome(debtRows),
    stockRows,
    // Stock purchases only move bar cash left, which a day's summary does not show.
    purchaseRows: [],
    expenseRows,
  });

  return {
    date,
    gameClub: {
      recorded: cashRows.length > 0 || debtRows.length > 0,
      cash: collected.cashIncome,
      terminal: collected.terminalIncome,
      card: collected.cardIncome,
      playstation: collected.playstationIncome,
      debtIncome: money.debtsWritten,
      income: money.income,
      received: money.received,
      debtsPaidBack: money.debtsPaidBack,
      expenses: totals.gameClubExpenses,
      profit: totals.gameClubProfit,
    },
    bar: {
      recorded: stockRows.length > 0,
      sales: totals.barSales,
      cost: totals.barCost,
      expenses: totals.barExpenses,
      profit: totals.barProfit,
    },
  };
}
