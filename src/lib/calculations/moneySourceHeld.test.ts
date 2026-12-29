import { describe, expect, it } from 'vitest';
import type { ExpensePaymentMethod } from '@/types';
import { parseCollectionBalances } from './collectedMoney';
import type { ExpenseMoneySource } from './expenseMoneySource';
import {
  autoMoneySourceMove,
  moneySourceHeld,
  moneySourceHoldingsOf,
  NO_MONEY_SOURCE_HOLDINGS,
  suggestedMoneySource,
  wholeSums,
  type MoneySourceHoldings,
} from './moneySourceHeld';

const holdings: MoneySourceHoldings = {
  date: '2026-12-14',
  methodLeft: { cash: 1_000_000, terminal: 300_000, card: 0, playstation: 80_000, usd: 250.5 },
  collected: parseCollectionBalances({
    cash: { till: 400_000, collected: 600_000 },
    terminal: { till: 900_000, collected: 120_000 },
    card: { till: 0, collected: 0 },
    playstation: { till: 50_000, collected: 0 },
    // Bar money reads the till as shown (225); collected bar money what it can still pay (255).
    bar: { till: 95_500.6, shown_till: 75_500.6, collected: 60_000, collected_spendable: 40_000.9, month_sales: 900_000 },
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

  it('reads Bar money as the whole bar till whatever the method: it is one pot (255)', () => {
    expect(moneySourceHeld('bar', 'cash', holdings)).toBe(75_500);
    expect(moneySourceHeld('bar', 'terminal', holdings)).toBe(75_500);
    expect(moneySourceHeld('bar', 'usd', holdings)).toBeNull();
    expect(moneySourceHeld('bar', 'cash', NO_MONEY_SOURCE_HOLDINGS)).toBeNull();
  });

  it('leaves Bar money unlimited on a day the bar till does not count (230), as the database does, with no collected bar money to pay it', () => {
    // What the balances read answers for a day before 1 December 2026: the bar holds nothing.
    const november = { ...holdings, date: '2026-11-30', collected: parseCollectionBalances({ cash: { till: 400_000, collected: 0 }, bar: { till: 0, shown_till: 0, collected: 0, collected_spendable: 0 } }) };
    expect(moneySourceHeld('bar', 'cash', november)).toBeNull();
    expect(moneySourceHeld('bar', 'terminal', november)).toBeNull();
    expect(moneySourceHeld('collected_bar', 'cash', november)).toBe(0);
    expect(moneySourceHeld('game_club', 'cash', november)).toBe(400_000);
    expect(moneySourceHeld('bar', 'cash', { ...november, date: '2026-12-01' })).toBe(0);
  });
});

describe('moneySourceHoldingsOf', () => {
  it('takes the month balances, collected money and the reserve\'s sums from the three reads', () => {
    expect(moneySourceHoldingsOf('2026-12-14', { methodBalances: { balances: holdings.methodLeft! }, collected: holdings.collected, reserve: { sums: 2_500_000.7 } })).toEqual(holdings);
    expect(moneySourceHoldingsOf('2026-12-14', { methodBalances: null, collected: null, reserve: null })).toEqual({ ...NO_MONEY_SOURCE_HOLDINGS, date: '2026-12-14' });
  });
});

describe('suggestedMoneySource (SAL-R79, REP-R91)', () => {
  // A closed day: closing it collected every method, so the till holds nothing and collected money holds it all.
  const closedDay: MoneySourceHoldings = {
    date: '2026-12-14',
    methodLeft: { cash: 4_538_000, terminal: 14_514_000, card: 0, playstation: 1_755_000, usd: 0 },
    collected: parseCollectionBalances({
      cash: { till: 0, collected: 4_538_000 },
      terminal: { till: 0, collected: 14_514_000 },
      card: { till: 0, collected: 0 },
      playstation: { till: 0, collected: 1_755_000 },
      bar: { till: 0, collected: 300_000.5 },
    }),
    reserveSums: 9_000_000,
  };
  const ALL: ExpenseMoneySource[] = ['game_club', 'collected', 'bar', 'collected_bar', 'reserve'];
  const methods = (source: ExpenseMoneySource): ExpensePaymentMethod[] => (
    source === 'reserve' ? [] : source === 'collected_bar' ? ['cash'] : ['cash', 'terminal', 'card']
  );
  const suggest = (current: { source: ExpenseMoneySource; method: ExpensePaymentMethod }, of: MoneySourceHoldings = closedDay, offered = ALL) => suggestedMoneySource({
    offered, current, methodsOf: methods, heldOf: (source, method) => moneySourceHeld(source, method, of),
  });

  it('moves an empty till to its collected money in the same method', () => {
    expect(suggest({ source: 'game_club', method: 'terminal' })).toEqual({ source: 'collected', method: 'terminal', held: 14_514_000, offered: true });
    expect(suggest({ source: 'game_club', method: 'cash' })).toEqual({ source: 'collected', method: 'cash', held: 4_538_000, offered: true });
  });

  it('switches the method when the chosen one holds nothing anywhere but another does', () => {
    // Card is empty in the till and in collected money; the till's other methods are empty too: collected cash.
    expect(suggest({ source: 'game_club', method: 'card' })).toEqual({ source: 'collected', method: 'cash', held: 4_538_000, offered: true });
    // Collected card is empty: another method of collected money.
    expect(suggest({ source: 'collected', method: 'card' })).toEqual({ source: 'collected', method: 'cash', held: 4_538_000, offered: true });
  });

  it('prefers another method of the chosen till over collected money in a method it does not hold', () => {
    const partly = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 0, collected: 0 }, terminal: { till: 500_000, collected: 900_000 }, bar: { till: 0, collected: 0 } }) };
    expect(suggest({ source: 'game_club', method: 'cash' }, partly)).toEqual({ source: 'game_club', method: 'terminal', held: 500_000, offered: true });
  });

  it('moves empty bar money to collected bar money, in whole sums', () => {
    expect(suggest({ source: 'bar', method: 'cash' })).toEqual({ source: 'collected_bar', method: 'cash', held: 300_000, offered: true });
    // From another bar method too: the empty till is the same till.
    expect(suggest({ source: 'bar', method: 'terminal' })).toEqual({ source: 'collected_bar', method: 'cash', held: 300_000, offered: true });
  });

  it('keeps the choice while it holds something, while nothing is known, and when nothing holds anything', () => {
    expect(suggest({ source: 'game_club', method: 'cash' }, holdings)).toBeNull();
    expect(suggest({ source: 'game_club', method: 'cash' }, NO_MONEY_SOURCE_HOLDINGS)).toBeNull();
    const empty = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 0, collected: 0 }, terminal: { till: 0, collected: 0 }, bar: { till: 0, collected: 0 } }) };
    expect(suggest({ source: 'game_club', method: 'cash' }, empty)).toBeNull();
  });

  it('never suggests the reserve or the other side\'s till, and never moves off the reserve', () => {
    const tillAndCollectedEmpty = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 0, collected: 0 }, terminal: { till: 0, collected: 0 }, bar: { till: 800_000, collected: 0 } }) };
    expect(suggest({ source: 'game_club', method: 'cash' }, tillAndCollectedEmpty)).toBeNull();
    expect(suggest({ source: 'reserve', method: 'cash' }, { ...closedDay, reserveSums: 0 })).toBeNull();
  });

  it('marks collected money the member may not pay from, and prefers anything they may', () => {
    const noCollection: ExpenseMoneySource[] = ['game_club', 'bar'];
    expect(suggest({ source: 'game_club', method: 'terminal' }, closedDay, noCollection)).toEqual({ source: 'collected', method: 'terminal', held: 14_514_000, offered: false });
    const partly = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 0, collected: 700_000 }, terminal: { till: 500_000, collected: 0 }, bar: { till: 0, collected: 0 } }) };
    expect(suggest({ source: 'game_club', method: 'cash' }, partly, noCollection)).toEqual({ source: 'game_club', method: 'terminal', held: 500_000, offered: true });
  });
});

describe('autoMoneySourceMove (SAL-R79, REP-R91)', () => {
  const toCollected = { source: 'collected' as const, method: 'terminal' as const, held: 14_514_000, offered: true };
  const free = { touched: false, busy: false, requestSent: false };

  it('moves to an offered suggestion while the user has not chosen and nothing is under way', () => {
    expect(autoMoneySourceMove(toCollected, free)).toEqual({ source: 'collected', method: 'terminal' });
  });

  it('never moves a form whose request id was already sent: a retry after a lost or refused save stays the same request', () => {
    expect(autoMoneySourceMove(toCollected, { ...free, requestSent: true })).toBeNull();
  });

  it('never moves while a save or its re-read of the balances is under way', () => {
    expect(autoMoneySourceMove(toCollected, { ...free, busy: true })).toBeNull();
  });

  it('never overrides the user\'s own choice, and never moves to money the member may not pay from', () => {
    expect(autoMoneySourceMove(toCollected, { ...free, touched: true })).toBeNull();
    expect(autoMoneySourceMove({ ...toCollected, offered: false }, free)).toBeNull();
    expect(autoMoneySourceMove(null, free)).toBeNull();
  });
});
