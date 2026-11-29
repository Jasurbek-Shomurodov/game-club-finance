import { gameClubExpensePaymentBucket, type ExpenseRow } from './dashboardMetrics';
import type { MoneyExchangeRow } from './moneyExchanges';
import type {
  MoneyReport,
  MoneyReportActivity,
  MoneyReportCashRow,
  MoneyReportDebtPaymentRow,
} from './moneyReport';

/** A method the Daily closing table can be narrowed to: the UZS methods, PlayStation, or the club's dollars. */
export type ReportPaymentMethod = 'cash' | 'terminal' | 'card' | 'playstation' | 'usd';
export type ReportPaymentMethodFilter = 'all' | ReportPaymentMethod;

const INCOME_COLUMN = {
  cash: 'cash_income',
  terminal: 'terminal_income',
  card: 'card_income',
  playstation: 'playstation_income',
} as const;

/** An expense or debt payment's method as the method cards count it: dollars apart, anything unknown as card. */
function recordedMethodMatches(recorded: string | null | undefined, method: ReportPaymentMethod): boolean {
  if (method === 'usd') return recorded === 'usd';
  return recorded !== 'usd' && gameClubExpensePaymentBucket(recorded) === method;
}

/** True when an entry moved money in this method: its share of a daily income, its own method, or either side of an exchange. */
export function activityUsesPaymentMethod(activity: MoneyReportActivity, method: ReportPaymentMethod): boolean {
  if (activity.exchange) return activity.exchange.from === method || activity.exchange.to === method;
  if (activity.paymentBreakdown) return method !== 'usd' && activity.paymentBreakdown[method] !== 0;
  return recordedMethodMatches(activity.paymentMethod, method);
}

export interface PaymentMethodRows {
  cash: MoneyReportCashRow[];
  expenses: ExpenseRow[];
  debtPayments: MoneyReportDebtPaymentRow[];
  exchanges: MoneyExchangeRow[];
}

/**
 * The report's rows with only this method's money: a daily income keeps just
 * this method's column, other entries stay only when they used it. Built into
 * a report, its days give the day figures for one method.
 */
export function rowsForPaymentMethod(rows: PaymentMethodRows, method: ReportPaymentMethod): PaymentMethodRows {
  const cash = method === 'usd' ? [] : rows.cash
    .filter((row) => Number(row[INCOME_COLUMN[method]] ?? 0) !== 0)
    .map((row) => ({
      ...row,
      cash_income: 0,
      terminal_income: 0,
      card_income: 0,
      playstation_income: 0,
      [INCOME_COLUMN[method]]: Number(row[INCOME_COLUMN[method]] ?? 0),
    }));
  return {
    cash,
    expenses: rows.expenses.filter((row) => recordedMethodMatches(row.payment_method, method)),
    debtPayments: rows.debtPayments.filter((row) => recordedMethodMatches(row.payment_method, method)),
    exchanges: rows.exchanges.filter((row) => row.from_method === method || row.to_method === method),
  };
}

/** A day header's figures when the table shows one method. */
export interface PaymentMethodDayFigures {
  /** What the method gained or lost that day; for dollars, the Game Club money their entries moved. */
  total: number;
  income: number;
  gameClubExpenses: number;
  barExpenses: number;
}

/** Each day's figures for one method, from a report built of `rowsForPaymentMethod` rows. */
export function paymentMethodDayFigures(
  report: MoneyReport,
  method: ReportPaymentMethod,
): Map<string, PaymentMethodDayFigures> {
  return new Map(report.days.map((day) => [day.date, {
    total: method === 'usd' ? day.total : day[method],
    income: day.income,
    gameClubExpenses: day.gameClubExpenses,
    barExpenses: day.barExpenses,
  }]));
}
