import { nameBasedRequestId } from './entryReserveRequestId';

/**
 * The collection request id of the bar's cash a day's close takes, derived
 * from the state the close read: two closes of the day at the same moment
 * read the same state and send the same id, and `collect_money` (201) stores
 * an id once. Its own till check would let the second through: the collect
 * cap (205) adds back stock bought after the last count.
 *
 * `collectedOnDay` is the bar money already collected and dated that day
 * (`get_bar_day_money`), so a later close of the day that takes the same sum
 * again, new money, has another id.
 *
 * `nameBasedRequestId` of `close-bar:<clubId>:<date>:<collectedOnDay>:<amount>`.
 */
export function closeBarRequestId(clubId: string, date: string, collectedOnDay: number, amount: number): Promise<string> {
  return nameBasedRequestId(`close-bar:${clubId.toLowerCase()}:${date}:${collectedOnDay}:${amount}`);
}
