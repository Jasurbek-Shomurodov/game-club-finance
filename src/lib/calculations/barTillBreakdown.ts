/**
 * What the bar till is made of (docs/plans/bar-till-breakdown.md): Reports'
 * "Bar money now" card shows the bar till now (get_collection_balances'
 * `shown_till`, 225) beside collected bar money, and tapping it lists the
 * till's own flows from the day it starts (`BAR_BALANCE_START`, 1 December
 * 2026) through today, ending in the till's figure:
 *
 *   bar till = what the club carried over into that day's month (234)
 *            + bar sales
 *            - stock purchases not paid from collected, each on its own day
 *              (counted day or not, 225; only a collection's cap adds back
 *              the ones after the last counted day, 205)
 *            - bar expenses not paid from the reserve or from collected
 *            - bar reserve deposits less returns, not from collected
 *            - owner bar withdrawals from before collecting (204's cutoff)
 *            - bar collections
 *
 * The flows come from get_bar_till_breakdown (217, 230, 234), which reads them as
 * the till does (204, 225, 230, 234). The till is also floored at zero and capped by later
 * days, so whatever the lines do not explain shows on an `other` line of its
 * own: the lines always add up to the till shown. When more was spent than the
 * till had, the sum below zero is the shortfall (`barTillShortfall`), and the
 * list ends in it instead of being lifted to 0
 * (docs/plans/bar-money-now-card.md).
 */

/**
 * Owner bar withdrawals took cash out of the bar till only before this
 * business date (204): from it on bar cash leaves through collections.
 */
export const BAR_WITHDRAWALS_FROM_TILL_BEFORE = '2026-12-04';

/**
 * The bar till's flows from its first day (`BAR_BALANCE_START`) through a day,
 * every amount positive as taken.
 */
export interface BarTillFlows {
  /**
   * Bar profit the owner carried over into the month the till starts in
   * (`BAR_CARRIED_FROM_MONTH`'s, 234): cash in the till from its first day. 0
   * when nothing was carried, on a day before the start and before migration 234.
   */
  carriedIn: number;
  sales: number;
  purchases: number;
  expenses: number;
  /** Deposits less returns: below zero when more came back from the reserve than went in. */
  reserve: number;
  withdrawals: number;
  collected: number;
}

export type BarTillLineKey =
  | 'carriedOver'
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
    carriedIn: amount(row.carried_in),
    sales: amount(row.sales),
    purchases: amount(row.purchases),
    expenses: amount(row.expenses),
    reserve: amount(row.reserve),
    withdrawals: amount(row.withdrawals),
    collected: amount(row.collected),
  };
}

/** The till's running sum, before its floor and cap: what its flows leave in it through a day, below zero when more went out than came in. */
export function barTillRunningSum(flows: BarTillFlows): number {
  return flows.carriedIn + flows.sales - flows.purchases - flows.expenses - flows.reserve - flows.withdrawals - flows.collected;
}

/**
 * How far the till's running sum is below zero, in whole sums: more was spent
 * than the till had. 0 when it is not, or by under one sum (the till keeps
 * whole sums, so a fraction is not a shortfall).
 */
export function barTillShortfall(flows: BarTillFlows): number {
  const short = Math.round(-barTillRunningSum(flows) * 100) / 100;
  return short >= 1 ? Math.round(short) : 0;
}

/** Reports' "Bar money now": its two parts and their total, in whole sums that add up as shown. */
export interface BarMoneyNowFigures {
  /** Bar money the collector holds. */
  collected: number;
  /** What is in the till, never below zero. */
  till: number;
  /** How much more was spent than the till had; 0 when nothing is missing. */
  shortfall: number;
  /** The till's end as it is: `till`, or the shortfall below zero. */
  tillEnd: number;
  /** `collected + tillEnd`; below zero when more is missing than the collector holds. */
  total: number;
}

/**
 * The card's figures from the till, collected bar money and the shortfall
 * (`loadBarMoneyNow`); null while the shortfall is unknown, since the total
 * could then be wrong.
 */
export function barMoneyNowFigures({ till, collected, shortfall }: {
  till: number;
  collected: number;
  shortfall: number | null;
}): BarMoneyNowFigures | null {
  if (shortfall === null) return null;
  const parts = { collected: Math.round(collected), till: Math.round(till) };
  const tillEnd = shortfall > 0 ? -shortfall : parts.till;
  return { ...parts, shortfall, tillEnd, total: parts.collected + tillEnd };
}

/**
 * The breakdown's lines in order, each signed, ending at `till` (below zero
 * for a till that is short, `barMoneyNowFigures().tillEnd`). What was carried
 * over comes first. Bar sales
 * always show; any other line that is zero is left out. `other` is the part
 * of `till` the flows do not explain (the floor at zero and later days' cap),
 * shown only when it is a whole sum or more: the till is floored to whole
 * sums, so a fraction of a sum is not a difference.
 */
export function barTillBreakdown(flows: BarTillFlows, till: number): BarTillLine[] {
  const lines: BarTillLine[] = [
    { key: 'carriedOver', amount: flows.carriedIn },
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
