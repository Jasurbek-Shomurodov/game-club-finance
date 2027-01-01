import { describe, expect, it } from 'vitest';
import {
  barCollectedShareForMonth,
  barShareReadDates,
  collectedBreakdown,
  collectedHeldForMonth,
  gameClubCollectedPart,
  monthHoldsCollected,
  visibleCollected,
  collectedPartShown,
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
  bar: { till: 0, shownTill: 0, collected: collected.bar ?? 0, collectedSpendable: collected.bar ?? 0, monthSales: 0 },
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
    // 1 December 2026 (230): a month before it takes the bar's money from month profit only.
    expect(collectedWithdrawalLines(['cash'], '2026-12-01')).toEqual(['cash', 'bar']);
    expect(collectedWithdrawalLines(['cash'], '2026-11-30')).toEqual(['cash']);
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

  it('leaves in collected bar money what the bar till is short by (255)', () => {
    const held = balances({ bar: 70_000 });
    expect(collectedWithdrawalLimit('bar', { ...held, bar: { ...held.bar, collectedSpendable: 30_000 } }, monthLeft)).toBe(30_000);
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

  it('takes the collected part off the side\'s own left, so Month profit and Collected money add up to it', () => {
    // Methods hold 2 650 000 but the side has 2 000 000 left (an unassigned withdrawal); 850 000 of it is collected.
    const outside = monthProfitOutsideCollected({ ...base, gameClub: 2_000_000, held: { ...NOTHING_COLLECTED, terminal: 850_000 } });
    expect(outside?.gameClub).toBe(1_150_000);
    // No method offers more than the side has left outside collected money.
    expect(outside?.methods.cash).toBe(1_150_000);
    expect(outside?.methods.terminal).toBe(0);
    expect(outside?.inCollected.methods.terminal).toBe(850_000);
    const tight = monthProfitOutsideCollected({ ...base, gameClub: 1_000_000, held: { ...NOTHING_COLLECTED, terminal: 850_000 } });
    expect(tight?.gameClub).toBe(150_000);
    expect(tight?.inCollected.game_club).toBe(850_000);
  });

  it('keeps the Game Club side limited by what its reduced methods can give (dollars stay out)', () => {
    // 3 000 000 left, but only 2 000 000 in methods (the rest went into dollars); 1 000 000 of cash collected.
    const outside = monthProfitOutsideCollected({ gameClub: 3_000_000, bar: 0, methods: { cash: 2_000_000, terminal: 0, card: 0, playstation: 0 }, held: { ...NOTHING_COLLECTED, cash: 1_000_000 } });
    expect(outside?.gameClub).toBe(1_000_000);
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
  const left = { '2026-12': 5_000_000, '2027-01': 3_000_000, '2027-02': 2_000_000 };
  const share = (month: string, heldToday: number, takeableByMonth: Record<string, number>, barLeftByMonth: Record<string, number> = left) => (
    barCollectedShareForMonth({ barLeftByMonth, takeableByMonth, heldToday, month })
  );

  it('counts the running collected bar money once, oldest month first', () => {
    // 5 000 000 collected in December and still held: December holds it all; January and February keep their bar profit.
    const takeable = { '2026-12': 5_000_000, '2027-01': 5_000_000, '2027-02': 5_000_000 };
    expect(share('2026-12', 5_000_000, takeable)).toBe(5_000_000);
    expect(share('2027-01', 5_000_000, takeable)).toBe(0);
    expect(share('2027-02', 5_000_000, takeable)).toBe(0);
  });

  it('spills what an older month cannot hold into the next, never past what is left', () => {
    const takeable = { '2026-12': 6_500_000, '2027-01': 6_500_000, '2027-02': 20_000_000 };
    expect(share('2027-01', 6_500_000, takeable)).toBe(1_500_000);
    expect(share('2027-02', 20_000_000, takeable)).toBe(2_000_000);
  });

  it('never gives a month more than it could take from Collected (held from its own day on)', () => {
    // [qa 2026-12-12] December 2 000 000, January 1 000 000, February 3 000 000 left; 3 000 000 collected on 10 February.
    const qaLeft = { '2026-12': 2_000_000, '2027-01': 1_000_000, '2027-02': 3_000_000 };
    const takeable = { '2026-12': 0, '2027-01': 0, '2027-02': 3_000_000 };
    expect(share('2026-12', 3_000_000, takeable, qaLeft)).toBe(0);
    expect(share('2027-01', 3_000_000, takeable, qaLeft)).toBe(0);
    expect(share('2027-02', 3_000_000, takeable, qaLeft)).toBe(3_000_000);
    // A month missing from the takeable reads takes nothing.
    expect(share('2026-12', 3_000_000, {}, qaLeft)).toBe(0);
  });

  it('skips negative months and months before bar money can be collected', () => {
    const takeable = { '2026-11': 9_000_000, '2026-12': 1_000_000, '2027-01': 1_000_000 };
    expect(share('2027-01', 1_000_000, takeable, { '2026-11': 9_000_000, '2026-12': -400_000, '2027-01': 3_000_000 })).toBe(1_000_000);
    expect(share('2026-11', 9_000_000, takeable, { '2026-11': 9_000_000 })).toBe(0);
    expect(share('2027-02', 1_000_000, {}, {})).toBe(0);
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

// [qa 2026-12-12] The Game Club's collected part is counted once for every figure.
describe('gameClubCollectedPart', () => {
  it('is what collected money holds of the methods that still have money, never more than the side has left', () => {
    // Cash 3 000 000, terminal 2 000 000, card −2 000 000 (left 3 000 000), 1 000 000 of cash collected.
    expect(gameClubCollectedPart({ gameClub: 3_000_000, methods: { cash: 3_000_000, terminal: 2_000_000, card: -2_000_000, playstation: 0 }, held: { ...NOTHING_COLLECTED, cash: 1_000_000 } })).toBe(1_000_000);
    // Cash 3 000 000, card −2 000 000 (left 1 000 000), 2 000 000 of cash collected: only 1 000 000 is left at all.
    expect(gameClubCollectedPart({ gameClub: 1_000_000, methods: { cash: 3_000_000, terminal: 0, card: -2_000_000, playstation: 0 }, held: { ...NOTHING_COLLECTED, cash: 2_000_000 } })).toBe(1_000_000);
  });

  it('is nothing for an overdrawn side, and without methods all of its collected money up to its left', () => {
    expect(gameClubCollectedPart({ gameClub: -500_000, methods: { cash: 1_000_000, terminal: 0, card: 0, playstation: 0 }, held: { ...NOTHING_COLLECTED, cash: 400_000 } })).toBe(0);
    expect(gameClubCollectedPart({ gameClub: 500_000, methods: null, held: { ...NOTHING_COLLECTED, cash: 400_000, terminal: 300_000 } })).toBe(500_000);
  });
});

describe('[qa 2026-12-12] Month profit, the Game Club card and the breakdown say the same with an overdrawn method', () => {
  const scenario = (methods: Record<'cash' | 'terminal' | 'card' | 'playstation', number>, gameClub: number, heldCash: number) => {
    const held = { ...NOTHING_COLLECTED, cash: heldCash };
    // The page feeds Month profit each method capped by the side (`availableForPaymentMethod`) and the breakdown the raw rows.
    const capped = Object.fromEntries(Object.entries(methods).map(([method, left]) => [method, Math.max(0, Math.min(left, Math.max(0, gameClub)))])) as typeof methods;
    const outside = monthProfitOutsideCollected({ gameClub, bar: 0, methods: capped, held });
    const split = collectedBreakdown({ methods: Object.entries(methods).map(([method, available]) => ({ method: method as keyof typeof methods, available })), gameClub, bar: 0, held });
    return { outside, split };
  };

  it('cash 3 000 000, terminal 2 000 000, card −2 000 000, 1 000 000 collected: 2 000 000 left everywhere', () => {
    const { outside, split } = scenario({ cash: 3_000_000, terminal: 2_000_000, card: -2_000_000, playstation: 0 }, 3_000_000, 1_000_000);
    expect(split.game_club).toEqual({ collected: 1_000_000, left: 2_000_000 });
    expect(outside?.gameClub).toBe(2_000_000);
    expect(outside?.total).toBe(2_000_000);
    // No method offers more than the side has left outside collected money.
    expect(Math.max(...Object.values(outside?.methods ?? {}))).toBeLessThanOrEqual(2_000_000);
  });

  it('cash 3 000 000, card −2 000 000, 2 000 000 collected: nothing left, never a negative', () => {
    const { outside, split } = scenario({ cash: 3_000_000, terminal: 0, card: -2_000_000, playstation: 0 }, 1_000_000, 2_000_000);
    expect(split.game_club).toEqual({ collected: 1_000_000, left: 0 });
    expect(outside?.gameClub).toBe(0);
    expect(outside?.methods.cash).toBe(0);
  });
});

// [qa 2026-12-12] The bar's running collected balance is shared oldest month first, each month
// never counting more than it could take from Collected.
describe('barShareReadDates', () => {
  it('reads every earlier month\'s withdrawal day from December 2026, and today for a past month', () => {
    expect(barShareReadDates('2027-03', '2027-05-13')).toEqual({
      months: [{ month: '2026-12', date: '2026-12-31' }, { month: '2027-01', date: '2027-01-31' }, { month: '2027-02', date: '2027-02-28' }],
      today: '2027-05-13',
    });
    expect(barShareReadDates('2027-05', '2027-05-13').months.map(({ month }) => month)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04']);
    expect(barShareReadDates('2027-05', '2027-05-13').today).toBeNull();
    expect(barShareReadDates('2028-02', '2028-02-01').months.slice(-2)).toEqual([{ month: '2027-12', date: '2027-12-31' }, { month: '2028-01', date: '2028-01-31' }]);
  });

  it('asks nothing for the months before December 2026, which could never hold collected bar money (230)', () => {
    for (const month of ['2026-07', '2026-10', '2026-11']) expect(barShareReadDates(month, '2026-12-23')).toEqual({ months: [], today: null });
  });

  it('reads nothing for the first month on its own day, a month before bar money can be collected, or a later month', () => {
    expect(barShareReadDates('2026-12', '2026-12-20')).toEqual({ months: [], today: null });
    expect(barShareReadDates('2026-11', '2027-02-13')).toEqual({ months: [], today: null });
    expect(barShareReadDates('2027-03', '2027-02-13')).toEqual({ months: [], today: null });
  });
});

describe('collectedHeldForMonth', () => {
  type Month = '2026-12' | '2027-01' | '2027-02';
  const MONTHS: readonly Month[] = ['2026-12', '2027-01', '2027-02'];
  /**
   * The page's figures for one month: `held[M]` is the collected bar money held from M's own
   * withdrawal day on (its own read; today's for February), `heldToday` today's balance.
   */
  const pageFor = (state: { barLeft: Record<Month, number>; held: Record<Month, number>; heldToday: number }, month: Month) => {
    const earlier = MONTHS.filter((key) => key < month);
    const barReads = {
      takeableByMonth: Object.fromEntries(earlier.map((key) => [key, state.held[key]])),
      heldToday: month === '2027-02' ? null : state.heldToday,
    };
    const held = collectedHeldForMonth({ onDay: { ...NOTHING_COLLECTED, bar: state.held[month] }, barReads, barLeftByMonth: state.barLeft, month });
    const outside = monthProfitOutsideCollected({ gameClub: 0, bar: state.barLeft[month], methods: null, held });
    const fromCollected = collectedWithdrawalLimit('bar', balances({ bar: state.held[month] }), { methods: monthLeft.methods, bar: state.barLeft[month] });
    return { share: held?.bar ?? NaN, fromProfit: outside?.bar ?? NaN, fromCollected };
  };
  /** Nothing shown twice, nothing hidden: Month profit across the months plus what is collected is what is left. */
  const expectConserved = (state: { barLeft: Record<Month, number>; held: Record<Month, number>; heldToday: number }) => {
    const leftTotal = MONTHS.reduce((sum, month) => sum + Math.max(0, state.barLeft[month]), 0);
    const outsideTotal = MONTHS.reduce((sum, month) => sum + pageFor(state, month).fromProfit, 0);
    const sharesTotal = MONTHS.reduce((sum, month) => sum + pageFor(state, month).share, 0);
    expect(sharesTotal).toBeLessThanOrEqual(state.heldToday);
    expect(outsideTotal + sharesTotal).toBe(leftTotal);
  };

  // December 2 000 000, January 1 000 000 and February 3 000 000 of bar profit left; 3 000 000 collected on 10 February.
  const qa = { barLeft: { '2026-12': 2_000_000, '2027-01': 1_000_000, '2027-02': 3_000_000 }, held: { '2026-12': 0, '2027-01': 0, '2027-02': 3_000_000 }, heldToday: 3_000_000 };

  it('[qa 2026-12-12] money collected in February belongs to February: December and January keep their month profit', () => {
    expect(pageFor(qa, '2026-12')).toEqual({ share: 0, fromProfit: 2_000_000, fromCollected: 0 });
    expect(pageFor(qa, '2027-01')).toEqual({ share: 0, fromProfit: 1_000_000, fromCollected: 0 });
    // February: 0 from month profit, the 3 000 000 in Collected (the database's own limit).
    expect(pageFor(qa, '2027-02')).toEqual({ share: 3_000_000, fromProfit: 0, fromCollected: 3_000_000 });
    expectConserved(qa);
  });

  it('[qa 2026-12-12] after February takes the 3 000 000 from Collected every month shows what is left', () => {
    const after = { barLeft: { ...qa.barLeft, '2027-02': 0 }, held: { '2026-12': 0, '2027-01': 0, '2027-02': 0 }, heldToday: 0 };
    expect(pageFor(after, '2026-12')).toEqual({ share: 0, fromProfit: 2_000_000, fromCollected: 0 });
    expect(pageFor(after, '2027-01')).toEqual({ share: 0, fromProfit: 1_000_000, fromCollected: 0 });
    expect(pageFor(after, '2027-02')).toEqual({ share: 0, fromProfit: 0, fromCollected: 0 });
    expectConserved(after);
  });

  it('money collected in December and still held is December\'s; later months do not count it again', () => {
    const state = { barLeft: qa.barLeft, held: { '2026-12': 2_000_000, '2027-01': 2_000_000, '2027-02': 2_000_000 }, heldToday: 2_000_000 };
    expect(pageFor(state, '2026-12')).toMatchObject({ share: 2_000_000, fromProfit: 0, fromCollected: 2_000_000 });
    expect(pageFor(state, '2027-01')).toMatchObject({ share: 0, fromProfit: 1_000_000 });
    expect(pageFor(state, '2027-02')).toMatchObject({ share: 0, fromProfit: 3_000_000 });
    expectConserved(state);
  });

  it('money collected in December and more in February: each month counts its own', () => {
    // 2 000 000 collected in December, 1 500 000 more on 10 February.
    const state = { barLeft: qa.barLeft, held: { '2026-12': 2_000_000, '2027-01': 2_000_000, '2027-02': 3_500_000 }, heldToday: 3_500_000 };
    expect(pageFor(state, '2026-12').share).toBe(2_000_000);
    expect(pageFor(state, '2027-01').share).toBe(0);
    expect(pageFor(state, '2027-02').share).toBe(1_500_000);
    expectConserved(state);
  });

  it('part of it taken: February took 1 000 000 of December\'s collected money from Collected', () => {
    // Held from every day on is now 1 000 000; February has 2 000 000 left.
    const state = { barLeft: { ...qa.barLeft, '2027-02': 2_000_000 }, held: { '2026-12': 1_000_000, '2027-01': 1_000_000, '2027-02': 1_000_000 }, heldToday: 1_000_000 };
    expect(pageFor(state, '2026-12')).toMatchObject({ share: 1_000_000, fromProfit: 1_000_000 });
    expect(pageFor(state, '2027-01')).toMatchObject({ share: 0, fromProfit: 1_000_000 });
    expect(pageFor(state, '2027-02')).toMatchObject({ share: 0, fromProfit: 2_000_000 });
    expectConserved(state);
  });

  it('a month whose bar left is smaller than its takeable passes the rest to the next month', () => {
    const state = { barLeft: { '2026-12': 500_000, '2027-01': 1_000_000, '2027-02': 3_000_000 }, held: { '2026-12': 2_000_000, '2027-01': 2_000_000, '2027-02': 2_000_000 }, heldToday: 2_000_000 };
    expect(pageFor(state, '2026-12').share).toBe(500_000);
    expect(pageFor(state, '2027-01').share).toBe(1_000_000);
    expect(pageFor(state, '2027-02').share).toBe(500_000);
    expectConserved(state);
  });

  it('a month with a negative bar left takes nothing and passes it all on', () => {
    const state = { barLeft: { '2026-12': -400_000, '2027-01': 3_000_000, '2027-02': 0 }, held: { '2026-12': 1_000_000, '2027-01': 1_000_000, '2027-02': 1_000_000 }, heldToday: 1_000_000 };
    expect(pageFor(state, '2026-12')).toMatchObject({ share: 0, fromProfit: 0 });
    expect(pageFor(state, '2027-01')).toMatchObject({ share: 1_000_000, fromProfit: 2_000_000 });
    expect(pageFor(state, '2027-02').share).toBe(0);
    expectConserved(state);
  });

  it('a month before bar money can be collected has no share', () => {
    expect(collectedHeldForMonth({ onDay: { ...NOTHING_COLLECTED, bar: 0 }, barReads: { takeableByMonth: {}, heldToday: 4_000_000 }, barLeftByMonth: { '2026-11': 9_000_000 }, month: '2026-11' })?.bar).toBe(0);
  });

  it('offers a month before December 2026 its whole bar left from month profit and nothing from collected (230)', () => {
    const held = collectedHeldForMonth({ onDay: NOTHING_COLLECTED, barReads: { takeableByMonth: {}, heldToday: 3_117_348 }, barLeftByMonth: { '2026-11': 9_000_000 }, month: '2026-11' });
    expect(monthProfitOutsideCollected({ gameClub: 0, bar: 9_000_000, methods: null, held })?.bar).toBe(9_000_000);
    expect(collectedWithdrawalLines(['cash'], collectedWithdrawalDate('2026-11', '2026-12-23'))).toEqual(['cash']);
  });

  it('keeps each Game Club method as read on the month\'s own day', () => {
    expect(collectedHeldForMonth({ onDay: { ...NOTHING_COLLECTED, cash: 50_000 }, barReads: { takeableByMonth: {}, heldToday: 3_000_000 }, barLeftByMonth: qa.barLeft, month: '2026-12' }))
      .toEqual({ ...NOTHING_COLLECTED, cash: 50_000, bar: 0 });
  });

  it('is unknown while the month\'s own read or the bar share\'s reads are unknown', () => {
    expect(collectedHeldForMonth({ onDay: null, barReads: { takeableByMonth: {}, heldToday: null }, barLeftByMonth: qa.barLeft, month: '2026-12' })).toBeNull();
    expect(collectedHeldForMonth({ onDay: NOTHING_COLLECTED, barReads: null, barLeftByMonth: qa.barLeft, month: '2026-12' })).toBeNull();
  });
});

describe('visibleCollected', () => {
  it('hides collected amounts from whoever cannot open /collected', () => {
    expect(visibleCollected(1_000_000, true)).toBe(1_000_000);
    expect(visibleCollected(1_000_000, false)).toBeNull();
  });
});

describe('collectedPartShown', () => {
  it('is the known amount, zero included', () => {
    expect(collectedPartShown({ left: 500, collected: 300, unknown: 'error' })).toBe(300);
    expect(collectedPartShown({ left: 500, collected: 0, unknown: 'error' })).toBe(0);
  });

  it('is unknown only for a line that can hold collected money: something left, on a day it can be collected', () => {
    expect(collectedPartShown({ left: 500, collected: null, unknown: 'loading' })).toBe('loading');
    expect(collectedPartShown({ left: 500, collected: null, unknown: 'error' })).toBe('error');
    for (const left of [0, -500]) expect(collectedPartShown({ left, collected: null, unknown: 'loading' })).toBe(0);
    expect(collectedPartShown({ left: 500, collected: null, unknown: 'loading', canHold: false })).toBe(0);
  });
});
