import { parseMethodSums, type MethodSums } from '@/lib/calculations/dayReopen';
import { mutateFinanceRequest } from '@/lib/supabase/client';

/**
 * Browser call that ticks (or, for an owner, unticks) a business date as
 * collected through /api/collections, so the club's Telegram group is told.
 * Resolves to the HTTP status; 200 means the change was saved.
 */
export async function requestCollectionChange(clubId: string, date: string, collected: boolean): Promise<number> {
  const response = await mutateFinanceRequest('/api/collections', {
    method: collected ? 'POST' : 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, date }),
  });
  return response.status;
}

/**
 * Closes a day through `POST /api/collections`, which also collects that
 * day's own Game Club money and bar cash. Resolves to the HTTP
 * status and, on success, what was collected (`taken`, whole sums by method,
 * the bar's cash as `bar`) and which side could not be: `collectFailed` the
 * Game Club money, `barCollectFailed` the bar's cash (the day is closed all
 * the same). `terminalMissing`: the day stays open, as no report of its card
 * terminal was approved (265).
 */
export async function requestDayClose(
  clubId: string,
  date: string,
): Promise<{ status: number; taken: MethodSums; collectFailed: boolean; barCollectFailed: boolean; terminalMissing?: true }> {
  const response = await mutateFinanceRequest('/api/collections', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, date }),
  });
  const answer = await response.json().catch(() => null) as { code?: unknown; taken?: unknown; collectFailed?: unknown; barCollectFailed?: unknown } | null;
  const body = response.ok ? answer : null;
  return {
    status: response.status,
    taken: parseMethodSums(body?.taken),
    collectFailed: body?.collectFailed === true,
    barCollectFailed: body?.barCollectFailed === true,
    ...(answer?.code === 'TERMINAL_MISSING' ? { terminalMissing: true as const } : {}),
  };
}

/**
 * Owner: reopens a day through `DELETE /api/collections`, which also gives
 * the day's collections, the bar's included, back to their tills. Resolves to the HTTP
 * status and, on success, whole sums by method: what went back (`returned`),
 * what stayed collected because that money was already spent (`kept`), what
 * stayed for another reason (`failed`), and whether the day's collections
 * could not be read (`lookupFailed`).
 */
export async function requestDayReopen(
  clubId: string,
  date: string,
): Promise<{ status: number; returned: MethodSums; kept: MethodSums; failed: MethodSums; lookupFailed: boolean }> {
  const response = await mutateFinanceRequest('/api/collections', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, date }),
  });
  const body = response.ok
    ? await response.json().catch(() => null) as { returned?: unknown; kept?: unknown; failed?: unknown; lookupFailed?: unknown } | null
    : null;
  return {
    status: response.status,
    returned: parseMethodSums(body?.returned),
    kept: parseMethodSums(body?.kept),
    failed: parseMethodSums(body?.failed),
    lookupFailed: body?.lookupFailed === true,
  };
}
