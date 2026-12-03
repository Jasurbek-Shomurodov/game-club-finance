import { describe, expect, it } from 'vitest';
import { clampWithdrawalInput, wholeSumLimit } from './withdrawalInput';

describe('clampWithdrawalInput', () => {
  it('caps typed and pasted amounts at the available profit', () => {
    expect(clampWithdrawalInput('5 555 555 555', 7391000)).toBe('7 391 000');
    expect(clampWithdrawalInput('9'.repeat(400), 7391000)).toBe('7 391 000');
  });

  it('preserves smaller amounts, the exact maximum, and clearing the field', () => {
    expect(clampWithdrawalInput('1234', 7391000)).toBe('1 234');
    expect(clampWithdrawalInput('7391000', 7391000)).toBe('7 391 000');
    expect(clampWithdrawalInput('', 7391000)).toBe('');
  });

  it('reapplies a reduced balance without rounding above it', () => {
    expect(clampWithdrawalInput('7 391 000', 1000.75)).toBe('1 000');
    expect(clampWithdrawalInput('1000', 0)).toBe('0');
    expect(clampWithdrawalInput('1000', -100)).toBe('0');
    expect(clampWithdrawalInput('1000', NaN)).toBe('0');
  });
});

describe('wholeSumLimit', () => {
  it('offers the whole sums a fractional balance can give, rounded down', () => {
    expect(wholeSumLimit(10437478.947)).toBe(10437478);
    expect(wholeSumLimit(9186487.6)).toBe(9186487);
    expect(wholeSumLimit(1000.999)).toBe(1000);
  });

  it('keeps whole limits as they are', () => {
    expect(wholeSumLimit(7391000)).toBe(7391000);
    expect(wholeSumLimit(0)).toBe(0);
  });

  it('never offers less than nothing or something unknown', () => {
    expect(wholeSumLimit(0.4)).toBe(0);
    expect(wholeSumLimit(-100)).toBe(0);
    expect(wholeSumLimit(-0.5)).toBe(0);
    expect(wholeSumLimit(NaN)).toBe(0);
    expect(wholeSumLimit(Infinity)).toBe(0);
    expect(wholeSumLimit(-Infinity)).toBe(0);
  });

  it('is the cap the input clamps to', () => {
    expect(clampWithdrawalInput('9 186 488', 9186487.6)).toBe('9 186 487');
  });
});
