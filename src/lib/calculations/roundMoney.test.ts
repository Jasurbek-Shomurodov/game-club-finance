import { describe, expect, it } from 'vitest';
import { roundMoney, roundMoneyFields } from './roundMoney';

describe('roundMoney (decision D6)', () => {
  it('rounds to the tiyin, so a sum added in one pass equals the same sum added per day', () => {
    const onePass = 504_000 - 319_999.9 - 40_000;
    expect(onePass).not.toBe(144_000.1);
    expect(roundMoney(onePass)).toBe(144_000.1);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(2_333.335)).toBe(2_333.34);
    expect(roundMoney(1.005)).toBe(1.01);
  });

  it('leaves whole sums and exact tiyin alone, and never gives -0', () => {
    expect(roundMoney(1_710_000)).toBe(1_710_000);
    expect(roundMoney(-120_000)).toBe(-120_000);
    expect(roundMoney(-0.25)).toBe(-0.25);
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    expect(Object.is(roundMoney(-0), 0)).toBe(true);
    expect(roundMoney(Number.NaN)).toBeNaN();
  });

  it('roundMoneyFields rounds only the named number fields', () => {
    const figures = { left: 144_000.09999999998, units: 0.333333, note: 'x', missing: undefined as number | undefined };
    expect(roundMoneyFields(figures, ['left', 'note', 'missing'])).toEqual({ left: 144_000.1, units: 0.333333, note: 'x', missing: undefined });
    expect(figures.left).toBe(144_000.09999999998);
  });
});
