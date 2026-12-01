import { mutateFinanceRequest } from '@/lib/supabase/client';
import { isCollectedMethod, type CollectedMethod } from '@/lib/calculations/collectedMoney';

/** Why /api/money-collections refused a collect. */
export type MoneyCollectionErrorCode = 'FORBIDDEN' | 'INSUFFICIENT_BALANCE' | 'INVALID_REQUEST' | 'SERVER_ERROR';

const CODES: readonly MoneyCollectionErrorCode[] = ['FORBIDDEN', 'INSUFFICIENT_BALANCE', 'INVALID_REQUEST', 'SERVER_ERROR'];

const codeOf = (value: unknown): MoneyCollectionErrorCode => (
  CODES.includes(value as MoneyCollectionErrorCode) ? value as MoneyCollectionErrorCode : 'SERVER_ERROR'
);

export interface CollectByMethodResult {
  /** The methods stored by this call, in the order sent (a repeated id included). */
  saved: CollectedMethod[];
  /** Of `saved`, the methods whose id was stored before this call: nothing new was collected. */
  alreadyStored: CollectedMethod[];
  /** What each saved method's request id holds: the part sent for a new one, the earlier amount for a repeat. */
  stored: Partial<Record<CollectedMethod, number>>;
  /** The method that was refused, and why; null when every part was stored. */
  failure: { method: CollectedMethod; code: MoneyCollectionErrorCode } | null;
}

/**
 * Collects an income entry's money by method in one request to
 * /api/money-collections: the server collects each part under its own
 * request id, in order, and stops at the first refusal. A reply without the
 * part lists (a refused request as a whole) refuses the first part with its
 * code. A request that never got an answer throws: what it stored is
 * unknown, and the parts' ids make a retry safe. mutateFinanceRequest clears
 * the browser read cache, so the reload after a collect shows it.
 */
export async function requestCollectByMethod(
  clubId: string,
  collect: { date: string; parts: Array<{ requestId: string; method: CollectedMethod; amount: number }> },
): Promise<CollectByMethodResult> {
  const response = await mutateFinanceRequest('/api/money-collections', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, date: collect.date, parts: collect.parts }),
  });
  const payload = await response.json().catch(() => null) as {
    saved?: unknown; alreadyStored?: unknown; stored?: unknown; failure?: { method?: unknown; code?: unknown } | null; code?: unknown;
  } | null;
  const sent = collect.parts.map((part) => part.method);
  const methods = (value: unknown) => (Array.isArray(value)
    ? sent.filter((method) => value.some((item) => isCollectedMethod(item) && item === method))
    : null);
  const saved = methods(payload?.saved);
  const alreadyStored = methods(payload?.alreadyStored);
  const sentAmounts = (methods: CollectedMethod[]) => Object.fromEntries(collect.parts
    .filter((part) => methods.includes(part.method))
    .map((part) => [part.method, part.amount])) as Partial<Record<CollectedMethod, number>>;
  if (!saved || !alreadyStored) {
    if (response.ok) return { saved: sent, alreadyStored: [], stored: sentAmounts(sent), failure: null };
    return { saved: [], alreadyStored: [], stored: {}, failure: sent.length > 0 ? { method: sent[0], code: codeOf(payload?.code) } : null };
  }
  // What the reply says each saved id holds; the part sent where it says nothing.
  const replied = (payload?.stored && typeof payload.stored === 'object' ? payload.stored : {}) as Record<string, unknown>;
  const stored = Object.fromEntries(saved.map((method) => {
    const amount = Number(replied[method]);
    return [method, Number.isFinite(amount) && amount > 0 ? amount : sentAmounts([method])[method] ?? 0];
  })) as Partial<Record<CollectedMethod, number>>;
  const failed = payload?.failure;
  const failure = failed && isCollectedMethod(failed.method) && sent.includes(failed.method)
    ? { method: failed.method, code: codeOf(failed.code) }
    : null;
  return { saved, alreadyStored: alreadyStored.filter((method) => saved.includes(method)), stored, failure };
}
