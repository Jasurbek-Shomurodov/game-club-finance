/**
 * The picked day's bar money in the Collect money form (slice 5 of
 * docs/plans/bar-money-collection.md): the owner takes bar cash day by day.
 *
 *   day's bar money = that day's bar sales
 *                   - stock purchases not paid from collected
 *                   - bar expenses not paid from the reserve or from collected
 *                   - bar reserve deposits less returns, not from collected
 *                   - owner bar withdrawals from before collecting (204's cutoff)
 *   in whole sums, never below zero, and nothing before the bar till starts.
 *
 * The same flows as the bar till (migrations 201, 203, 204), one day only;
 * the flows come from get_bar_day_money (205). The Bar row then offers
 *
 *   min(day's bar money - bar already collected dated that day, till spendable)
 *
 * floored at zero, so collecting a day twice never offers it again, and never
 * more than the bar till can give from that day on.
 */

import { wholeSumLimit } from '@/lib/withdrawalInput';
import { BAR_BALANCE_START } from './collectedMoney';

/** One day's bar flows, every amount positive as taken; `reserve` is deposits less returns. */
export interface BarDayFlows {
  sales: number;
  purchases: number;
  expenses: number;
  reserve: number;
  withdrawals: number;
  /** Bar collections dated that day. */
  collected: number;
  /** Whether the day has a stock count (its bar sales are entered). */
  counted: boolean;
}

const amount = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

/** Reads get_bar_day_money's reply (205); null when it is not an object. */
export function parseBarDayFlows(value: unknown): BarDayFlows | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  return {
    sales: amount(row.sales),
    purchases: amount(row.purchases),
    expenses: amount(row.expenses),
    reserve: amount(row.reserve),
    withdrawals: amount(row.withdrawals),
    collected: Math.max(0, amount(row.collected)),
    counted: row.counted === true,
  };
}

/** The bar money a day brought in, in whole sums and never below zero; nothing before the bar till starts. */
export function barDayMoney(flows: BarDayFlows, date: string): number {
  if (date < BAR_BALANCE_START) return 0;
  return wholeSumLimit(flows.sales - flows.purchases - flows.expenses - flows.reserve - flows.withdrawals);
}

/**
 * What the Bar row starts with on a day: the day's bar money not yet collected
 * that day, never more than the bar till can give from that day on.
 */
export function barDayOffer(dayMoney: number, collectedThatDay: number, tillSpendable: number): number {
  return Math.min(wholeSumLimit(dayMoney - Math.max(0, collectedThatDay)), wholeSumLimit(tillSpendable));
}
