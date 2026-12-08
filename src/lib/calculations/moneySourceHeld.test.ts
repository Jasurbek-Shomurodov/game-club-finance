import { describe, expect, it } from 'vitest';
import { parseCollectionBalances } from './collectedMoney';
import { moneySourceHeld, NO_MONEY_SOURCE_HOLDINGS, wholeSums, type MoneySourceHoldings } from './moneySourceHeld';

const holdings: MoneySourceHoldings = {
  methodLeft: { cash: 1_000_000, terminal: 300_000, card: 0, playstation: 80_000, usd: 250.5 },
  collected: parseCollectionBalances({
    cash: { till: 400_000, collected: 600_000 },
    terminal: { till: 900_000, collected: 120_000 },
    card: { till: 0, collected: 0 },
    playstation: { till: 50_000, collected: 0 },
    bar: { till: 75_500.6, collected: 40_000.9, month_sales: 900_000 },
  }),
  reserveSums: 2_500_000.7,
};

describe('wholeSums', () => {
  it('rounds a balance down to whole sums and keeps a shortfall as it is', () => {
    expect(wholeSums(10.9)).toBe(10);
    expect(wholeSums(-500)).toBe(-500);
    expect(wholeSums(0)).toBe(0);
    expect(wholeSums(null)).toBeNull();
  });
});

describe('moneySourceHeld', () => {
  it('caps Game Club money by what the till holds on the day', () => {
    expect(moneySourceHeld('game_club', 'cash', holdings)).toBe(400_000);
    expect(moneySourceHeld('game_club', 'terminal', holdings)).toBe(300_000);
    expect(moneySourceHeld('game_club', 'playstation', holdings)).toBe(50_000);
  });

  it('keeps the month figure without a till figure, and limits nothing before 125', () => {
    expect(moneySourceHeld('game_club', 'cash', { ...holdings, collected: null })).toBe(1_000_000);
    expect(moneySourceHeld('game_club', 'cash', { ...holdings, methodLeft: null })).toBeNull();
  });

  it('reads collected money per method, never in dollars', () => {
    expect(moneySourceHeld('collected', 'cash', holdings)).toBe(600_000);
    expect(moneySourceHeld('collected', 'terminal', holdings)).toBe(120_000);
    expect(moneySourceHeld('collected', 'usd', holdings)).toBeNull();
    expect(moneySourceHeld('collected', 'cash', NO_MONEY_SOURCE_HOLDINGS)).toBeNull();
  });

  it('reads collected bar money in cash only', () => {
    expect(moneySourceHeld('collected_bar', 'cash', holdings)).toBe(40_000);
    expect(moneySourceHeld('collected_bar', 'terminal', holdings)).toBeNull();
  });

  it('reads the reserve as its whole sums, and its dollars for dollars', () => {
    expect(moneySourceHeld('reserve', 'cash', holdings)).toBe(2_500_000);
    expect(moneySourceHeld('reserve', 'terminal', holdings)).toBe(2_500_000);
    expect(moneySourceHeld('reserve', 'usd', holdings)).toBe(250.5);
    expect(moneySourceHeld('reserve', 'cash', NO_MONEY_SOURCE_HOLDINGS)).toBeNull();
  });

  it('leaves Bar money unlimited unless the bar till is asked for, and then shows its cash', () => {
    expect(moneySourceHeld('bar', 'cash', holdings)).toBeNull();
    expect(moneySourceHeld('bar', 'cash', holdings, { barTill: true })).toBe(75_500);
    expect(moneySourceHeld('bar', 'terminal', holdings, { barTill: true })).toBeNull();
    expect(moneySourceHeld('bar', 'cash', NO_MONEY_SOURCE_HOLDINGS, { barTill: true })).toBeNull();
  });
});
