/**
 * The QR amount of a daily cash entry: Click, Payme and Beepul payments of the
 * day, apart from Terminal from the club's `qr_income_from` on (migration 243,
 * docs/plans/daily-cash-qr-field.md).
 */

import { roundMoney } from './roundMoney';

/** A daily cash row as far as QR money goes; both are absent or null on a day without the QR field. */
export interface QrIncomeRow {
  qr_income?: number | string | null;
  /** `auto`: counted from the payment groups; `manual`: typed by hand. */
  qr_kind?: QrKind | null;
}

export type QrKind = 'auto' | 'manual';

/** The Game Club methods a day's income is kept in; QR has no money left of its own. */
export type QrMoneyMethod = 'cash' | 'terminal' | 'card' | 'playstation';

/**
 * The one choice of whose money left QR money is part of: Terminal's, where QR
 * money was until now. That is our default, because the owner did not answer the
 * bank account question; it is not their final decision. Change it here
 * and in the database's `qr_money_method()` together; `qrMoney.test.ts` and
 * `qrIncomeTotals.test.ts` hold the two together.
 */
export const QR_MONEY_METHOD: QrMoneyMethod = 'terminal';

/** What of a QR amount belongs to one method's money: all of it for `QR_MONEY_METHOD`, nothing for the others. */
export function qrMoneyOf(method: string, qrIncome: number | null | undefined): number {
  return method === QR_MONEY_METHOD ? qrIncome ?? 0 : 0;
}

/** A method's name where its money may include QR: "Terminal + QR code" once a QR amount is among it, else the name itself. */
export function methodNameWithQr(method: string, name: string, qrName: string, qrIncome: number | null | undefined): string {
  return method === QR_MONEY_METHOD && qrIncome !== null && qrIncome !== undefined ? `${name} + ${qrName}` : name;
}

/** A method as a day's or a period's money is listed: QR has a line of its own beside the method that holds it. */
export type ShownMethod = QrMoneyMethod | 'qr';

/** The order of those lines: QR right after the method that holds its money. */
export const SHOWN_METHODS: readonly ShownMethod[] = (['cash', 'terminal', 'card', 'playstation'] as const)
  .flatMap((method): ShownMethod[] => (method === QR_MONEY_METHOD ? [method, 'qr'] : [method]));

/**
 * One line's part of money kept by method with the QR income in the method that
 * holds it (`MoneyReportDay`): QR's own, the holding method without it, or the
 * method as it is. What went out is the method's alone, so it may be below 0.
 */
export function shownMethodMoney(money: Readonly<Record<QrMoneyMethod, number>> & { qr?: number }, method: ShownMethod): number {
  if (method === 'qr') return money.qr ?? 0;
  const qrMoney = qrMoneyOf(method, money.qr);
  return qrMoney === 0 ? money[method] : roundMoney(money[method] - qrMoney);
}

/** What came in and went out by one method, as `PaymentMethodDayFlow`. */
interface MethodFlow {
  moneyIn: number;
  moneyOut: number;
  exchanged?: number;
  net: number;
}

/** The flow of the method that holds QR money in two, which add up to it: expenses and exchanges are the method's own, QR only came in. */
export function splitQrFlow(flow: MethodFlow, qrIncome: number): { own: MethodFlow; qr: MethodFlow } {
  return {
    own: { ...flow, moneyIn: roundMoney(flow.moneyIn - qrIncome), net: roundMoney(flow.net - qrIncome) },
    qr: { moneyIn: qrIncome, moneyOut: 0, ...(flow.exchanged === undefined ? {} : { exchanged: 0 }), net: qrIncome },
  };
}

/** The entry's QR amount; null on a day without the QR field and on one whose payments are not counted yet. */
export function qrIncomeOf(row: QrIncomeRow): number | null {
  return row.qr_income === null || row.qr_income === undefined ? null : Number(row.qr_income);
}

/** An automatic day whose payments could not be counted at its save: its QR money is missing from every total. */
export function isQrUncounted(row: QrIncomeRow): boolean {
  return row.qr_kind === 'auto' && qrIncomeOf(row) === null;
}

/**
 * The rows' QR income together, or null when none of them has a QR amount, so
 * a period before the QR field reads exactly as it did.
 */
export function sumQrIncome(rows: readonly QrIncomeRow[]): number | null {
  let sum: number | null = null;
  for (const row of rows) {
    const income = qrIncomeOf(row);
    if (income !== null) sum = (sum ?? 0) + income;
  }
  return sum;
}
