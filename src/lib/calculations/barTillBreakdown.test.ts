import { describe, expect, it } from 'vitest';
import { barMoneyNowFigures, barTillBreakdown, barTillRunningSum, barTillShortfall, parseBarTillFlows, type BarTillFlows, type BarTillLine } from './barTillBreakdown';

const flows = (overrides: Partial<BarTillFlows> = {}): BarTillFlows => ({
  carriedIn: 0,
  sales: 0,
  purchases: 0,
  expenses: 0,
  reserve: 0,
  withdrawals: 0,
  collected: 0,
  ...overrides,
});

const total = (lines: BarTillLine[]) => lines.reduce((sum, line) => sum + line.amount, 0);

describe('parseBarTillFlows', () => {
  it('reads every flow, numeric strings included, and not the stock bought after the last count (225)', () => {
    expect(parseBarTillFlows({
      sales: '82480000',
      purchases: 66_527_438.79,
      purchases_uncounted: '7000',
      expenses: 5_182_900,
      reserve: -10_000,
      withdrawals: 4_528_547,
      collected: 0,
      counted_through: '2026-12-11',
    })).toEqual(flows({
      sales: 82_480_000,
      purchases: 66_527_438.79,
      expenses: 5_182_900,
      reserve: -10_000,
      withdrawals: 4_528_547,
    }));
  });

  it('reads what was carried over into the first day (234), and 0 from a reply without the key', () => {
    expect(parseBarTillFlows({ carried_in: '9186487', sales: 5 })).toEqual(flows({ carriedIn: 9_186_487, sales: 5 }));
    expect(parseBarTillFlows({ sales: 5 })).toEqual(flows({ sales: 5 }));
  });

  it('reads missing or broken values as nothing, and no reply as null', () => {
    expect(parseBarTillFlows({ sales: 'x', counted_through: 'never' })).toEqual(flows());
    expect(parseBarTillFlows(null)).toBeNull();
    expect(parseBarTillFlows('oops')).toBeNull();
    expect(parseBarTillFlows([])).toBeNull();
  });
});

describe('barTillRunningSum', () => {
  it('starts from what was carried over', () => {
    expect(barTillRunningSum(flows({ carriedIn: 500_000 }))).toBe(500_000);
    expect(barTillRunningSum(flows({ carriedIn: 500_000, sales: 300_000, purchases: 150_000, expenses: 20_000, reserve: 10_000, withdrawals: 5_000, collected: 15_000 }))).toBe(600_000);
  });
});

describe('barTillShortfall', () => {
  it('counts what was carried over: it covers a till that would be short', () => {
    const short = { sales: 1_000_000, purchases: 2_079_585.79 };
    expect(barTillShortfall(flows(short))).toBe(1_079_586);
    expect(barTillShortfall(flows({ ...short, carriedIn: 1_000_000 }))).toBe(79_586);
    expect(barTillShortfall(flows({ ...short, carriedIn: 9_186_487 }))).toBe(0);
  });

  it("is how far the flows' sum is below zero, in whole sums", () => {
    expect(barTillShortfall(flows({ sales: 100_000, purchases: 150_000 }))).toBe(50_000);
    expect(barTillShortfall(flows({ sales: 1_000_000, purchases: 1_500_000, expenses: 79_585.79, collected: 500_000 }))).toBe(1_079_586);
    expect(barTillShortfall(flows({ reserve: -10_000, withdrawals: 30_000 }))).toBe(20_000);
  });

  it('is 0 for a till at or above zero and for under one sum', () => {
    expect(barTillShortfall(flows())).toBe(0);
    expect(barTillShortfall(flows({ sales: 400_000 }))).toBe(0);
    expect(barTillShortfall(flows({ purchases: 0.99 }))).toBe(0);
    expect(barTillShortfall(flows({ purchases: 1 }))).toBe(1);
    // Float noise is not a sum: 0.1 + 0.2 against 0.3.
    expect(barTillShortfall(flows({ sales: 0.3, purchases: 0.1, expenses: 0.2 }))).toBe(0);
  });
});

