import { describe, expect, it } from 'vitest';
import { barTillBreakdown, parseBarTillFlows, type BarTillFlows, type BarTillLine } from './barTillBreakdown';

const flows = (overrides: Partial<BarTillFlows> = {}): BarTillFlows => ({
  sales: 0,
  purchases: 0,
  purchasesUncounted: 0,
  expenses: 0,
  reserve: 0,
  withdrawals: 0,
  collected: 0,
  countedThrough: null,
  ...overrides,
});

const total = (lines: BarTillLine[]) => lines.reduce((sum, line) => sum + line.amount, 0);

describe('parseBarTillFlows', () => {
  it('reads every flow, numeric strings included', () => {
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
      purchasesUncounted: 7_000,
      expenses: 5_182_900,
      reserve: -10_000,
      withdrawals: 4_528_547,
      countedThrough: '2026-12-11',
    }));
  });

  it('reads missing or broken values as nothing, and no reply as null', () => {
    expect(parseBarTillFlows({ sales: 'x', counted_through: 'never' })).toEqual(flows());
    expect(parseBarTillFlows(null)).toBeNull();
    expect(parseBarTillFlows('oops')).toBeNull();
    expect(parseBarTillFlows([])).toBeNull();
  });
});

describe('barTillBreakdown', () => {
  it('adds up to the bar till: Square on 12 Dec 2026', () => {
    const square = flows({
      sales: 82_480_000,
      purchases: 66_527_438.79,
      expenses: 5_182_900,
      withdrawals: 4_528_547,
      countedThrough: '2026-12-11',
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

  it('adds stock bought after the last counted day back', () => {
    const lines = barTillBreakdown(flows({ sales: 500_000, purchases: 207_000, purchasesUncounted: 7_000, countedThrough: '2026-12-04' }), 300_000);
    expect(lines).toEqual([
      { key: 'sales', amount: 500_000 },
      { key: 'purchases', amount: -207_000 },
      { key: 'purchasesUncounted', amount: 7_000 },
    ]);
    expect(total(lines)).toBe(300_000);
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

  it('leaves zero lines out but always shows bar sales', () => {
    expect(barTillBreakdown(flows(), 0)).toEqual([{ key: 'sales', amount: 0 }]);
  });
});
