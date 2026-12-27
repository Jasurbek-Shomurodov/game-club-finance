import { describe, expect, it } from 'vitest';
import { wholePercents } from './wholePercents';

describe('wholePercents', () => {
  it('adds up to exactly 100, the largest remainders rounded up', () => {
    // Square, 26 December 2026: 67.29, 4.37 and 28.35.
    expect(wholePercents([1_848_000, 120_000, 778_500])).toEqual([67, 5, 28]);
    expect(wholePercents([950_000, 450_000, 100_000])).toEqual([63, 30, 7]);
  });

  it('gives a tie to the earlier value', () => {
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([5, 5, 5, 5, 5, 5])).toEqual([17, 17, 17, 17, 16, 16]);
  });

  it('gives nothing to a value that brought nothing in, and is all 0 without any', () => {
    expect(wholePercents([0, 500, -20])).toEqual([0, 100, 0]);
    expect(wholePercents([0, 0])).toEqual([0, 0]);
    expect(wholePercents([])).toEqual([]);
  });
});
