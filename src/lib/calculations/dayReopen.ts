/**
 * Closing a day collects that day's Game Club money and the bar's cash, each
 * as a collection of its own (`POST /api/collections`; how much is
 * `planDayClose` in `dayCloseMoney.ts`), and reopening it gives
 * that day's collections back to their tills (`DELETE /api/collections`). One
 * collection is one request id, which can hold several methods and the bar
 * (the Collect money form) and is given back or kept as a whole by
 * `delete_money_collection`.
 */

/** Whole sums by method (or `bar`, 201); only methods above zero. */
export type MethodSums = Record<string, number>;

export interface DayCollectionRow {
  request_id: string;
  payment_method: string;
  amount: number | string;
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
