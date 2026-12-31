import { isDayBeforeRefusal, type CountAnswer, type CountRefused } from '@/lib/onlinePaymentsCount';
import type { OnlinePaymentsDay, OnlinePaymentsMonth } from '@/lib/usecases/onlinePayments';
import { mutateFinanceRequest } from '@/lib/supabase/client';

export interface DailyCashDeletionResult {
  /** HTTP status; 200 means the entry was deleted. */
  status: number;
  /** The route's error code, e.g. DAY_COLLECTED or INSUFFICIENT_BALANCE; null when none. */
  code: string | null;
  /** With INSUFFICIENT_BALANCE: the day whose collection took the money, when that is what happened. */
  collectedOn?: string;
}

/** What a refused change says. */
async function readRefusal(response: Response): Promise<DailyCashDeletionResult> {
  const body = await response.json().catch(() => null) as { code?: unknown; collectedOn?: unknown } | null;
  return {
    status: response.status,
    code: typeof body?.code === 'string' ? body.code : null,
    ...(typeof body?.collectedOn === 'string' ? { collectedOn: body.collectedOn } : {}),
  };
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
  return response.ok ? { status: response.status, code: null } : readRefusal(response);
}

export interface DailyCashUpdateResult extends DailyCashDeletionResult {
  /** Saved, but the day's QR payments could not be counted this time either (243). */
  qrUncounted?: boolean;
}

export interface DailyCashUpdate {
  date: string;
  cashIncome: number;
  /** The typed Terminal amount; left out on a day whose Terminal comes from the approved reports (265). */
  terminalIncome?: number;
  cardIncome: number;
  playstationIncome: number;
  comment: string | null;
  /** The count of the online payments Terminal was filled from; left out when there is none. */
  paymentCountId?: string;
  /** The typed QR amount; left out on a day without the QR field and on one the app counts. */
  qrIncome?: number;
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
    if (response.status !== 409) return { status: response.status === 401 ? 'signed_out' : 'failed' };
    const { failure = '', date: dayBefore = '' } = await response.json().catch(() => ({})) as { failure?: string; date?: string };
    if (failure === 'qr_field') return { status: 'qr_field' };
    const refused = { status: failure, date: dayBefore };
    return dayBefore && isDayBeforeRefusal(refused) ? refused : { status: 'locked' };
  } catch {
    return { status: 'failed' };
  }
}

/** Reads only: nothing is counted and nobody is told. Throws when it cannot be read. */
async function readOnlinePayments<T>(query: Record<string, string>): Promise<T> {
  const response = await fetch(`/api/daily-cash/online-payments?${new URLSearchParams(query)}`, { cache: 'no-store', signal: AbortSignal.timeout(COUNT_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The online payments could not be read (${response.status}).`);
  return await response.json() as T;
}

/** The day's online payments as they stand, to look at. */
export const requestOnlinePaymentsDay = (clubId: string, date: string) => readOnlinePayments<OnlinePaymentsDay>({ clubId, date });

/** The days of the date's month, up to today. */
export const requestOnlinePaymentsMonth = (clubId: string, date: string) => readOnlinePayments<OnlinePaymentsMonth>({ clubId, date, view: 'month' });

/**
 * Browser call that saves a correction to a daily income entry through
 * /api/daily-cash, so the club's Telegram group is told what changed.
 */
export async function requestDailyCashUpdate(clubId: string, entryId: string, update: DailyCashUpdate): Promise<DailyCashUpdateResult> {
  const response = await mutateFinanceRequest('/api/daily-cash', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, entryId, ...update }),
  });
  if (!response.ok) return readRefusal(response);
  const body = await response.json().catch(() => null) as { qrUncounted?: unknown } | null;
  return { status: response.status, code: null, ...(body?.qrUncounted === true ? { qrUncounted: true } : {}) };
}
