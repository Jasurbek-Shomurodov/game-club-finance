import { roundMoney } from './roundMoney';

/**
 * Totals of the online payments the payments bot saved from payment services'
 * messages (docs/plans/click-payments-bot.md, migration 238). They are for
 * comparing with what the club recorded; nothing here enters income, profit, a
 * till or any other figure.
 */

/** The payments of one range, label, group and service number, as the database sums them (`get_online_payment_totals`, 241). */
export interface PaymentTotalsRow {
  /** The place of the range among those asked for. */
  range: number;
  /** The label they are counted under: the group's source when they were counted. */
  source: string;
  telegram_chat_id: number;
  /** The number the service prints beside the place's name, if any. */
  service_number: number | null;
  payment_count: number;
  total: number | string;
}

/** A message a person has to look at; its own time when it had one, else when it arrived. */
export interface PaymentFlagRow {
  paid_at: string | null;
  received_at: string;
}

export interface PaymentTotals {
  count: number;
  total: number;
}

/** From `start` up to, not including, `end`. */
export interface InstantRange {
  start: Date;
  end: Date;
}

const within = (instant: string, { start, end }: InstantRange) => {
  const time = Date.parse(instant);
  return time >= start.getTime() && time < end.getTime();
};

/** How many payments the range at this place has and what they add up to, to the tiyin. */
export function totalsOfRange(rows: readonly PaymentTotalsRow[], range: number): PaymentTotals {
  return addPaymentTotals(rows.filter((row) => row.range === range).map((row) => ({ count: row.payment_count, total: Number(row.total) })));
}

export function countPaymentFlags(rows: readonly PaymentFlagRow[], range: InstantRange): number {
  return rows.filter((row) => within(row.paid_at ?? row.received_at, range)).length;
}

/** Several totals together: of several services, or several clubs. */
export function addPaymentTotals(totals: readonly PaymentTotals[]): PaymentTotals {
  return {
    count: totals.reduce((sum, item) => sum + item.count, 0),
    total: roundMoney(totals.reduce((sum, item) => sum + item.total, 0)),
  };
}

/**
 * Why a source's day has the payments it has. Without payments a day has no
 * data, never 0: `never` when the source has none at all, `before` when its
 * first one was made on a later day, else `none`. `partial`: its first payment
 * ever is of this day, so earlier ones of the day may be missing.
 */
export type PaymentDataState = 'whole' | 'partial' | 'none' | 'before' | 'never';

export function paymentDataState({ count, firstDate }: { count: number; firstDate: string | null }, date: string): PaymentDataState {
  if (count > 0) return firstDate === date ? 'partial' : 'whole';
  if (firstDate === null) return 'never';
  return firstDate > date ? 'before' : 'none';
}

/**
 * A day's saved Terminal amount, or its QR amount where it has the QR field,
 * minus its online payments, in whole UZS as both take them. Null when there is nothing to compare: no entry, or no
 * online data.
 */
export function savedDifference(saved: number | null, { count, total }: PaymentTotals): number | null {
  return saved === null || count === 0 ? null : saved - Math.round(total);
}

/**
 * One service's numbers in the groups where it sends more than one, in order;
 * usually none. A second number in a club's group may be another club's, so
 * the total is shown with a warning.
 */
export function mixedServiceNumbers(rows: ReadonlyArray<Pick<PaymentTotalsRow, 'telegram_chat_id' | 'service_number'>>): number[] {
  const byGroup = new Map<number, Set<number>>();
  for (const { telegram_chat_id: group, service_number: number } of rows) {
    if (number !== null) byGroup.set(group, (byGroup.get(group) ?? new Set()).add(number));
  }
  const mixed = [...byGroup.values()].filter((numbers) => numbers.size > 1).flatMap((numbers) => [...numbers]);
  return [...new Set(mixed)].sort((a, b) => a - b);
}

/** The one range that covers all of these. */
export function coveringRange(ranges: readonly InstantRange[]): InstantRange {
  return {
    start: new Date(Math.min(...ranges.map(({ start }) => start.getTime()))),
    end: new Date(Math.max(...ranges.map(({ end }) => end.getTime()))),
  };
}
