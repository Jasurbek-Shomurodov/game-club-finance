import { serverTodayIso } from '../../utils';
import { paymentCalendar, shiftPaymentDate, type PaymentDayCloses } from '../paymentDays';

/**
 * Generated weeks of a club closing its days, the same ones for the calendar
 * alone (`paymentDays.test.ts`) and for the database's functions
 * (`supabase/paymentDayMigration.test.ts`): saves by hand, counts, closes in
 * the evening, the next morning and days later, days left out, deleted, moved
 * to another date and saved again.
 */

export const START_HOUR = 6;
export const FIRST_DATE = '2026-11-09';
export const DATES = Array.from({ length: 12 }, (_, index) => shiftPaymentDate(FIRST_DATE, index - 2));

export interface PaymentDayStep {
  at: Date;
  /** `count`: tapped and saved at once. `tap`: tapped, for a later `use`. */
  kind: 'save' | 'count' | 'tap' | 'use' | 'delete' | 'move';
  date: string;
}

/** mulberry32: the same numbers every run. */
export function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
  };
}

const KINDS: PaymentDayStep['kind'][] = ['save', 'save', 'save', 'save', 'count', 'count', 'count', 'count', 'tap', 'tap', 'use', 'use', 'delete', 'move'];

/** One club's week, oldest first. Several steps can be minutes apart, as when days are entered together. */
export function paymentDaySteps(seed: number): PaymentDayStep[] {
  const next = random(seed);
  let at = Date.parse(`${FIRST_DATE}T05:00:00.000Z`);
  const steps: PaymentDayStep[] = [];
  while (steps.length < 24) {
    at += (next(3) === 0 ? 1 + next(20) : 60 + next(11 * 60)) * 60_000 + next(1_000);
    const now = new Date(at);
    const today = serverTodayIso(now, START_HOUR);
    const date = shiftPaymentDate(today, -[0, 0, 1, 1, 1, 2, 3][next(7)]);
    if (today > DATES[DATES.length - 3]) break;
    if (date >= FIRST_DATE) steps.push({ at: now, kind: KINDS[next(KINDS.length)], date });
  }
  return steps;
}

/** Long after every week here: no day waits to be closed any more. */
export const AFTERWARDS = new Date('2027-06-01T00:00:00Z');

/** What is wrong with these days as they are at `now`, nothing when every payment is in exactly one of them and a saved count has exactly its day's payments. */
export function paymentDayProblems(closes: PaymentDayCloses, now = AFTERWARDS): string[] {
  const calendar = paymentCalendar(START_HOUR, closes, now);
  const days = DATES.map((date) => {
    const { start, end } = calendar.range({ from: date, to: date });
    return { date, start: start.getTime(), end: end.getTime() };
  });
  return [
    ...days.flatMap(({ date, start, end }, index) => [
      index > 0 && start !== days[index - 1].end && `${date} does not begin where the day before it ends`,
      end <= start && `${date} is empty`,
      (calendar.dateOf(new Date(start)) !== date || calendar.dateOf(new Date(end - 1)) !== date) && `a payment of ${date} is dated to another day`,
    ]),
    ...closes.counts.map((count) => {
      const day = days.find(({ date }) => date === count.date.slice(0, 10));
      return (day?.start !== Date.parse(count.counted_from) || day.end !== Date.parse(count.counted_until)) && `${count.date} does not have what its saved count has`;
    }),
  ].filter((problem) => problem !== false);
}

/** Moments of the business day after `date` at which something can change: its start, the last one `date` can be closed at, and those around them. */
export const edgesAfter = (date: string): Date[] => {
  const cutoff = Date.parse(`${shiftPaymentDate(date, 1)}T01:00:00.000Z`);
  return [-1, 0, 1, 3 * 3_600_000, 12 * 3_600_000, 12 * 3_600_000 + 1].map((off) => new Date(cutoff + off));
};

/** Every count the app would make at `now`, and what the app shows of that day then. */
export function possibleCounts(closes: PaymentDayCloses, now: Date) {
  const calendar = paymentCalendar(START_HOUR, closes, now);
  return DATES.flatMap((date) => {
    const range = calendar.newCount(date);
    if (range === null || 'why' in range) return [];
    const { start, end } = calendar.range({ from: date, to: date });
    const { at, kind } = calendar.close(date);
    const cutoff = Date.parse(`${shiftPaymentDate(date, 1)}T01:00:00.000Z`);
    return [{
      date, range,
      shown: { start, end: end < now ? end : now },
      /** Closed before its cutoff, which has not passed: counting it again closes it now instead. */
      closesAgain: kind === 'closed' && at < now && now.getTime() <= cutoff,
    }];
  });
}

/** The counts that would begin or end elsewhere than the day the app shows at that moment. There is none. */
export const countProblems = (closes: PaymentDayCloses, now: Date): string[] => possibleCounts(closes, now)
  .filter(({ range, shown, closesAgain }) => range.start.getTime() !== shown.start.getTime() || range.end.getTime() !== (closesAgain ? now : shown.end).getTime())
  .map(({ date, range, shown }) => `at ${now.toISOString()} a count of ${date} has ${range.start.toISOString()} to ${range.end.toISOString()}, the app ${shown.start.toISOString()} to ${shown.end.toISOString()}`);
