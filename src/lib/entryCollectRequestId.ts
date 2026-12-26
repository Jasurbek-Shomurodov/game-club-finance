import type { OwnerWithdrawalPaymentMethod } from '@/types';
import type { EntryCollectIds } from '@/lib/calculations/entryCollect';
import { nameBasedRequestId } from './entryReserveRequestId';

/**
 * The collection request id for one method of one Daily club entry, collected
 * with one tap from its Reports sheet. The same entry and method always give
 * the same id, so a repeat tap (another session, a reload, a lost reply) is
 * the same collection: `collect_money` (169, behind `collect_day_money`) stores a request id once and
 * answers false on a repeat, and the club's Telegram group hears it once.
 *
 * `nameBasedRequestId` of `entry-collect:<entryId>:<method>` for the first
 * collect. With `partAmount`, `entry-collect:<entryId>:<method>:<partAmount>`:
 * the id of the remainder, when what the first collect stored is less than
 * the entry's current part (the entry was edited later, or the till held
 * less). Neither ever matches the entry's reserve deposit id
 * (`entryReserveRequestId`).
 */
export function entryCollectRequestId(entryId: string, method: OwnerWithdrawalPaymentMethod, partAmount?: number): Promise<string> {
  const base = `entry-collect:${entryId}:${method}`;
  return nameBasedRequestId(partAmount === undefined ? base : `${base}:${partAmount}`);
}

/** Both one-tap ids of a method of an entry whose current part is `partAmount`: the first collect's and the remainder's. */
export async function entryCollectIds(entryId: string, method: OwnerWithdrawalPaymentMethod, partAmount: number): Promise<EntryCollectIds> {
  const [base, remainder] = await Promise.all([
    entryCollectRequestId(entryId, method),
    entryCollectRequestId(entryId, method, partAmount),
  ]);
  return { base, remainder };
}
