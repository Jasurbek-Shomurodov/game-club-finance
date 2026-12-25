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
 * Every payment is in exactly one day. The database has the same rule
 * (`payment_day_end`, 239) and checks a count against it when the count is kept
 * and when it is saved. For online payments only; every other figure keeps the
 * club's business date.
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
   * `closed`: a saved count or a first save. `open`: the day has no entry.
   * `later`: it has one, but not one that tells when the day was closed, so it
   * ends at the cutoff.
   */
  kind: 'closed' | 'open' | 'later';
}

/** The ISO date `days` after (or before) this one. */
export function shiftPaymentDate(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The club's days of online payments. */
export function paymentCalendar(startHour: number, { counts, saves }: PaymentDayCloses) {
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

  /** `nextSave` false leaves out when the next day was first saved. */
  const endOf = (date: string, nextSave = true): number => {
    const counted = countedEnd(date);
    if (counted !== null) return counted;
    const saved = firstSave(date);
    if (saved === null) return cutoffOf(date);
    const [previous, next] = [shiftPaymentDate(date, -1), shiftPaymentDate(date, 1)];
    const before = countedEnd(previous) ?? firstSave(previous);
    const after = countedEnd(next) ?? (nextSave ? firstSave(next) : null);
    const shortest = SHORTEST_DAY_HOURS * HOUR_MS;
    return (before === null || before + shortest <= saved) && (after === null || saved + shortest <= after) ? saved : cutoffOf(date);
  };

  return {
    /** Where the day ends: a payment made at that moment is the next day's. */
    close(date: string): DayClose {
      const at = endOf(date);
      const kind = !saveOf.has(date) ? 'open' : at === cutoffOf(date) ? 'later' : 'closed';
      return { at: new Date(at), kind };
    },

    /** The moments the days `from` to `to` cover together. */
    range({ from, to }: { from: string; to: string }): InstantRange {
      return { start: new Date(endOf(shiftPaymentDate(from, -1))), end: new Date(endOf(to)) };
    },

    /** The day a payment made at this moment belongs to. */
    dateOf(at: Date): string {
      const date = serverTodayIso(at, startHour);
      const previous = shiftPaymentDate(date, -1);
      if (at.getTime() < endOf(previous)) return previous;
      return at.getTime() < endOf(date) ? date : shiftPaymentDate(date, 1);
    },

    /**
     * What a new count of the day covers at this moment: from the close of the
     * day before it up to now. It ends earlier where the next day's saved count
     * began, and, after the cutoff, at the close of a day that has its entry
     * already or at the cutoff when now is too late to be a close. An earlier
     * count of the day does not limit it before the cutoff. When the day itself
     * was first saved plays no part in where it begins: the save that names the
     * count could otherwise be what refuses it. Null for a day that has not
     * started.
     */
    newCount(date: string, now: Date): InstantRange | null {
      const at = now.getTime();
      if (at <= startOf(date)) return null;
      const end = () => {
        const limit = limitOf(date);
        if (limit !== null) return Math.min(at, limit);
        if (at <= cutoffOf(date)) return at;
        if (saveOf.has(date)) return endOf(date);
        const next = shiftPaymentDate(date, 1);
        const after = countedEnd(next) ?? firstSave(next);
        return believable(date, now.toISOString()) !== null && (after === null || at < after) ? at : cutoffOf(date);
      };
      return { start: new Date(endOf(shiftPaymentDate(date, -1), false)), end: new Date(end()) };
    },
  };
}

export type PaymentCalendar = ReturnType<typeof paymentCalendar>;