describe('barMoneyNowFigures', () => {
  it('adds the till to what the collector holds', () => {
    expect(barMoneyNowFigures({ till: 44_000, collected: 100_000, shortfall: 0 })).toEqual({ collected: 100_000, till: 44_000, shortfall: 0, tillEnd: 44_000, total: 144_000 });
    expect(barMoneyNowFigures({ till: 0, collected: 100_000, shortfall: 0 })).toMatchObject({ tillEnd: 0, total: 100_000 });
  });

  it('takes a shortfall off, below zero when more is missing than was collected', () => {
    expect(barMoneyNowFigures({ till: 0, collected: 3_117_348, shortfall: 1_079_586 })).toMatchObject({ tillEnd: -1_079_586, total: 2_037_762 });
    expect(barMoneyNowFigures({ till: 0, collected: 30_000, shortfall: 50_000 })).toMatchObject({ total: -20_000 });
  });

  it('adds up in whole sums exactly as shown', () => {
    expect(barMoneyNowFigures({ till: 0, collected: 100.6, shortfall: 50 })).toMatchObject({ collected: 101, total: 51 });
    expect(barMoneyNowFigures({ till: 1_000, collected: 99.4, shortfall: 0 })).toMatchObject({ collected: 99, total: 1_099 });
  });

  it('gives no total while the shortfall is unknown', () => {
    expect(barMoneyNowFigures({ till: 0, collected: 100_000, shortfall: null })).toBeNull();
  });
});

describe('barTillBreakdown', () => {
  it('adds up to the bar till: Square on 12 Dec 2026', () => {
    const square = flows({
      sales: 82_480_000,
      purchases: 66_527_438.79,
      expenses: 5_182_900,
      withdrawals: 4_528_547,
    });
    const lines = barTillBreakdown(square, 6_241_114);
    expect(lines).toEqual([
      { key: 'sales', amount: 82_480_000 },
      { key: 'purchases', amount: -66_527_438.79 },
      { key: 'expenses', amount: -5_182_900 },
      { key: 'withdrawals', amount: -4_528_547 },
    ]);
    // The till is floored to whole sums: the fraction of a sum is no difference.
    expect(Math.floor(total(lines))).toBe(6_241_114);
  });

  it('starts with what was carried over, and leaves it out when nothing was', () => {
    // Square on 25 Dec 2026: a till short by 1 079 586 without the 9 186 487 carried over from November.
    const square = flows({ carriedIn: 9_186_487, sales: 1_000_000, purchases: 2_079_586 });
    const lines = barTillBreakdown(square, 8_106_901);
    expect(lines).toEqual([
      { key: 'carriedOver', amount: 9_186_487 },
      { key: 'sales', amount: 1_000_000 },
      { key: 'purchases', amount: -2_079_586 },
    ]);
    expect(total(lines)).toBe(8_106_901);
    expect(barTillBreakdown({ ...square, carriedIn: 0 }, 0).map((line) => line.key)).toEqual(['sales', 'purchases', 'other']);
  });

  it('takes every stock purchase off on its own day, counted or not: no line adds any back (225)', () => {
    // 207 000 bought, 7 000 of it after the last counted day: the till shows 293 000.
    const lines = barTillBreakdown(flows({ sales: 500_000, purchases: 207_000 }), 293_000);
    expect(lines).toEqual([
      { key: 'sales', amount: 500_000 },
      { key: 'purchases', amount: -207_000 },
    ]);
    expect(total(lines)).toBe(293_000);
  });

  it('takes the reserve, withdrawals and collections out, and adds a reserve return back', () => {
    expect(barTillBreakdown(flows({ sales: 1_000_000, reserve: 30_000, collected: 200_000 }), 770_000)).toEqual([
      { key: 'sales', amount: 1_000_000 },
      { key: 'reserve', amount: -30_000 },
      { key: 'collected', amount: -200_000 },
    ]);
    expect(barTillBreakdown(flows({ sales: 100_000, reserve: -40_000 }), 140_000)).toEqual([
      { key: 'sales', amount: 100_000 },
      { key: 'reserve', amount: 40_000 },
    ]);
  });

  it('shows what the flows do not explain on a line of its own, so the lines still add up', () => {
    // Floored at zero: the flows leave -50 000, the till shows 0.
    const floored = barTillBreakdown(flows({ sales: 100_000, purchases: 150_000 }), 0);
    expect(floored.at(-1)).toEqual({ key: 'other', amount: 50_000 });
    expect(total(floored)).toBe(0);
    // Capped by a later day.
    const capped = barTillBreakdown(flows({ sales: 400_000 }), 250_000);
    expect(capped).toEqual([{ key: 'sales', amount: 400_000 }, { key: 'other', amount: -150_000 }]);
  });

  it('ends in the shortfall, with nothing lifting it to 0, when the till is short', () => {
    const short = flows({ sales: 1_000_000, purchases: 2_079_585.79 });
    const lines = barTillBreakdown(short, -barTillShortfall(short));
    expect(lines.map((line) => line.key)).toEqual(['sales', 'purchases']);
  });

  it('leaves zero lines out but always shows bar sales', () => {
    expect(barTillBreakdown(flows(), 0)).toEqual([{ key: 'sales', amount: 0 }]);
  });
});
