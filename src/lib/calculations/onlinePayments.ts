import { roundMoney } from './roundMoney';

/**
 * Totals of the online payments the payments bot saved from payment services'
 * messages (docs/plans/click-payments-bot.md, migration 238). They are for
 * comparing with what the club recorded; nothing here enters income, profit, a
 * till or any other figure.
 */

/** A saved payment as the totals read it. */
export interface MonitoredPaymentRow {
  /** The label it is counted under: the group's source when it was counted. */
  source: string;
  amount: number | string;
  paid_at: string;
  telegram_chat_id: number;
  /** The number the service prints beside the place's name, if any. */
  service_number: number | null;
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

/** How many payments the range has and what they add up to, to the tiyin. */
export function sumMonitoredPayments(rows: readonly MonitoredPaymentRow[], range: InstantRange): PaymentTotals {
  const counted = rows.filter((row) => within(row.paid_at, range));
  return { count: counted.length, total: roundMoney(counted.reduce((sum, row) => sum + Number(row.amount), 0)) };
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
 * One service's numbers in the groups where it sends more than one, in order;
 * usually none. A second number in a club's group may be another club's, so
 * the total is shown with a warning.
 */
export function mixedServiceNumbers(rows: readonly MonitoredPaymentRow[]): number[] {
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
