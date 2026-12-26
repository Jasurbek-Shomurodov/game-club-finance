import { describe, expect, it } from 'vitest';
import { expenseTookGameClubTill, isGameClubTillMethod } from './closedDayRecollect';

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
