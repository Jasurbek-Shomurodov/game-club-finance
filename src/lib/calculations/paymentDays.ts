import { businessRangeInstants, serverTodayIso } from '../utils';
import type { InstantRange } from './onlinePayments';

/**
 * Where one day's online payments end and the next day's begin
 * (docs/plans/click-payments-bot.md, slice 2). Day D runs from the close of
 * the day before it to its own close, also when that is after the club's start
 * hour the next morning. Its close is
 *   1. where the next day's saved count began, else where its own saved count
 *      ended (`payment_day_counts`);
 *   2. else the moment its cash entry was first saved, when that is believable;
 *   3. else its normal cutoff, the start hour on the next day.
 * A day that has passed its cutoff without an entry waits to be closed while it
 * believably can be: it has every payment up to now, and the next day has none.
 * So every payment is in exactly one day at any moment, and closing a day makes
 * the next one current at once (`current`), also before the club's start hour
 * (docs/plans/payment-day-changes-at-closing.md).
 *
 * The database (`payment_day_end`, 239) knows closes and cutoffs, not waiting
 * days, and checks a count against them when the count is kept and when it is
 * saved. Where it would begin a count elsewhere than the day begins here, there
 * is no count (`newCount`). For online payments only; every other figure keeps
 * the club's business date.
 */

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

/** A close later than this after the day's cutoff is not believed: the day was entered afterwards. Also in `payment_day_reaches` (239). */
export const LATEST_CLOSE_HOURS = 12;
/** First saves of two days in a row nearer than this are not two closes: the days were entered together. Also in `payment_day_end` (239). */
export const SHORTEST_DAY_HOURS = 1;

/** A day's saved count: the payments it has, from one moment up to, not including, the other. */
export interface SavedPaymentCount {
  /** The business date. */
  date: string;
  counted_from: string;
  counted_until: string;
}

/** A day's cash entry. Edits never move `created_at` (migration 084). */
export interface FirstSave {
  date: string;
  created_at: string | null;
}

/** What decides where days end. A range needs both from two days before it to two days after it (`CLOSE_REACH_DAYS`). */
export interface PaymentDayCloses {
  counts: readonly SavedPaymentCount[];
  saves: readonly FirstSave[];
}
export const CLOSE_REACH_DAYS = 2;

export interface DayClose {
  at: Date;
  /**
   * `closed`: a saved count or a first save. `waiting`: past its cutoff without
   * an entry, and it can still be closed, so for now it ends now. `open`: it has
   * no entry, and ends at the cutoff. `later`: it has one, but not one that
   * tells when the day was closed, so it ends at the cutoff.
   */
  kind: 'closed' | 'waiting' | 'open' | 'later';
}

/** Why a day cannot be counted now: where the day before it ends is not settled. */
export interface CountBlock {
  dayBefore: string;
  /** `open`: it waits to be closed. `unclear`: it was entered after the day itself, and only a count of its own tells where it ends. */
  why: 'open' | 'unclear';
}

/** The day a club's online payments count for at a moment. */
export interface CurrentPaymentDay {
  /** The business date; the one before it while that waits to be closed; the one after it once the business date is closed. */
  date: string;
  /** Where the day before it ended: it counts from there. */
  since: DayClose;
}

