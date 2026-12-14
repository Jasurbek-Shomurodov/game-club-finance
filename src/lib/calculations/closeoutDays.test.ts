import { describe, expect, it } from 'vitest';
import { closeoutDayCounts, closeoutDayShown, isMoneyDay } from './closeoutDays';

const moneyOpen = { date: '2026-12-01', activities: [{ id: 'a' }] };
const moneyClosed = { date: '2026-12-02', activities: [{ id: 'b' }, { id: 'c' }] };
const debtOnly = { date: '2026-12-03', activities: [] };
const debtOnlyTicked = { date: '2026-12-04', activities: [] };
const ticked = new Set(['2026-12-02', '2026-12-04']);
const isCollected = (date: string) => ticked.has(date);

describe('isMoneyDay', () => {
  it('is a day with at least one entry; a debt-only day is not one (D8)', () => {
    expect(isMoneyDay(moneyOpen)).toBe(true);
    expect(isMoneyDay(debtOnly)).toBe(false);
  });
});

describe('closeoutDayCounts', () => {
  it('counts money days only under All, Open and Closed (REP-R38, REP-R93)', () => {
    expect(closeoutDayCounts([moneyOpen, moneyClosed, debtOnly, debtOnlyTicked], isCollected))
      .toEqual({ all: 2, pending: 1, collected: 1 });
  });

  it('is zero everywhere for a period of debt-only days', () => {
    expect(closeoutDayCounts([debtOnly], isCollected)).toEqual({ all: 0, pending: 0, collected: 0 });
  });
});

describe('closeoutDayShown', () => {
  it('lists every day under All, a debt-only day included', () => {
    expect([moneyOpen, moneyClosed, debtOnly, debtOnlyTicked].every((day) => closeoutDayShown(day, 'all', isCollected))).toBe(true);
  });

  it('lists only open money days under Open and closed money days under Closed, never a debt-only day', () => {
    const days = [moneyOpen, moneyClosed, debtOnly, debtOnlyTicked];
    expect(days.filter((day) => closeoutDayShown(day, 'pending', isCollected)).map((day) => day.date)).toEqual(['2026-12-01']);
    expect(days.filter((day) => closeoutDayShown(day, 'collected', isCollected)).map((day) => day.date)).toEqual(['2026-12-02']);
  });
});
