/**
 * Closing a day collects that day's Game Club money (`POST /api/collections`)
 * and reopening it gives that day's collections back to the till
 * (`DELETE /api/collections`). One collection is one request id, which can
 * hold several methods (the Collect money form) and is given back or kept as
 * a whole by `delete_money_collection`.
 */

/** Whole sums by method (or `bar`, 201); only methods above zero. */
export type MethodSums = Record<string, number>;

export interface DayCollectionRow {
  request_id: string;
  payment_method: string;
  amount: number | string;
}

/**
 * The Game Club methods a reopened day gives back. The bar's cash (`bar`,
 * 201) has its own till and stays collected when a day reopens.
 */
export const DAY_REOPEN_METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;
const isReopenMethod = (method: string) => (DAY_REOPEN_METHODS as readonly string[]).includes(method);

/**
 * What closing a day collects: what the till can still give from that day on
 * (`get_collection_balances`), whole sums of the Game Club methods only. The
 * bar's cash (201) has its own till and is never collected by a close. Null
 * balances (before migration 169) collect nothing.
 */
export function dayCloseCollectAmounts(
  balances: Partial<Record<string, { till: number } | undefined>> | null | undefined,
): MethodSums {
  if (!balances) return {};
  const amounts: MethodSums = {};
  for (const method of DAY_REOPEN_METHODS) {
    const till = Math.floor(Number(balances[method]?.till));
    if (Number.isFinite(till) && till > 0) amounts[method] = till;
  }
  return amounts;
}

/**
 * The day's collections, one entry per request id in first-seen order, with
 * their Game Club sums by method. `withOther` marks a request that also holds
 * another line (the bar's cash): `delete_money_collection` undoes a request
 * as a whole, so giving it back would take the bar's money with it. A request
 * with no Game Club money is left out.
 */
export function groupCollectionsByRequest(
  rows: readonly DayCollectionRow[],
): Array<{ requestId: string; amounts: MethodSums; withOther: boolean }> {
  const byRequest = new Map<string, { amounts: MethodSums; withOther: boolean }>();
  for (const row of rows) {
    const amount = Math.round(Number(row.amount));
    if (!row.request_id || !row.payment_method || !Number.isFinite(amount)) continue;
    const request = byRequest.get(row.request_id) ?? { amounts: {}, withOther: false };
    if (isReopenMethod(row.payment_method)) {
      request.amounts[row.payment_method] = (request.amounts[row.payment_method] ?? 0) + amount;
    } else if (amount > 0) {
      request.withOther = true;
    }
    byRequest.set(row.request_id, request);
  }
  return [...byRequest]
    .map(([requestId, request]) => ({ requestId, amounts: nonZero(request.amounts), withOther: request.withOther }))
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
