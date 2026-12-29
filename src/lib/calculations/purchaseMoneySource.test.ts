import { describe, expect, it } from 'vitest';
import { parseCollectionBalances } from './collectedMoney';
import { offersCollectedBarPurchase, purchaseHeld, purchaseOverHeld, suggestedCollectedPurchase } from './purchaseMoneySource';

const DATE = '2026-12-14';
const bar = (values: { till?: number; collected?: number; collected_spendable?: number }, date = DATE) => (
  { date, balances: parseCollectionBalances({ bar: { till: 0, collected: 0, ...values } }) });
const UNKNOWN = { date: DATE, balances: null };

describe('what bar money can pay for a stock purchase (203, 255)', () => {
  it('reads the bar till and collected bar money in whole sums, less what the till is short by', () => {
    const balances = bar({ till: 60_000.7, collected: 500_000, collected_spendable: 300_000 });
    expect(purchaseHeld('till', balances)).toBe(60_000);
    expect(purchaseHeld('collected', balances)).toBe(300_000);
    expect(purchaseHeld('till', UNKNOWN)).toBeNull();
  });

  it('flags a purchase above what its source holds, never when it is unknown or costs nothing', () => {
    const balances = bar({ till: 60_000, collected: 100_000.6 });
    expect(purchaseOverHeld(60_000, 'till', balances)).toBe(false);
    expect(purchaseOverHeld(60_000.5, 'till', balances)).toBe(true);
    expect(purchaseOverHeld(100_000, 'collected', balances)).toBe(false);
    expect(purchaseOverHeld(100_000.5, 'collected', balances)).toBe(true);
    expect(purchaseOverHeld(10_000_000, 'till', UNKNOWN)).toBe(false);
    expect(purchaseOverHeld(0, 'till', bar({}))).toBe(false);
  });

  it('limits nothing from the till on a day it does not count, before 1 December 2026, and offers no collected bar money then', () => {
    const november = bar({}, '2026-11-20');
    expect(purchaseHeld('till', november)).toBeNull();
    expect(purchaseOverHeld(500_000, 'till', november)).toBe(false);
    expect(offersCollectedBarPurchase(true, november, false)).toBe(false);
    expect(purchaseOverHeld(1, 'collected', november)).toBe(true);
  });

  it('offers collected bar money to whoever may pay from it while it can pay something, or once chosen', () => {
    const holding = bar({ collected: 100_000 });
    expect(offersCollectedBarPurchase(true, holding, false)).toBe(true);
    expect(offersCollectedBarPurchase(false, holding, false)).toBe(false);
    expect(offersCollectedBarPurchase(true, bar({ till: 50_000 }), false)).toBe(false);
    expect(offersCollectedBarPurchase(true, bar({ collected: 100_000, collected_spendable: 0 }), false)).toBe(false);
    expect(offersCollectedBarPurchase(true, UNKNOWN, false)).toBe(false);
    // Once chosen it stays on screen, even on a day collected bar money holds nothing.
    expect(offersCollectedBarPurchase(true, bar({}), true)).toBe(true);
    expect(offersCollectedBarPurchase(false, bar({}), true)).toBe(false);
  });

  it('suggests collected bar money only for an empty till and a member who may pay from it', () => {
    const empty = { paidFrom: 'till', paymentMethod: 'terminal', canPayFromCollected: true, ...bar({ collected: 300_000 }) } as const;
    expect(suggestedCollectedPurchase(empty)).toBe(300_000);
    expect(suggestedCollectedPurchase({ ...empty, canPayFromCollected: false })).toBeNull();
    expect(suggestedCollectedPurchase({ ...empty, ...bar({ till: 1, collected: 300_000 }) })).toBeNull();
    expect(suggestedCollectedPurchase({ ...empty, ...bar({}) })).toBeNull();
    expect(suggestedCollectedPurchase({ ...empty, balances: null })).toBeNull();
    expect(suggestedCollectedPurchase({ ...empty, paidFrom: 'collected', ...bar({ till: 90_000 }) })).toBeNull();
  });
});
