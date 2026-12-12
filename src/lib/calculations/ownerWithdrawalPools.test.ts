import { describe, expect, it } from 'vitest';
import {
  barCollectedShareForMonth,
  collectedBreakdown,
  monthHoldsCollected,
  visibleCollected,
  collectedHeldBySide,
  collectedWithdrawalDate,
  collectedWithdrawalLimit,
  collectedWithdrawalLines,
  collectedHeldByLine,
  collectedWithdrawnForMonth,
  monthProfitOutsideCollected,
  NOTHING_COLLECTED,
  profitLeftOutsideCollected,
  reserveWithdrawalLimit,
  withdrawalPool,
} from './ownerWithdrawalPools';
import { ownerLeftToTake } from './ownerProfitSnapshot';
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

describe('collectedHeldByLine', () => {
  it('reads each Game Club method and the bar apart', () => {
    expect(collectedHeldByLine(balances({ cash: 400_000, card: 20_000, bar: 90_000 })))
      .toEqual({ cash: 400_000, terminal: 0, card: 20_000, playstation: 0, bar: 90_000 });
  });

  it('is unknown, never zero, without balances', () => {
    expect(collectedHeldByLine(null)).toBeNull();
  });
});

describe('profitLeftOutsideCollected', () => {
  it('takes what collected money holds off the line, in whole sums', () => {
    expect(profitLeftOutsideCollected(1_280_000, 1_000_000)).toBe(280_000);
    expect(profitLeftOutsideCollected(48_000.6, 10_000)).toBe(38_000);
  });

  it('gives 0 when collected money holds more than is left, never a negative', () => {
    expect(profitLeftOutsideCollected(15_663_000, 15_663_000)).toBe(0);
    expect(profitLeftOutsideCollected(500_000, 900_000)).toBe(0);
    expect(profitLeftOutsideCollected(-20_000, 5_000)).toBe(0);
  });

  it('keeps the line exactly as it was with nothing collected', () => {
    expect(profitLeftOutsideCollected(48_000.6, 0)).toBe(48_000.6);
    expect(profitLeftOutsideCollected(-20_000, 0)).toBe(0);
  });
});

describe('monthProfitOutsideCollected', () => {
  const methods = { cash: 1_280_000, terminal: 850_000, card: 270_000, playstation: 250_000 };
  const base = { gameClub: 2_650_000, bar: 48_000, methods };

  it('is unknown, never the figure with collected money in it, while collected money is unknown', () => {
    expect(monthProfitOutsideCollected({ ...base, held: null })).toBeNull();
  });

  it('with nothing collected is what the page offered before (ownerLeftToTake)', () => {
    const outside = monthProfitOutsideCollected({ ...base, held: NOTHING_COLLECTED });
    const before = ownerLeftToTake({ gameClub: base.gameClub, bar: base.bar, gameClubMethods: Object.values(methods) });
    expect(outside).toMatchObject({ methods, gameClub: 2_650_000, bar: 48_000, total: before.total, shares: before.shares });
    expect(outside?.inCollected).toEqual({ methods: { cash: 0, terminal: 0, card: 0, playstation: 0 }, game_club: 0, bar: 0 });
  });

  it('takes each method\'s and the bar\'s collected money off their own line', () => {
    const outside = monthProfitOutsideCollected({ ...base, held: { ...NOTHING_COLLECTED, cash: 1_000_000, bar: 40_000 } });
    expect(outside?.methods).toEqual({ cash: 280_000, terminal: 850_000, card: 270_000, playstation: 250_000 });
    expect(outside?.gameClub).toBe(1_650_000);
    expect(outside?.bar).toBe(8_000);
    expect(outside?.total).toBe(1_658_000);
    expect(outside?.inCollected).toEqual({ methods: { cash: 1_000_000, terminal: 0, card: 0, playstation: 0 }, game_club: 1_000_000, bar: 40_000 });
  });

  it('gives 0 for a line whose collected money is larger than what is left, and never lends another line', () => {
    // The owner's screenshot: everything left of the Game Club sits in collected money.
    const outside = monthProfitOutsideCollected({
      gameClub: 15_663_000,
      bar: 0,
      methods: { cash: 15_663_000, terminal: 0, card: 0, playstation: 0 },
      held: { ...NOTHING_COLLECTED, cash: 20_000_000, terminal: 300_000 },
    });
    expect(outside?.methods.cash).toBe(0);
    expect(outside?.methods.terminal).toBe(0);
    expect(outside?.gameClub).toBe(0);
    expect(outside?.total).toBe(0);
    expect(outside?.shares).toEqual([0, 0]);
    expect(outside?.inCollected.game_club).toBe(15_663_000);
  });

  it('keeps the Game Club side limited by its month balance, built from the reduced methods', () => {
    // Methods hold 2 650 000 but the side has 2 000 000 left (an unassigned withdrawal).
    const outside = monthProfitOutsideCollected({ ...base, gameClub: 2_000_000, held: { ...NOTHING_COLLECTED, terminal: 850_000 } });
    expect(outside?.gameClub).toBe(1_800_000);
    const tight = monthProfitOutsideCollected({ ...base, gameClub: 1_000_000, held: { ...NOTHING_COLLECTED, terminal: 850_000 } });
    expect(tight?.gameClub).toBe(1_000_000);
    expect(tight?.inCollected.game_club).toBe(0);
  });

  it('a negative side stays at zero and loses nothing to collected money', () => {
    const outside = monthProfitOutsideCollected({ ...base, bar: -30_000, held: { ...NOTHING_COLLECTED, bar: 10_000 } });
    expect(outside?.bar).toBe(0);
    expect(outside?.inCollected.bar).toBe(0);
  });

  it('without methods (before 142) takes all of the Game Club\'s collected money off the side', () => {
    const outside = monthProfitOutsideCollected({ gameClub: 2_650_000, bar: 48_000, methods: null, held: { ...NOTHING_COLLECTED, cash: 600_000, card: 50_000 } });
    expect(outside?.gameClub).toBe(2_000_000);
    expect(outside?.inCollected.game_club).toBe(650_000);
    expect(outside?.methods).toEqual({ cash: 0, terminal: 0, card: 0, playstation: 0 });
  });
});

