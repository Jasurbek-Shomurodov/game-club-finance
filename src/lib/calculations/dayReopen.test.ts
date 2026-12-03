import { describe, expect, it } from 'vitest';
import { addMethodSums, dayCloseCollectAmounts, groupCollectionsByRequest, hasMethodSums, parseMethodSums } from './dayReopen';

describe('groupCollectionsByRequest', () => {
  it('groups a day\'s rows by request id with whole sums by method', () => {
    expect(groupCollectionsByRequest([
      { request_id: 'a', payment_method: 'cash', amount: '1128000' },
      { request_id: 'b', payment_method: 'terminal', amount: 180_000 },
      { request_id: 'a', payment_method: 'playstation', amount: 45_000 },
    ])).toEqual([
      { requestId: 'a', amounts: { cash: 1_128_000, playstation: 45_000 }, withOther: false },
      { requestId: 'b', amounts: { terminal: 180_000 }, withOther: false },
    ]);
  });

  it('leaves the bar\'s cash out and marks a request that also holds it', () => {
    expect(groupCollectionsByRequest([
      { request_id: 'bar-only', payment_method: 'bar', amount: 300_000 },
      { request_id: 'mixed', payment_method: 'cash', amount: 100_000 },
      { request_id: 'mixed', payment_method: 'bar', amount: 50_000 },
    ])).toEqual([{ requestId: 'mixed', amounts: { cash: 100_000 }, withOther: true }]);
  });

  it('skips malformed rows and requests with no money', () => {
    expect(groupCollectionsByRequest([
      { request_id: '', payment_method: 'cash', amount: 5 },
      { request_id: 'a', payment_method: 'cash', amount: 'x' },
      { request_id: 'a', payment_method: 'card', amount: 0 },
      { request_id: 'b', payment_method: 'card', amount: 7 },
    ])).toEqual([{ requestId: 'b', amounts: { card: 7 }, withOther: false }]);
  });
});

describe('addMethodSums', () => {
  it('adds by method and keeps only money', () => {
    expect(addMethodSums([{ cash: 100, card: 0 }, { cash: 50, terminal: 20 }])).toEqual({ cash: 150, terminal: 20 });
    expect(addMethodSums([])).toEqual({});
    expect(Object.keys(addMethodSums([{ bar: 1, playstation: 2 }, { card: 3, cash: 4, terminal: 5 }])))
      .toEqual(['cash', 'terminal', 'card', 'playstation', 'bar']);
  });
});

describe('hasMethodSums', () => {
  it('is true only when a method holds money', () => {
    expect(hasMethodSums({ cash: 1 })).toBe(true);
    expect(hasMethodSums({})).toBe(false);
    expect(hasMethodSums(null)).toBe(false);
  });
});

describe('parseMethodSums', () => {
  it('reads whole positive sums and drops the rest', () => {
    expect(parseMethodSums({ cash: 1_128_000, card: 0, terminal: -5, bar: '7', playstation: 45_000.4 })).toEqual({
      cash: 1_128_000, playstation: 45_000,
    });
    expect(parseMethodSums(null)).toEqual({});
    expect(parseMethodSums([1])).toEqual({});
  });
});

describe('dayCloseCollectAmounts', () => {
  it('takes the floored till of the four Game Club methods, never the bar', () => {
    expect(dayCloseCollectAmounts({
      cash: { till: 1_128_000.9 },
      terminal: { till: 180_000 },
      card: { till: 0 },
      playstation: { till: 45_000.4 },
      bar: { till: 300_000 },
    })).toEqual({ cash: 1_128_000, terminal: 180_000, playstation: 45_000 });
  });

  it('collects nothing from an empty till, a fraction below one or no balances', () => {
    expect(dayCloseCollectAmounts({ cash: { till: 0.6 }, terminal: { till: -5 }, card: { till: Number.NaN } })).toEqual({});
    expect(dayCloseCollectAmounts(null)).toEqual({});
    expect(dayCloseCollectAmounts(undefined)).toEqual({});
  });
});
