import { describe, expect, it } from 'vitest';
import { formatDayRanges, reviewMonthClose } from './monthClose';

const day = (number: number) => `2026-12-${String(number).padStart(2, '0')}`;
const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => day(from + index));

describe('reviewMonthClose', () => {
  it('lists the days nobody closed and the days without an entry, each day once', () => {
    const review = reviewMonthClose({
      to: '2026-12-31',
      entryDates: [...days(3, 20), ...days(22, 31)],
      // The 2nd was closed with no income saved; the 21st was not closed either.
      closedDates: [day(2), ...days(3, 8), ...days(10, 20), ...days(22, 29)],
      left: { game_club: 0, bar: 250_000 },
    });
    expect(review).toEqual({ notClosed: [[9, 9], [30, 31]], withoutEntry: [[1, 2], [21, 21]], overdrawn: [] });
    expect(formatDayRanges(review.notClosed)).toBe('9, 30–31');
  });

  it('has nothing to say about a month with every day entered and closed', () => {
    expect(reviewMonthClose({ to: '2026-12-31', entryDates: days(1, 31), closedDates: days(1, 31), left: { game_club: 0, bar: -0.4 } }))
      .toEqual({ notClosed: [], withoutEntry: [], overdrawn: [] });
  });

  it('knows how long the month is', () => {
    expect(reviewMonthClose({ to: '2027-02-28', entryDates: [], closedDates: [], left: { game_club: 0, bar: 0 } }).withoutEntry).toEqual([[1, 28]]);
  });

  it('names each side whose month is below zero, never the two together', () => {
    expect(reviewMonthClose({ to: '2026-12-31', entryDates: days(1, 31), closedDates: days(1, 31), left: { game_club: -600_000, bar: 100_000 } }).overdrawn)
      .toEqual([{ source: 'game_club', amount: 600_000 }]);
    expect(reviewMonthClose({ to: '2026-12-31', entryDates: days(1, 31), closedDates: days(1, 31), left: { game_club: -1, bar: -2000.4 } }).overdrawn)
      .toEqual([{ source: 'game_club', amount: 1 }, { source: 'bar', amount: 2000 }]);
  });
});
