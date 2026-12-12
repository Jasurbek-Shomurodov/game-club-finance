/**
 * Where an owner withdrawal physically comes from (migration 218):
 *
 *   profit     an ordinary withdrawal of a month's profit, as before 218; it
 *              lowers neither the till nor collected money.
 *   collected  an ordinary withdrawal of that month (Game Club by method, or
 *              the bar) that also lowers what collected money holds on the day.
 *   reserve    money out of the reserve's sums; no month's profit counts it.
 *
 * The three are never added together: each has its own limit.
 */

import { wholeSumLimit } from '@/lib/withdrawalInput';
import { BAR_BALANCE_START, BAR_LINE, type CollectedLine, type CollectionBalances } from './collectedMoney';
import type { OwnerWithdrawal, OwnerWithdrawalPaymentMethod } from '@/types';

export const WITHDRAWAL_POOLS = ['profit', 'collected', 'reserve'] as const;
export type WithdrawalPool = (typeof WITHDRAWAL_POOLS)[number];

/** The pool a recorded withdrawal came from: a reserve row (218), one from collected money, or month profit. */
export function withdrawalPool(row: Pick<OwnerWithdrawal, 'paid_from_collected'> & { source: string }): WithdrawalPool {
  if (row.source === 'reserve') return 'reserve';
  return row.paid_from_collected ? 'collected' : 'profit';
}

/** The last day of a YYYY-MM month. */
function monthEnd(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

/**
 * The day a withdrawal from collected money of `month` is dated: the business
 * today in the running month, a past month's last day, and null for a month
 * after today's (nothing can be taken from it yet). Game Club collected money
 * starts each month at zero, so last month's can be taken only with last month
 * picked, on its last day.
 */
export function collectedWithdrawalDate(month: string, businessToday: string): string | null {
  const current = businessToday.slice(0, 7);
  if (month > current) return null;
  return month === current ? businessToday : monthEnd(month);
}

/**
 * The lines a withdrawal from collected money can name on `date`: the Game Club
 * methods, then the bar from the day its collected money starts (204).
 */
export function collectedWithdrawalLines(
  methods: readonly OwnerWithdrawalPaymentMethod[],
  date: string | null,
): CollectedLine[] {
  return [...methods, ...(date && date >= BAR_BALANCE_START ? [BAR_LINE] : [])];
}

/**
 * What one collected line can give the owner: what collected money holds on
 * the day and every later one (get_collection_balances, already the database's
 * own limit), never more than the month still lets the owner take from that
 * method or the bar, in whole sums. Unknown balances give nothing.
 */
export function collectedWithdrawalLimit(
  line: CollectedLine | '',
  balances: CollectionBalances | null,
  monthLeft: { methods: Readonly<Record<OwnerWithdrawalPaymentMethod, number>>; bar: number },
): number {
  if (!line || !balances) return 0;
  const held = line === BAR_LINE ? balances.bar.collected : balances[line].collected;
  const month = line === BAR_LINE ? monthLeft.bar : monthLeft.methods[line] ?? 0;
  return wholeSumLimit(Math.max(0, Math.min(held, month)));
}

/** What the owner can take from the reserve: its sums (155), in whole sums, never below zero. */
export function reserveWithdrawalLimit(sumsHeld: number): number {
  return wholeSumLimit(Math.max(0, sumsHeld));
}
