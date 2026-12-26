import { QR_MONEY_METHOD } from './qrMoney';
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

const INCOME_COLUMN = {
  cash: 'cash_income',
  terminal: 'terminal_income',
  card: 'card_income',
  playstation: 'playstation_income',
} as const;

/** The UZS methods whose daily income has its own column, and whose day figures add up. */
type ColumnMethod = keyof typeof INCOME_COLUMN;

function isColumnMethod(method: ReportPaymentMethod): method is ColumnMethod {
  return method !== 'usd';
}

/** An expense or debt payment's method as the method cards count it: dollars apart, anything unknown as card. */
function recordedMethodMatches(recorded: string | null | undefined, methods: ReadonlySet<ReportPaymentMethod>): boolean {
  if (recorded === 'usd') return methods.has('usd');
  return methods.has(gameClubExpensePaymentBucket(recorded));
}

/**
 * True when an entry moved money in any of the chosen methods: its share of a
 * daily income, its own method, or either side of an exchange.
 */
export function activityUsesPaymentMethod(activity: MoneyReportActivity, methods: readonly ReportPaymentMethod[]): boolean {
  const chosen = new Set(methods);
  if (activity.exchange) return chosen.has(activity.exchange.from) || chosen.has(activity.exchange.to);
  const breakdown = activity.paymentBreakdown;
  // QR money is in the method that holds it, so that method's filter keeps it.
  if (breakdown) return methods.some((method) => isColumnMethod(method) && (breakdown[method] !== 0 || (method === QR_MONEY_METHOD && (breakdown.qr ?? 0) !== 0)));
  return recordedMethodMatches(activity.paymentMethod, chosen);
}

/**
 * An entry as the table shows it with methods chosen: a daily income keeps only
 * the chosen methods' shares, and its amount is their sum, so the row agrees
 * with its day's header. Every other entry, and any entry with no method
 * chosen, is returned as it is.
 */
export function activityForPaymentMethods(activity: MoneyReportActivity, methods: readonly ReportPaymentMethod[]): MoneyReportActivity {
  const breakdown = activity.paymentBreakdown;
  if (!breakdown || methods.length === 0) return activity;
  const chosen = new Set(methods);
  const paymentBreakdown = {
    cash: chosen.has('cash') ? breakdown.cash : 0,
    terminal: chosen.has('terminal') ? breakdown.terminal : 0,
    card: chosen.has('card') ? breakdown.card : 0,
    playstation: chosen.has('playstation') ? breakdown.playstation : 0,
    ...(breakdown.qr !== undefined && chosen.has(QR_MONEY_METHOD) ? { qr: breakdown.qr } : {}),
  };
  return {
    ...activity,
    paymentBreakdown,
    amount: paymentBreakdown.cash + paymentBreakdown.terminal + paymentBreakdown.card + paymentBreakdown.playstation
      + (paymentBreakdown.qr ?? 0),
  };
}

export interface PaymentMethodRows {
  cash: MoneyReportCashRow[];
  expenses: ExpenseRow[];
  debtPayments: MoneyReportDebtPaymentRow[];
  exchanges: MoneyExchangeRow[];
}

/**
 * The report's rows with only the chosen methods' money: a daily income keeps
 * just their columns, other entries stay only when they used one of them.
 * Built into a report, its days give the day figures for those methods.
 */
export function rowsForPaymentMethods(rows: PaymentMethodRows, methods: readonly ReportPaymentMethod[]): PaymentMethodRows {
  const chosen = new Set(methods);
  const columns = methods.filter(isColumnMethod);
  const cash = rows.cash
    .filter((row) => columns.some((method) => Number(row[INCOME_COLUMN[method]] ?? 0) !== 0
      || (method === QR_MONEY_METHOD && Number(row.qr_income ?? 0) !== 0)))
    .map((row) => ({
      ...row,
      cash_income: chosen.has('cash') ? Number(row.cash_income ?? 0) : 0,
      terminal_income: chosen.has('terminal') ? Number(row.terminal_income ?? 0) : 0,
      card_income: chosen.has('card') ? Number(row.card_income ?? 0) : 0,
      playstation_income: chosen.has('playstation') ? Number(row.playstation_income ?? 0) : 0,
      ...(row.qr_income === undefined ? {} : { qr_income: chosen.has(QR_MONEY_METHOD) ? row.qr_income : null }),
    }));
  return {
    cash,
    expenses: rows.expenses.filter((row) => recordedMethodMatches(row.payment_method, chosen)),
    debtPayments: rows.debtPayments.filter((row) => recordedMethodMatches(row.payment_method, chosen)),
    exchanges: rows.exchanges.filter((row) => chosen.has(row.from_method) || chosen.has(row.to_method)),
  };
}

/** A day header's figures when the table shows some methods only. */
export interface PaymentMethodDayFigures {
  /**
   * What the chosen UZS methods gained or lost that day (money moved between
   * two of them nets to zero); with dollars alone, the Game Club money their
   * entries moved.
   */
  total: number;
  /** Money in through the chosen methods (`MoneyReportDay.received`). */
  received: number;
  gameClubExpenses: number;
  barExpenses: number;
}

/** Each day's figures for the chosen methods, from a report built of `rowsForPaymentMethods` rows. */
export function paymentMethodDayFigures(
  report: MoneyReport,
  methods: readonly ReportPaymentMethod[],
): Map<string, PaymentMethodDayFigures> {
  const columns = Array.from(new Set(methods.filter(isColumnMethod)));
  return new Map(report.days.map((day) => [day.date, {
    total: columns.length === 0 ? day.total : columns.reduce((sum, method) => sum + day[method], 0),
    received: day.received,
    gameClubExpenses: day.gameClubExpenses,
    barExpenses: day.barExpenses,
  }]));
}
