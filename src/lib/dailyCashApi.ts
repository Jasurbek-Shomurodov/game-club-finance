import type { CountAnswer, CountRefused } from '@/lib/onlinePaymentsCount';
import { mutateFinanceRequest } from '@/lib/supabase/client';

export interface DailyCashDeletionResult {
  /** HTTP status; 200 means the entry was deleted. */
  status: number;
  /** The route's error code, e.g. DAY_COLLECTED or INSUFFICIENT_BALANCE; null when none. */
  code: string | null;
}

/**
 * Browser call that deletes a daily income entry through /api/daily-cash, so
 * the club's Telegram group is told about it.
 */
export async function requestDailyCashDeletion(clubId: string, entryId: string): Promise<DailyCashDeletionResult> {
  const response = await mutateFinanceRequest('/api/daily-cash', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, entryId }),
  });
  if (response.ok) return { status: response.status, code: null };
  const body = await response.json().catch(() => null) as { code?: unknown } | null;
  return { status: response.status, code: typeof body?.code === 'string' ? body.code : null };
}

export interface DailyCashUpdate {
  date: string;
  cashIncome: number;
  terminalIncome: number;
  cardIncome: number;
  playstationIncome: number;
  comment: string | null;
  /** The count of the online payments Terminal was filled from; left out when there is none. */
  paymentCountId?: string;
}

/** Long enough for the slowest answer; Save waits for a count that is being taken. */
const COUNT_TIMEOUT_MS = 30_000;

/** Counts the day's online payments up to now (/api/daily-cash/online-payments), or why they could not be counted. */
export async function requestOnlinePaymentsCount(clubId: string, date: string): Promise<CountAnswer | CountRefused> {
  try {
    const response = await fetch('/api/daily-cash/online-payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clubId, date }),
      signal: AbortSignal.timeout(COUNT_TIMEOUT_MS),
    });
    if (response.ok) return await response.json() as CountAnswer;
    return { status: response.status === 401 ? 'signed_out' : response.status === 409 ? 'locked' : 'failed' };
  } catch {
    return { status: 'failed' };
  }
}

/**
 * Browser call that saves a correction to a daily income entry through
 * /api/daily-cash, so the club's Telegram group is told what changed.
 */
export async function requestDailyCashUpdate(clubId: string, entryId: string, update: DailyCashUpdate): Promise<DailyCashDeletionResult> {
  const response = await mutateFinanceRequest('/api/daily-cash', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, entryId, ...update }),
  });
  if (response.ok) return { status: response.status, code: null };
  const body = await response.json().catch(() => null) as { code?: unknown } | null;
  return { status: response.status, code: typeof body?.code === 'string' ? body.code : null };
}
