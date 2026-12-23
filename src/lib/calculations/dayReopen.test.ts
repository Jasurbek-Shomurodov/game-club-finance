import { describe, expect, it } from 'vitest';
import { parseCollectionBalances } from './collectedMoney';
import {
  addMethodSums,
  dayCloseBarAmounts,
  dayCloseCollectAmounts,
  dayClosePreview,
  groupCollectionsByRequest,
  hasMethodSums,
  parseMethodSums,
} from './dayReopen';

describe('groupCollectionsByRequest', () => {
  it('groups a day\'s rows by request id with whole sums by method', () => {
    expect(groupCollectionsByRequest([
      { request_id: 'a', payment_method: 'cash', amount: '1128000' },
      { request_id: 'b', payment_method: 'terminal', amount: 180_000 },
      { request_id: 'a', payment_method: 'playstation', amount: 45_000 },
    ])).toEqual([
      { requestId: 'a', amounts: { cash: 1_128_000, playstation: 45_000 } },
      { requestId: 'b', amounts: { terminal: 180_000 } },
    ]);
  });

  it('keeps the bar\'s cash, on its own or in a request that also holds Game Club money', () => {
    expect(groupCollectionsByRequest([
      { request_id: 'bar-only', payment_method: 'bar', amount: 300_000 },
      { request_id: 'mixed', payment_method: 'cash', amount: 100_000 },
      { request_id: 'mixed', payment_method: 'bar', amount: 50_000 },
    ])).toEqual([
      { requestId: 'bar-only', amounts: { bar: 300_000 } },
      { requestId: 'mixed', amounts: { cash: 100_000, bar: 50_000 } },
    ]);
  });

  it('skips malformed rows and requests with no money', () => {
    expect(groupCollectionsByRequest([
      { request_id: '', payment_method: 'cash', amount: 5 },
      { request_id: 'a', payment_method: 'cash', amount: 'x' },
      { request_id: 'a', payment_method: 'card', amount: 0 },
      { request_id: 'b', payment_method: 'card', amount: 7 },
    ])).toEqual([{ requestId: 'b', amounts: { card: 7 } }]);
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
  it('takes the floored till of the four Game Club methods; the bar is a collection of its own', () => {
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

describe('dayCloseBarAmounts', () => {
  const DAY = '2026-12-03';

  it('takes the lower of the collect cap and the till as shown, in whole sums', () => {
    // 500 000 of stock bought after the last count: the cap adds it back, the cash has left the till.
    expect(dayCloseBarAmounts({ bar: { till: 936_501, shownTill: 436_501.7 } }, DAY)).toEqual({ bar: 436_501 });
    expect(dayCloseBarAmounts({ bar: { till: 100_000.9, shownTill: 250_000 } }, DAY)).toEqual({ bar: 100_000 });
  });

  it('takes nothing when the reply has no shown till (before 225)', () => {
    expect(dayCloseBarAmounts(parseCollectionBalances({ bar: { till: 936_501 } }), DAY)).toEqual({});
    expect(dayCloseBarAmounts(parseCollectionBalances({ bar: { till: 936_501, shown_till: null } }), DAY)).toEqual({});
    expect(dayCloseBarAmounts({ bar: { till: 936_501 } }, DAY)).toEqual({});
    expect(dayCloseBarAmounts(parseCollectionBalances({ bar: { till: 936_501, shown_till: 436_501 } }), DAY)).toEqual({ bar: 436_501 });
  });

  it('takes nothing before 1 December 2026, the first day bar money can be collected', () => {
    const balances = { bar: { till: 500_000, shownTill: 500_000 } };
    expect(dayCloseBarAmounts(balances, '2026-11-30')).toEqual({});
    expect(dayCloseBarAmounts(balances, '2026-12-01')).toEqual({ bar: 500_000 });
  });

  it('takes nothing from an empty or overdrawn till, a fraction below one or no balances', () => {
    expect(dayCloseBarAmounts({ bar: { till: 500_000, shownTill: 0 } }, DAY)).toEqual({});
    expect(dayCloseBarAmounts({ bar: { till: 500_000, shownTill: -20 } }, DAY)).toEqual({});
    expect(dayCloseBarAmounts({ bar: { till: 0.9, shownTill: 0.9 } }, DAY)).toEqual({});
    expect(dayCloseBarAmounts({ bar: { till: Number.NaN, shownTill: 5 } }, DAY)).toEqual({});
    expect(dayCloseBarAmounts({}, DAY)).toEqual({});
    expect(dayCloseBarAmounts(null, DAY)).toEqual({});
  });
});

describe('dayClosePreview', () => {
  const balances = parseCollectionBalances({
    cash: { till: 1_128_000.9 }, terminal: { till: 180_000 }, card: { till: 0 }, playstation: { till: 45_000 },
    bar: { till: 936_501, shown_till: 436_501, month_sales: 936_501 },
  });

  it('names what the close collects, the bar apart from the Game Club total', () => {
    expect(dayClosePreview(balances, '2026-12-03')).toEqual({ gameClub: 1_353_000, bar: 436_501 });
  });

  it('shows an empty bar as 0, and no bar line for a club without one, before July 2 or before 169', () => {
    expect(dayClosePreview(parseCollectionBalances({ cash: { till: 10 }, bar: { till: 0, shown_till: 0, month_sales: 5 } }), '2026-12-03')).toEqual({ gameClub: 10, bar: 0 });
    expect(dayClosePreview(parseCollectionBalances({ cash: { till: 10 }, bar: { till: 0, shown_till: 0 } }), '2026-12-03')).toEqual({ gameClub: 10, bar: null });
    expect(dayClosePreview(balances, '2026-11-30')).toEqual({ gameClub: 1_353_000, bar: null });
    expect(dayClosePreview(null, '2026-12-03')).toEqual({ gameClub: 0, bar: null });
  });
});
