import { isReservePaidExpense } from './reserveMoves';

/** Which money paid an expense: the sources of the expense form's "Paid from". */
export type ExpenseMoneySource = 'game_club' | 'bar' | 'collected' | 'collected_bar' | 'reserve';

/**
 * Whether the money is the day's own: a till, Game Club or Bar. A closed day (097)
 * locks only what these pay: the reserve (199) and collected money (277) are not in
 * the day's till, so an expense from them can be added, changed and deleted there.
 */
export function isDayTillSource(source: ExpenseMoneySource): boolean {
  return source === 'game_club' || source === 'bar';
}

export interface ExpenseMoneySourceInput {
  /** `expenses.paid_from_reserve` (136). */
  paidFromReserve?: boolean | null;
  /** `expenses.payment_method`; `usd` was paid from the reserve's dollars (124/143). */
  paymentMethod?: string | null;
  /** `expenses.payment_source`: where the row lives, Game Club or the Bar. */
  paymentSource?: 'game_club' | 'bar' | null;
  /** The expense was paid out of collected money (`paid_from_collected`, 169). */
  paidFromCollected?: boolean;
}

/**
 * The money an expense came from, read from what the expense form stored: the
 * reserve first (a reserve-paid row is stored as Game Club cash, which only
 * says where the row lives), then collected money (the bar's own, 201, for
 * a bar expense), then the Bar, else the Game Club till.
 */
export function expenseMoneySource({
  paidFromReserve,
  paymentMethod,
  paymentSource,
  paidFromCollected,
}: ExpenseMoneySourceInput): ExpenseMoneySource {
  if (isReservePaidExpense({ paid_from_reserve: paidFromReserve, payment_method: paymentMethod })) return 'reserve';
  if (paidFromCollected) return paymentSource === 'bar' ? 'collected_bar' : 'collected';
  if (paymentSource === 'bar') return 'bar';
  return 'game_club';
}
