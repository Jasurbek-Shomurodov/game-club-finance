/**
 * Closing a day collects that day's Game Club money and the bar's cash, each
 * as a collection of its own (`POST /api/collections`), and reopening it gives
 * that day's collections back to their tills (`DELETE /api/collections`). One
 * collection is one request id, which can hold several methods and the bar
 * (the Collect money form) and is given back or kept as a whole by
 * `delete_money_collection`.
 */

import {
  BAR_COLLECTED_START,
  BAR_LINE,
  COLLECTED_METHODS,
  barCollectable,
  type CollectionBalances,
} from './collectedMoney';

/** Whole sums by method (or `bar`, 201); only methods above zero. */
export type MethodSums = Record<string, number>;

export interface DayCollectionRow {
  request_id: string;
  payment_method: string;
  amount: number | string;
}

/**
 * The Game Club money closing a day collects: what the till can still give
 * from that day on (`get_collection_balances`), whole sums of the Game Club
 * methods only. The bar's cash is a collection of its own
 * (`dayCloseBarAmounts`). Null balances (before migration 169) collect nothing.
 */
export function dayCloseCollectAmounts(
  balances: Partial<Record<string, { till: number } | undefined>> | null | undefined,
): MethodSums {
  if (!balances) return {};
  const amounts: MethodSums = {};
  for (const method of COLLECTED_METHODS) {
    const till = Math.floor(Number(balances[method]?.till));
    if (Number.isFinite(till) && till > 0) amounts[method] = till;
  }
  return amounts;
}

/**
 * The bar's cash closing a day collects, as the `bar` line: everything still
 * in the bar till from that day on, earlier days included, in whole sums. It
 * is the lower of the two bar tills: `till` (the collect cap, 205) adds back
 * stock bought after the last counted day, whose cash has already left the
 * till, while `shownTill` (225) takes it off. Nothing when the reply has no
 * shown till (before 225), before bar money can be collected
 * (`BAR_COLLECTED_START`), or when the till holds nothing.
 */
export function dayCloseBarAmounts(
  balances: { bar?: { till: number; shownTill?: number; shownTillMissing?: boolean } } | null | undefined,
  date: string,
): MethodSums {
  const bar = balances?.bar;
  if (!bar || bar.shownTillMissing || date < BAR_COLLECTED_START) return {};
  const amount = Math.floor(Math.min(Number(bar.till), Number(bar.shownTill)));
  return Number.isFinite(amount) && amount > 0 ? { [BAR_LINE]: amount } : {};
}

/**
 * What the close dialog names before a day is closed, by the rules the close
 * itself uses: the Game Club total and, apart from it, the bar's cash. `bar`
 * is null where the Collect form has no Bar row either: before bar money can
 * be collected, or for a club whose bar holds and sold nothing.
 */
export function dayClosePreview(balances: CollectionBalances | null, date: string): { gameClub: number; bar: number | null } {
  return {
    gameClub: Object.values(dayCloseCollectAmounts(balances)).reduce((sum, amount) => sum + amount, 0),
    bar: date >= BAR_COLLECTED_START && barCollectable(balances) ? dayCloseBarAmounts(balances, date)[BAR_LINE] ?? 0 : null,
  };
}

/**
 * The day's collections, one entry per request id in first-seen order, with
 * their sums by method, the bar's cash (`bar`) included: undoing a request
 * gives all of it back. A request with no money is left out.
 */
export function groupCollectionsByRequest(
  rows: readonly DayCollectionRow[],
): Array<{ requestId: string; amounts: MethodSums }> {
  const byRequest = new Map<string, MethodSums>();
  for (const row of rows) {
    const amount = Math.round(Number(row.amount));
    if (!row.request_id || !row.payment_method || !Number.isFinite(amount)) continue;
    const amounts = byRequest.get(row.request_id) ?? {};
    amounts[row.payment_method] = (amounts[row.payment_method] ?? 0) + amount;
    byRequest.set(row.request_id, amounts);
  }
  return [...byRequest]
    .map(([requestId, amounts]) => ({ requestId, amounts: nonZero(amounts) }))
    .filter((request) => hasMethodSums(request.amounts));
}

/** The order methods are told in: the till's methods, then the bar (201), then anything else. */
const METHOD_ORDER = ['cash', 'terminal', 'card', 'playstation', 'bar'];
const rank = (method: string) => {
  const index = METHOD_ORDER.indexOf(method);
  return index === -1 ? METHOD_ORDER.length : index;
};

/** Several collections' sums added by method, in method order; only methods above zero. */
export function addMethodSums(list: readonly MethodSums[]): MethodSums {
  const total: MethodSums = {};
  for (const amounts of list) {
    for (const [method, amount] of Object.entries(amounts)) total[method] = (total[method] ?? 0) + amount;
  }
  return nonZero(Object.fromEntries(Object.entries(total).sort(([a], [b]) => rank(a) - rank(b))));
}

/** Whether any method holds money. */
export const hasMethodSums = (amounts: MethodSums | null | undefined): boolean => (
  Object.values(amounts ?? {}).some((amount) => amount > 0)
);

function nonZero(amounts: MethodSums): MethodSums {
  return Object.fromEntries(Object.entries(amounts).filter(([, amount]) => amount > 0));
}

/**
 * Reads the sums of a `DELETE /api/collections` reply: whole positive sums by
 * method, anything else dropped, so a malformed or older reply reads as none.
 */
export function parseMethodSums(value: unknown): MethodSums {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const sums: MethodSums = {};
  for (const [method, amount] of Object.entries(value)) {
    if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) sums[method] = Math.round(amount);
  }
  return sums;
}