describe('barCollectedShareForMonth', () => {
  const left = { '2026-10': 5_000_000, '2026-11': 3_000_000, '2026-12': 2_000_000 };

  it('counts the running collected bar money once, oldest month first', () => {
    // 5 000 000 collected: October holds it all; November and December keep their bar profit.
    expect(barCollectedShareForMonth(left, 5_000_000, '2026-10')).toBe(5_000_000);
    expect(barCollectedShareForMonth(left, 5_000_000, '2026-11')).toBe(0);
    expect(barCollectedShareForMonth(left, 5_000_000, '2026-12')).toBe(0);
    for (const month of ['2026-10', '2026-11', '2026-12'] as const) {
      expect(left[month] - barCollectedShareForMonth(left, 5_000_000, month)).toBe({ '2026-10': 0, '2026-11': 3_000_000, '2026-12': 2_000_000 }[month]);
    }
  });

  it('spills what an older month cannot hold into the next, never past what is left', () => {
    expect(barCollectedShareForMonth(left, 6_500_000, '2026-11')).toBe(1_500_000);
    expect(barCollectedShareForMonth(left, 20_000_000, '2026-12')).toBe(2_000_000);
  });

  it('skips negative months and months before the bar\'s collected money starts', () => {
    expect(barCollectedShareForMonth({ '2026-06': 9_000_000, '2026-10': -400_000, '2026-11': 3_000_000 }, 1_000_000, '2026-11')).toBe(1_000_000);
    expect(barCollectedShareForMonth({}, 1_000_000, '2026-12')).toBe(0);
  });
});

describe('monthHoldsCollected', () => {
  it('is true only when some line holds collected money', () => {
    expect(monthHoldsCollected(null)).toBe(false);
    expect(monthHoldsCollected(NOTHING_COLLECTED)).toBe(false);
    expect(monthHoldsCollected({ ...NOTHING_COLLECTED, bar: 5 })).toBe(true);
  });
});

describe('collectedBreakdown', () => {
  const methods = [
    { method: 'cash' as const, available: 1_280_000 },
    { method: 'terminal' as const, available: 850_000 },
    { method: 'card' as const, available: -50_000 },
    { method: 'playstation' as const, available: 250_000 },
  ];

  it('splits each method from its own left, and the Game Club row is the sum of its methods', () => {
    const split = collectedBreakdown({ methods, gameClub: 2_000_000, bar: 48_000, held: { ...NOTHING_COLLECTED, cash: 2_000_000, card: 30_000, playstation: 100_000, bar: 8_000 } });
    expect(split.methods.cash).toEqual({ collected: 1_280_000, left: 0 });
    expect(split.methods.card).toEqual({ collected: 0, left: -50_000 });
    expect(split.methods.playstation).toEqual({ collected: 100_000, left: 150_000 });
    expect(split.game_club).toEqual({ collected: 1_380_000, left: 620_000 });
    expect(split.bar).toEqual({ collected: 8_000, left: 40_000 });
  });

  it('without methods takes the Game Club\'s collected money off its own left', () => {
    const split = collectedBreakdown({ methods: null, gameClub: 500_000, bar: 0, held: { ...NOTHING_COLLECTED, cash: 400_000, terminal: 300_000 } });
    expect(split.game_club).toEqual({ collected: 500_000, left: 0 });
  });
});

describe('visibleCollected', () => {
  it('hides collected amounts from whoever cannot open /collected', () => {
    expect(visibleCollected(1_000_000, true)).toBe(1_000_000);
    expect(visibleCollected(1_000_000, false)).toBeNull();
  });
});
