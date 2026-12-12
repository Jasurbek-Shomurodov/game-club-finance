import { describe, expect, it } from 'vitest';
import { barDayMoney, barDayOffer, barDayResult, barDayShortfall, parseBarDayFlows, type BarDayFlows } from './barDayMoney';

const flows = (overrides: Partial<BarDayFlows> = {}): BarDayFlows => ({
  sales: 0, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0, counted: true, ...overrides,
});

describe('parseBarDayFlows', () => {
  it('reads every flow, numeric strings included', () => {
    expect(parseBarDayFlows({
      sales: '936501', purchases: 100000.5, expenses: 20000, reserve: -5000, withdrawals: 0, collected: 3000, counted: true,
    })).toEqual({ sales: 936_501, purchases: 100_000.5, expenses: 20_000, reserve: -5_000, withdrawals: 0, collected: 3_000, counted: true });
  });

  it('reads missing or broken values as nothing, and no reply as null', () => {
    expect(parseBarDayFlows({ sales: 'x' })).toEqual(flows({ counted: false }));
    expect(parseBarDayFlows(null)).toBeNull();
    expect(parseBarDayFlows('oops')).toBeNull();
  });
});

describe('barDayMoney', () => {
  it('is the day\'s sales less what stock, bar expenses, the reserve and withdrawals took', () => {
    expect(barDayMoney(flows({ sales: 1_000_000, purchases: 300_000, expenses: 50_000, reserve: 100_000, withdrawals: 20_000 }), '2026-11-10'))
      .toBe(530_000);
  });

  it('adds a reserve return back (a negative reserve flow)', () => {
    expect(barDayMoney(flows({ sales: 100_000, reserve: -40_000 }), '2026-11-10')).toBe(140_000);
  });

  it('is whole sums and never below zero', () => {
    expect(barDayMoney(flows({ sales: 100_000, purchases: 2_500.75 }), '2026-11-10')).toBe(97_499);
    // An open day: purchases recorded, no sales yet.
    expect(barDayMoney(flows({ purchases: 8_498, counted: false }), '2026-12-03')).toBe(0);
  });

  it('is nothing before the bar till starts (2026-07-01, the bar\'s first day; 219)', () => {
    expect(barDayMoney(flows({ sales: 500_000 }), '2026-06-30')).toBe(0);
    expect(barDayMoney(flows({ sales: 500_000 }), '2026-07-01')).toBe(500_000);
    expect(barDayMoney(flows({ sales: 500_000 }), '2026-07-02')).toBe(500_000);
  });

  it('never counts collections: collecting moves cash, it does not change the day\'s money', () => {
    expect(barDayMoney(flows({ sales: 200_000, collected: 150_000 }), '2026-11-10')).toBe(200_000);
  });
});

describe('barDayResult and barDayShortfall', () => {
  // Square, 6 Dec 2026: 230 000 sold, 780 200 of stock bought from bar cash.
  const shortDay = flows({ sales: 230_000, purchases: 780_200 });

  it('keeps the sign of a day that paid out more than it sold', () => {
    expect(barDayResult(shortDay, '2026-12-06')).toBe(-550_200);
    expect(barDayShortfall(shortDay, '2026-12-06')).toBe(550_200);
    expect(barDayMoney(shortDay, '2026-12-06')).toBe(0);
  });

  it('has no shortfall on a day that covered itself', () => {
    const day = flows({ sales: 885_000, purchases: 80_000, expenses: 80_000 });
    expect(barDayResult(day, '2026-12-05')).toBe(725_000);
    expect(barDayShortfall(day, '2026-12-05')).toBe(0);
  });

  it('is whole sums either way and nothing before the bar till starts', () => {
    expect(barDayResult(flows({ sales: 100_000, purchases: 2_500.75 }), '2026-11-10')).toBe(97_499);
    expect(barDayResult(flows({ purchases: 2_500.75 }), '2026-11-10')).toBe(-2_501);
    expect(barDayShortfall(flows({ purchases: 2_500.75 }), '2026-11-10')).toBe(2_501);
    expect(barDayResult(shortDay, '2026-06-30')).toBe(0);
    expect(barDayShortfall(shortDay, '2026-06-30')).toBe(0);
  });
});

describe('barDayOffer', () => {
  it('offers the day\'s bar money when the till can give it', () => {
    expect(barDayOffer(268_001, 0, 1_000_000)).toBe(268_001);
  });

  it('takes off what was already collected dated that day', () => {
    expect(barDayOffer(268_001, 200_000, 1_000_000)).toBe(68_001);
    expect(barDayOffer(268_001, 268_001, 1_000_000)).toBe(0);
    expect(barDayOffer(268_001, 300_000, 1_000_000)).toBe(0);
  });

  it('never offers more than the till can give from that day on', () => {
    expect(barDayOffer(936_501, 0, 500_000)).toBe(500_000);
    expect(barDayOffer(936_501, 0, 0)).toBe(0);
  });

  it('is whole sums, never below zero', () => {
    expect(barDayOffer(100.9, 0, 1_000.5)).toBe(100);
    expect(barDayOffer(-5, 0, 100)).toBe(0);
    expect(barDayOffer(100, 0, -5)).toBe(0);
  });
});
