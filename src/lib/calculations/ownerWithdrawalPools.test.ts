import { describe, expect, it } from 'vitest';
import {
  collectedHeldBySide,
  collectedWithdrawalDate,
  collectedWithdrawalLimit,
  collectedWithdrawalLines,
  collectedWithdrawnForMonth,
  reserveWithdrawalLimit,
  withdrawalPool,
} from './ownerWithdrawalPools';
import type { CollectionBalances } from './collectedMoney';

const balances = (collected: Partial<Record<'cash' | 'terminal' | 'card' | 'playstation' | 'bar', number>>): CollectionBalances => ({
  cash: { till: 0, collected: collected.cash ?? 0 },
  terminal: { till: 0, collected: collected.terminal ?? 0 },
  card: { till: 0, collected: collected.card ?? 0 },
  playstation: { till: 0, collected: collected.playstation ?? 0 },
  bar: { till: 0, collected: collected.bar ?? 0, monthSales: 0 },
});
const monthLeft = { methods: { cash: 800_000, terminal: 50_000.6, card: 0, playstation: 0 }, bar: 120_000 };

describe('withdrawalPool', () => {
  it('names where a recorded withdrawal came from', () => {
    expect(withdrawalPool({ source: 'game_club', paid_from_collected: false })).toBe('profit');
    expect(withdrawalPool({ source: 'bar' })).toBe('profit');
    expect(withdrawalPool({ source: 'game_club', paid_from_collected: true })).toBe('collected');
    expect(withdrawalPool({ source: 'reserve', paid_from_collected: false })).toBe('reserve');
  });
});

describe('collectedWithdrawalDate', () => {
  it('is today in the running month, a past month\'s last day, and nothing for a later month', () => {
    expect(collectedWithdrawalDate('2026-12', '2026-12-12')).toBe('2026-12-12');
    expect(collectedWithdrawalDate('2026-11', '2026-12-12')).toBe('2026-11-30');
    expect(collectedWithdrawalDate('2024-02', '2026-12-12')).toBe('2024-02-29');
    expect(collectedWithdrawalDate('2027-01', '2026-12-12')).toBeNull();
  });
});

describe('collectedWithdrawalLines', () => {
  it('offers the bar only from the day its collected money starts', () => {
    expect(collectedWithdrawalLines(['cash', 'card'], '2026-12-12')).toEqual(['cash', 'card', 'bar']);
    expect(collectedWithdrawalLines(['cash'], '2026-06-30')).toEqual(['cash']);
    expect(collectedWithdrawalLines(['cash'], null)).toEqual(['cash']);
  });
});

describe('collectedWithdrawalLimit', () => {
  it('is the smaller of what collected money holds and what the month still lets the owner take, in whole sums', () => {
    const held = balances({ cash: 1_000_000, terminal: 900_000, bar: 70_000 });
    expect(collectedWithdrawalLimit('cash', held, monthLeft)).toBe(800_000);
    expect(collectedWithdrawalLimit('terminal', held, monthLeft)).toBe(50_000);
    expect(collectedWithdrawalLimit('bar', held, monthLeft)).toBe(70_000);
    expect(collectedWithdrawalLimit('card', held, monthLeft)).toBe(0);
  });

  it('gives nothing without a line, without balances, or for a month already overdrawn', () => {
    expect(collectedWithdrawalLimit('', balances({ cash: 5 }), monthLeft)).toBe(0);
    expect(collectedWithdrawalLimit('cash', null, monthLeft)).toBe(0);
    expect(collectedWithdrawalLimit('cash', balances({ cash: 5 }), { ...monthLeft, methods: { ...monthLeft.methods, cash: -10 } })).toBe(0);
  });
});

describe('reserveWithdrawalLimit', () => {
  it('is the reserve\'s whole sums, never below zero', () => {
    expect(reserveWithdrawalLimit(1_500_000.9)).toBe(1_500_000);
    expect(reserveWithdrawalLimit(-20)).toBe(0);
  });
});

describe('collectedHeldBySide', () => {
  it('adds the Game Club methods and keeps the bar apart', () => {
    expect(collectedHeldBySide(balances({ cash: 400_000, terminal: 150_000, playstation: 50_000, bar: 90_000 })))
      .toEqual({ game_club: 600_000, bar: 90_000 });
  });

  it('is unknown, never zero, without balances', () => {
    expect(collectedHeldBySide(null)).toBeNull();
  });
});

describe('collectedWithdrawnForMonth', () => {
  const row = (source: string, amount: number, month: string, fromCollected: boolean | undefined) => ({
    source, amount, period_month: `${month}-01`, paid_from_collected: fromCollected,
  });

  it('counts only the month\'s withdrawals from collected money, per side', () => {
    const rows = [
      row('game_club', 400_000, '2026-12', true),
      row('game_club', 100_000, '2026-12', true),
      row('bar', 30_000, '2026-12', true),
      // Month profit, another month, the reserve and a pre-218 row are not collected withdrawals of December.
      row('game_club', 900_000, '2026-12', false),
      row('bar', 70_000, '2026-11', true),
      row('reserve', 200_000, '2026-12', false),
      row('game_club', 50_000, '2026-12', undefined),
    ];
    expect(collectedWithdrawnForMonth(rows, '2026-12')).toEqual({ game_club: 500_000, bar: 30_000 });
    expect(collectedWithdrawnForMonth(rows, '2026-11')).toEqual({ game_club: 0, bar: 70_000 });
    expect(collectedWithdrawnForMonth([], '2026-12')).toEqual({ game_club: 0, bar: 0 });
  });
});
