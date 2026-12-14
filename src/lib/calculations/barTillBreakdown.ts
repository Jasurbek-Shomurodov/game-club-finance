/**
 * What the bar till is made of (docs/plans/bar-till-breakdown.md): Reports'
 * "In the bar till now" card shows the bar till now (get_collection_balances'
 * `shown_till`, 225), and tapping it lists the till's own flows from the day
 * it starts (`BAR_BALANCE_START`, 1 July 2026; stock purchases from 2 July)
 * through today, ending in that figure:
 *
 *   bar till = bar sales
 *            - stock purchases not paid from collected, each on its own day
 *              (counted day or not, 225; only a collection's cap adds back
 *              the ones after the last counted day, 205)
 *            - bar expenses not paid from the reserve or from collected
 *            - bar reserve deposits less returns, not from collected
 *            - owner bar withdrawals from before collecting (204's cutoff)
 *            - bar collections
 *
 * The flows come from get_bar_till_breakdown (217, 219), which reads them as
 * the till does (204, 219, 225). The till is also floored at zero and capped by later
 * days, so whatever the lines do not explain shows on an `other` line of its
 * own: the lines always add up to the card's figure.
 */

/**
 * Owner bar withdrawals took cash out of the bar till only before this
 * business date (204): from it on bar cash leaves through collections.
 */
export const BAR_WITHDRAWALS_FROM_TILL_BEFORE = '2026-12-04';

/**
 * The bar till's flows from 1 July 2026 (stock purchases from 2 July) through
 * a day, every amount positive as taken.
 */
export interface BarTillFlows {
  sales: number;
  purchases: number;
  expenses: number;
  /** Deposits less returns: below zero when more came back from the reserve than went in. */
  reserve: number;
  withdrawals: number;
  collected: number;
}

export type BarTillLineKey =
  | 'sales'
  | 'purchases'
  | 'expenses'
  | 'reserve'
  | 'withdrawals'
  | 'collected'
  | 'other';

/** One line of the breakdown, signed as it moves the till (+ in, - out). */
export interface BarTillLine {
  key: BarTillLineKey;
  amount: number;
}

const amount = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

/**
 * Reads get_bar_till_breakdown's reply (217); null when it is not an object.
 * Its `purchases_uncounted` and `counted_through` are not read: the till as
 * shown takes every purchase off on its own day (225).
 */
export function parseBarTillFlows(value: unknown): BarTillFlows | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return {
    sales: amount(row.sales),
    purchases: amount(row.purchases),
    expenses: amount(row.expenses),
    reserve: amount(row.reserve),
    withdrawals: amount(row.withdrawals),
    collected: amount(row.collected),
  };
}

/**
 * The breakdown's lines in order, each signed, ending at `till`. Bar sales
 * always show; any other line that is zero is left out. `other` is the part
 * of `till` the flows do not explain (the floor at zero and later days' cap),
 * shown only when it is a whole sum or more: the till is floored to whole
 * sums, so a fraction of a sum is not a difference.
 */
export function barTillBreakdown(flows: BarTillFlows, till: number): BarTillLine[] {
  const lines: BarTillLine[] = [
    { key: 'sales', amount: flows.sales },
    { key: 'purchases', amount: -flows.purchases },
    { key: 'expenses', amount: -flows.expenses },
    { key: 'reserve', amount: -flows.reserve },
    { key: 'withdrawals', amount: -flows.withdrawals },
    { key: 'collected', amount: -flows.collected },
  ];
  const explained = lines.reduce((sum, line) => sum + line.amount, 0);
  const other = amount(till) - explained;
  if (Math.abs(other) >= 1) lines.push({ key: 'other', amount: Math.round(other) });
  return lines.filter((line) => line.key === 'sales' || line.amount !== 0);
}
