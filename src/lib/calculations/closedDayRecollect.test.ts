import { describe, expect, it } from 'vitest';
import { closedDaysToRecollect, expenseTookGameClubTill, isGameClubTillMethod } from './closedDayRecollect';

describe('closedDaysToRecollect', () => {
  it('picks every closed day on or before each date in its month, earliest first', () => {
    expect(closedDaysToRecollect(['2026-12-03'], ['2026-12-02', '2026-12-01'])).toEqual(['2026-12-01', '2026-12-02']);
    expect(closedDaysToRecollect(['2026-12-02'], ['2026-12-01', '2026-12-02', '2026-12-05'])).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('ignores later closed days and closed days of another month', () => {
    expect(closedDaysToRecollect(['2026-12-03'], ['2026-12-04', '2026-12-10'])).toEqual([]);
    expect(closedDaysToRecollect(['2026-12-01'], ['2026-11-30'])).toEqual([]);
    expect(closedDaysToRecollect(['2026-12-03'], ['2026-11-29', '2026-11-30', '2026-12-05'])).toEqual([]);
  });

  it('dedupes days across dates and returns them ascending', () => {
    expect(closedDaysToRecollect(
      ['2026-12-10', '2026-12-03', '2026-12-04', '2026-11-20'],
      ['2026-12-09', '2026-11-15', '2026-12-02', '2026-12-02', '2026-11-25'],
    )).toEqual(['2026-11-15', '2026-12-02', '2026-12-09']);
  });

  it('skips malformed dates and collects nothing without dates or closed days', () => {
    expect(closedDaysToRecollect(['12/03/2026', ''], ['2026-12-01'])).toEqual([]);
    expect(closedDaysToRecollect([], ['2026-12-01'])).toEqual([]);
    expect(closedDaysToRecollect(['2026-12-03'], [])).toEqual([]);
  });
});

describe('expenseTookGameClubTill', () => {
  const till = { payment_source: 'game_club', payment_method: 'cash', paid_from_reserve: false, paid_from_collected: false };

  it('is true for a Game Club expense paid from the till in sums', () => {
    expect(expenseTookGameClubTill(till)).toBe(true);
    for (const method of ['terminal', 'card', 'playstation']) {
      expect(expenseTookGameClubTill({ ...till, payment_method: method })).toBe(true);
    }
    // Rows from before migrations 136 and 169 have no flags.
    expect(expenseTookGameClubTill({ payment_source: 'game_club', payment_method: 'cash' })).toBe(true);
  });

  it('is false for bar, reserve, collected and USD-account expenses', () => {
    expect(expenseTookGameClubTill({ ...till, payment_source: 'bar' })).toBe(false);
    expect(expenseTookGameClubTill({ ...till, paid_from_reserve: true })).toBe(false);
    expect(expenseTookGameClubTill({ ...till, paid_from_collected: true })).toBe(false);
    expect(expenseTookGameClubTill({ ...till, payment_method: 'usd' })).toBe(false);
  });
});

describe('isGameClubTillMethod', () => {
  it('names the four Game Club till methods only', () => {
    expect(['cash', 'terminal', 'card', 'playstation'].every(isGameClubTillMethod)).toBe(true);
    expect(['usd', 'bar', null, undefined, 1].some(isGameClubTillMethod)).toBe(false);
  });
});