/** The ISO date `days` after (or before) this one. */
export function shiftPaymentDate(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The club's days of online payments as they are at `now`. `closes` null: a group without a club, whose days nobody closes. */
export function paymentCalendar(startHour: number, closes: PaymentDayCloses | null, now: Date) {
  const { counts, saves } = closes ?? { counts: [], saves: [] };
  const countOf = new Map(counts.map((count) => [count.date.slice(0, 10), count]));
  const saveOf = new Map(saves.map((save) => [save.date.slice(0, 10), save]));
  const startOf = (date: string) => businessRangeInstants({ from: date, to: date }, startHour).start.getTime();
  const cutoffOf = (date: string) => startOf(shiftPaymentDate(date, 1));

  /** The moment, when the day can have been closed at it; null when not, as after the club's start hour was changed. */
  const believable = (date: string, instant: string | null | undefined): number | null => {
    const at = Date.parse(instant ?? '');
    return at > startOf(date) && at <= cutoffOf(date) + LATEST_CLOSE_HOURS * HOUR_MS ? at : null;
  };
  /** Where the next day's saved count began: the day never ends anywhere else. */
  const limitOf = (date: string) => believable(date, countOf.get(shiftPaymentDate(date, 1))?.counted_from);
  const countedEnd = (date: string) => limitOf(date) ?? believable(date, countOf.get(date)?.counted_until);
  const firstSave = (date: string) => believable(date, saveOf.get(date)?.created_at);

  /** Where the database lets a count of the next day begin: `payment_day_end` (239) without the next day's own first save. */
  const settledEnd = (date: string): number => {
    const counted = countedEnd(date);
    if (counted !== null) return counted;
    const saved = firstSave(date);
    if (saved === null) return cutoffOf(date);
    const previous = shiftPaymentDate(date, -1);
    const before = countedEnd(previous) ?? firstSave(previous);
    const after = countedEnd(shiftPaymentDate(date, 1));
    const shortest = SHORTEST_DAY_HOURS * HOUR_MS;
    return (before === null || before + shortest <= saved) && (after === null || saved + shortest <= after) ? saved : cutoffOf(date);
  };
  /** The day was entered by hand when the next one had its entry already: that did not close it. */
  const enteredAfterNext = (date: string): boolean => {
    const [saved, next] = [firstSave(date), firstSave(shiftPaymentDate(date, 1))];
    return countedEnd(date) === null && saved !== null && next !== null && next <= saved;
  };

  const businessDate = serverTodayIso(now, startHour);
  const yesterday = shiftPaymentDate(businessDate, -1);
  /** The one day that can be past its cutoff and still be closed, when it waits for that. */
  const waiting = closes !== null && !saveOf.has(yesterday) && !saveOf.has(businessDate) && countedEnd(yesterday) === null
    && believable(yesterday, now.toISOString()) !== null ? yesterday : null;

  const endOf = (date: string): number => {
    if (date === waiting) return now.getTime();
    return enteredAfterNext(date) ? cutoffOf(date) : settledEnd(date);
  };

  /** Where the day ends: a payment made at that moment is the next day's. */
  const close = (date: string): DayClose => {
    const at = endOf(date);
    if (date === waiting) return { at: new Date(at), kind: 'waiting' };
    const kind = !saveOf.has(date) ? 'open' : at === cutoffOf(date) ? 'later' : 'closed';
    return { at: new Date(at), kind };
  };

  /** The day a payment made at this moment belongs to. */
  const dateOf = (at: Date): string => {
    const date = serverTodayIso(at, startHour);
    const previous = shiftPaymentDate(date, -1);
    if (at.getTime() < endOf(previous)) return previous;
    return at.getTime() < endOf(date) ? date : shiftPaymentDate(date, 1);
  };

  return {
    close,
    dateOf,

    /** The day before the business date while it waits to be closed and takes its payments, else null. */
    waiting,

    /**
     * The club's day now, "today" for everything about online payments: the
     * business date, the date before it while that waits to be closed, or the
     * date after it as soon as the business date is closed, never a later one.
     * Needs what a range of the business date needs.
     */
    current(): CurrentPaymentDay {
      const date = waiting ?? dateOf(now);
      return { date, since: close(shiftPaymentDate(date, -1)) };
    },

    /** The moments the days `from` to `to` cover together. */
    range({ from, to }: { from: string; to: string }): InstantRange {
      return { start: new Date(endOf(shiftPaymentDate(from, -1))), end: new Date(endOf(to)) };
    },

    /**
     * What a new count of the day covers now: from where the day begins up to
     * now, or to where the day ends when that is earlier. It is what the day
     * has here, except that a day closed before its cutoff can be counted on up
     * to now: saving that count closes it again. A block when the day before
     * has to be closed or counted first, so that no count begins elsewhere than
     * its day. Null for a day that has not started.
     */
    newCount(date: string): InstantRange | CountBlock | null {
      const dayBefore = shiftPaymentDate(date, -1);
      if (dayBefore === waiting) return { dayBefore, why: 'open' };
      const at = now.getTime();
      if (at <= startOf(date)) return null;
      const start = endOf(dayBefore);
      if (start !== settledEnd(dayBefore)) return { dayBefore, why: 'unclear' };
      const end = limitOf(date) === null && at <= cutoffOf(date) ? at : Math.min(at, endOf(date));
      return { start: new Date(start), end: new Date(end) };
    },
  };
}

export type PaymentCalendar = ReturnType<typeof paymentCalendar>;
