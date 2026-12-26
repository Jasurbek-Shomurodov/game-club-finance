import { BAR_LINE, COLLECTED_METHODS } from './calculations/collectedMoney';
import type { MethodSums } from './calculations/dayReopen';
import { nameBasedRequestId } from './entryReserveRequestId';

/**
 * The collection request id of one side of a day's close, derived from the
 * state the close read: two closes of the day at the same moment read the same
 * state and send the same id, and `collect_money` (201, behind `collect_day_money`) stores an id once.
 * The till's own check would let the second one through, since other days'
 * money stays in the till and would pay for it.
 *
 * `requests` are the ids of the side's collections already dated that day
 * (`get_day_close_ledger`), so a later collect of the same sum, new money, has
 * another id, and so has one after an equal collection was undone.
 *
 * `nameBasedRequestId` of
 * `close-day:<side>:<clubId>:<date>:<sorted ids>:<amount of each line in fixed order>`.
 */
export function closeDayRequestId(
  side: 'gameClub' | 'bar',
  clubId: string,
  date: string,
  requests: readonly string[],
  amounts: MethodSums,
): Promise<string> {
  const sums = [...COLLECTED_METHODS, BAR_LINE].map((line) => amounts[line] ?? 0).join(',');
  return nameBasedRequestId(`close-day:${side}:${clubId.toLowerCase()}:${date}:${[...requests].sort().join(',')}:${sums}`);
}
