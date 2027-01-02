import type { OwnerWithdrawalSource } from '@/types';

/** Days of a month, as numbers: `[1, 5]` is the 1st to the 5th, `[9, 9]` the 9th alone. */
export type DayRange = [number, number];

export interface MonthCloseReview {
  /** Days with income saved that nobody closed yet. */
  notClosed: DayRange[];
  /** Days with no income saved, closed or not. */
  withoutEntry: DayRange[];
  /**
   * Sides whose month is below zero, with how much: its profit was taken, moved
   * on or reserved, and an expense entered later took it under what was left.
   */
  overdrawn: { source: OwnerWithdrawalSource; amount: number }[];
}

function dayRanges(days: readonly number[]): DayRange[] {
  const ranges: DayRange[] = [];
  for (const day of days) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === day - 1) last[1] = day;
    else ranges.push([day, day]);
  }
  return ranges;
}

/**
 * What an owner should look at before closing a month (OWN-R69). None of it
 * stops the close. `to` is the month's last day, `left` what each side's month
 * has left to take (after carryovers and the reserve), signed.
 */
export function reviewMonthClose({ to, entryDates, closedDates, left }: {
  to: string;
  entryDates: readonly string[];
  closedDates: readonly string[];
  left: Readonly<Record<OwnerWithdrawalSource, number>>;
}): MonthCloseReview {
  const withEntry = new Set(entryDates);
  const closed = new Set(closedDates);
  const month = to.slice(0, 8);
  const days = Array.from({ length: Number(to.slice(8)) }, (_, index) => index + 1);
  const dateOf = (day: number) => `${month}${String(day).padStart(2, '0')}`;
  return {
    notClosed: dayRanges(days.filter((day) => withEntry.has(dateOf(day)) && !closed.has(dateOf(day)))),
    withoutEntry: dayRanges(days.filter((day) => !withEntry.has(dateOf(day)))),
    // Less than one sum is the bar's rounding, not money.
    overdrawn: (['game_club', 'bar'] as const).filter((source) => left[source] <= -1).map((source) => ({ source, amount: Math.round(-left[source]) })),
  };
}

/** "1–5, 9, 20–31". */
export const formatDayRanges = (ranges: readonly DayRange[]) => ranges.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
