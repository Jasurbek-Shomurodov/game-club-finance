import { sumDebtIncome } from './clubMoney';
import { sumGameClubRows, type DailyCashRow } from './dashboardMetrics';
import { roundMoneyFields } from './roundMoney';

/** One day's Game Club rows that bring money in or count as income. */
export interface DayIncomeRows {
  /** The day's daily cash entries. */
  cashRows: readonly DailyCashRow[];
  /** The debts written that day: their principal counts as income, though no cash came in. */
  debtRows: readonly { amount?: number | string | null }[];
  /** The debt payments received that day: cash in, but not income (it was income on the day the debt was written). */
  debtPaymentRows: readonly { amount?: number | string | null }[];
}

/**
 * A day's two Game Club money-in figures (decision D8, 14 Dec 2026), each
 * computed here once and shown on both day views: the Dashboard's day sheet
 * leads with `income` and lists `received` under it, Reports' day leads with
 * `received` and names `debtsWritten` beside it.
 */
export interface DayIncomeAndReceived {
  /** The payment methods and PlayStation of the day's daily cash entries. */
  takings: number;
  /** Principal of the debts written that day. */
  debtsWritten: number;
  /** Debt payments received that day. */
  debtsPaidBack: number;
  /** Earned: takings plus the debts written that day (`gameClubIncome` of the day). */
  income: number;
  /** Money in: takings plus the debt payments received that day. */
  received: number;
}

const FIELDS = ['takings', 'debtsWritten', 'debtsPaidBack', 'income', 'received'] as const satisfies readonly (keyof DayIncomeAndReceived)[];

/**
 * A day's income and money received from that day's rows (the caller passes
 * only the day's rows), each rounded to the tiyin at its end (D6). Income adds
 * the takings and the debts written in the order `buildClubMoney` does, so a
 * day's income is the same number as its `calculateFinancialReportTotals`
 * income and its point on the Dashboard's trend.
 */
export function dayIncomeAndReceived({ cashRows, debtRows, debtPaymentRows }: DayIncomeRows): DayIncomeAndReceived {
  const takings = sumGameClubRows(cashRows).gameClubIncome;
  const debtsWritten = sumDebtIncome(debtRows);
  const debtsPaidBack = sumDebtIncome(debtPaymentRows);
  return roundMoneyFields({
    takings,
    debtsWritten,
    debtsPaidBack,
    income: takings + debtsWritten,
    received: takings + debtsPaidBack,
  }, FIELDS);
}
