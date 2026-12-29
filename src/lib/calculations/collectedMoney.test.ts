import { describe, expect, it } from 'vitest';
import {
  BAR_BALANCE_START,
  BAR_COLLECTED_START,
  adminHolds,
  barCollectable,
  barMoneyTaken,
  buildCollectedLedger,
  collectBarTill,
  COLLECTED_TAKEN_KEY,
  collectedHeldNow,
  collectedOutOfTill,
  collectedOutOfTillOn,
  collectedSpendingByCategory,
  collectedMovesFetchStart,
  gameClubCollectedMoves,
  isBarMove,
  collectedMovesHeldOn,
  collectedMovesWithin,
  periodIsTillBalance,
  tillBalanceSpan,
  whereaboutsDay,
  moneyStillHeld,
  moneyStillHeldByMethod,
  collectedMovable,
  parseCollectedMoneyMoves,
  parseCollectionBalances,
  summarizeCollectedMoney,
  summarizeCollectedMoneyThrough,
  tillSpendableAmount,
  type CollectedMoneyMove,
} from './collectedMoney';
import { buildMoneyWhereabouts } from './moneyWhereaboutsView';

/** Where the money is at the end of `day`, with the reserve: the till, collected money, the reserve and their total. */
const whereaboutsOn = (day: string, input: Omit<Parameters<typeof buildMoneyWhereabouts>[0], 'day'>) => buildMoneyWhereabouts({ day, ...input }).summary;

const move = (values: Partial<CollectedMoneyMove>): CollectedMoneyMove => ({
  kind: 'collect',
  id: 'r1',
  date: '2026-12-03',
  method: 'cash',
  amount: 0,
  comment: null,
  createdBy: 'u1',
  createdAt: '2026-12-03T10:00:00Z',
  ...values,
});

describe('barMoneyTaken', () => {
  const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
  const moves = [
    move({ id: 'b0', date: '2026-11-30', method: 'bar', amount: 1 }),
    move({ id: 'b1', date: '2026-12-01', method: 'bar', amount: 300_000 }),
    // One save that took Game Club cash and the bar's: only the bar's part counts.
    move({ id: 'b2', date: '2026-12-31', method: 'bar', amount: 200_000 }),
    move({ id: 'b2', date: '2026-12-31', method: 'cash', amount: 900_000 }),
    move({ id: 'b3', date: '2027-01-01', method: 'bar', amount: 2 }),
    move({ kind: 'expense', id: 'e1', date: '2026-12-10', method: 'bar', amount: -40_000 }),
    move({ kind: 'reserve', id: 'v1', date: '2026-12-11', method: 'bar', amount: -50_000 }),
    move({ kind: 'withdrawal', id: 'w1', date: '2026-12-12', method: 'bar', amount: -60_000 }),
  ];

  it('counts only bar collections, the first and last day included, not what was paid, reserved or taken home from them', () => {
    expect(barMoneyTaken(moves, DECEMBER)).toBe(500_000);
    expect(barMoneyTaken([], DECEMBER)).toBe(0);
  });

  it("is the Collected page's own collected bar figure", () => {
    expect(barMoneyTaken(moves, DECEMBER)).toBe(summarizeCollectedMoneyThrough(moves, DECEMBER).collected.bar);
    expect(barMoneyTaken(moves, DECEMBER)).toBe(summarizeCollectedMoney(collectedMovesWithin(moves, DECEMBER)).collected.bar);
  });
});

describe('summarizeCollectedMoney', () => {
  it('groups one collect across methods and keeps what is still held', () => {
    const summary = summarizeCollectedMoney([
      move({ id: 'r1', date: '2026-12-02', method: 'cash', amount: 2_000_000 }),
      move({ id: 'r1', date: '2026-12-02', method: 'card', amount: 500_000 }),
      move({ id: 'r2', date: '2026-12-04', method: 'cash', amount: 1_000_000, createdAt: '2026-12-04T09:00:00Z' }),
      move({ kind: 'expense', id: 'e1', date: '2026-12-03', method: 'cash', amount: -3_000_000 }),
      move({ kind: 'reserve', id: 'v1', date: '2026-12-05', method: 'card', amount: -200_000 }),
    ]);
    expect(summary.collected).toEqual({ cash: 3_000_000, terminal: 0, card: 500_000, playstation: 0, bar: 0, total: 3_500_000 });
    expect(summary.spent).toMatchObject({ cash: 3_000_000, total: 3_000_000 });
    expect(summary.toReserve).toMatchObject({ card: 200_000, total: 200_000 });
    expect(summary.held).toEqual({ cash: 0, terminal: 0, card: 300_000, playstation: 0, bar: 0, total: 300_000 });
    expect(summary.collections.map((group) => [group.id, group.total])).toEqual([['r2', 1_000_000], ['r1', 2_500_000]]);
    expect(summary.collections[1]).toMatchObject({ cash: 2_000_000, card: 500_000, date: '2026-12-02' });
  });

  it('is empty without moves', () => {
    expect(summarizeCollectedMoney([]).held.total).toBe(0);
    expect(summarizeCollectedMoney([]).collections).toEqual([]);
  });
});

describe('moneyStillHeld', () => {
  it('is the money left minus what collected money holds', () => {
    expect(moneyStillHeld(3_000_000, 2_000_000)).toBe(1_000_000);
  });
});

describe('parseCollectedMoneyMoves', () => {
  it('keeps well-formed rows and drops the rest', () => {
    expect(parseCollectedMoneyMoves([
      { kind: 'collect', id: 'r1', date: '2026-12-02', method: 'cash', amount: '100', comment: 'x', created_by: 'u', created_at: 't' },
      { kind: 'other', id: 'r1', date: '2026-12-02', method: 'cash', amount: 1 },
      { kind: 'collect', id: 'r1', date: '2026-12-02', method: 'usd', amount: 1 },
      { kind: 'expense', id: 'e', date: '2026-12-02', method: 'card', amount: 'NaN' },
      null,
    ])).toEqual([{ kind: 'collect', id: 'r1', date: '2026-12-02', method: 'cash', amount: 100, comment: 'x', createdBy: 'u', createdAt: 't' }]);
    expect(parseCollectedMoneyMoves(null)).toEqual([]);
  });
});

describe('tillSpendableAmount', () => {
  const balances = parseCollectionBalances({
    cash: { till: 400_000, collected: 600_000 },
    terminal: { till: 900_000, collected: 0 },
    playstation: { till: 0, collected: 50_000 },
  });

  it('caps the month figure by what the till holds on the date', () => {
    // The month left 1 000 000 in cash, but 600 000 was collected: the till has 400 000.
    expect(tillSpendableAmount(1_000_000, balances, 'cash')).toBe(400_000);
    expect(tillSpendableAmount(0, balances, 'playstation')).toBe(0);
    expect(tillSpendableAmount(200_000, balances, 'playstation')).toBe(0);
  });

  it('keeps the month figure when it is the smaller one, negatives included', () => {
    expect(tillSpendableAmount(300_000, balances, 'terminal')).toBe(300_000);
    expect(tillSpendableAmount(-50_000, balances, 'terminal')).toBe(-50_000);
  });

  it('falls back to the month figure without a till figure', () => {
    expect(tillSpendableAmount(1_000_000, null, 'cash')).toBe(1_000_000);
    expect(tillSpendableAmount(120, balances, 'usd')).toBe(120);
  });

  it('limits nothing without a month figure', () => {
    expect(tillSpendableAmount(null, balances, 'cash')).toBeNull();
  });
});

describe('parseCollectionBalances', () => {
  it('reads each method and never goes below zero', () => {
    expect(parseCollectionBalances({ cash: { till: '5', collected: -1 } })).toEqual({
      cash: { till: 5, collected: 0 },
      terminal: { till: 0, collected: 0 },
      card: { till: 0, collected: 0 },
      playstation: { till: 0, collected: 0 },
      bar: { till: 0, shownTill: 0, collected: 0, collectedSpendable: 0, monthSales: 0 },
    });
    expect(parseCollectionBalances(null)).toBeNull();
  });

  it('offers whole sums: a bar till with a fraction (a fractional stock cost) is rounded down (201)', () => {
    const balances = parseCollectionBalances({ bar: { till: '1234567.5', collected: 99.9, month_sales: 2_000_000 } });
    expect(balances?.bar).toEqual({ till: 1_234_567, shownTill: 1_234_567, collected: 99, collectedSpendable: 99, monthSales: 2_000_000 });
  });

  it('reads the bar till as shown apart from what a collection may take (225 to 255), and the collect cap before 225', () => {
    // 2 063 490 of stock bought after the last counted day: a collection could still take it (205), the till shows it gone.
    const square = parseCollectionBalances({ bar: { till: 3_653_353, shown_till: '1589863.4', collected: 0, month_sales: 8_196_500 } });
    expect(square?.bar).toEqual({ till: 3_653_353, shownTill: 1_589_863, collected: 0, collectedSpendable: 0, monthSales: 8_196_500 });
    expect(parseCollectionBalances({ bar: { till: 500, shown_till: -20 } })?.bar.shownTill).toBe(0);
    expect(parseCollectionBalances({ bar: { till: 500, shown_till: null } })?.bar.shownTill).toBe(500);
  });

  it('reads what collected bar money can still pay apart from what it holds (255), and all of it before 255', () => {
    // The till is 1 579 320 short: that much of the 5 000 000 is not there any more.
    expect(parseCollectionBalances({ bar: { till: 0, collected: 5_000_000, collected_spendable: '3420680.9' } })?.bar)
      .toMatchObject({ collected: 5_000_000, collectedSpendable: 3_420_680 });
    expect(parseCollectionBalances({ bar: { till: 0, collected: 5_000_000, collected_spendable: 0 } })?.bar.collectedSpendable).toBe(0);
    expect(parseCollectionBalances({ bar: { till: 0, collected: 5_000_000, collected_spendable: null } })?.bar.collectedSpendable).toBe(5_000_000);
  });
});

describe('adminHolds', () => {
  it('shows the Game Club till and the bar till apart, with both together (slice 6)', () => {
    expect(adminHolds(280_000, 48_000)).toEqual({ gameClub: 280_000, bar: 48_000, total: 328_000 });
  });

  it('is Game Club alone when the bar till is not known', () => {
    expect(adminHolds(280_000, null)).toEqual({ gameClub: 280_000, bar: null, total: 280_000 });
  });
});

describe('collectBarTill', () => {
  it('heads with the till as shown and collects up to what a collection may take (225)', () => {
    expect(collectBarTill({ bar: { till: 936_501, shownTill: 436_501, collected: 0, collectedSpendable: 0, monthSales: 0 } }))
      .toEqual({ header: 436_501, canCollect: 936_501 });
  });

  it('shows and collects the same till before migration 225', () => {
    const balances = parseCollectionBalances({ bar: { till: 936_501, collected: 0, month_sales: 0 } });
    expect(balances && collectBarTill(balances)).toEqual({ header: 936_501, canCollect: 936_501 });
  });
});

describe('moneyStillHeldByMethod', () => {
  it('takes what collected money holds out of each method and sums the till', () => {
    const held = summarizeCollectedMoney([
      move({ method: 'cash', amount: 1_500_000 }),
      move({ id: 'r2', method: 'terminal', amount: 400_000 }),
    ]).held;
    expect(moneyStillHeldByMethod({ cash: 2_000_000, terminal: 300_000, card: 700_000, playstation: 50_000 }, held)).toEqual({
      cash: 500_000, terminal: -100_000, card: 700_000, playstation: 50_000, bar: 0, total: 1_150_000,
    });
  });
});

describe('where the money is (buildMoneyWhereabouts)', () => {
  it('splits the money into the till, collected money and the reserve, and totals the sums only', () => {
    expect(whereaboutsOn('2026-12-31', {
      left: { cash: 3_000_000, terminal: 1_000_000, card: 0, playstation: 234_000 },
      collectedMoves: [
        move({ method: 'cash', amount: 2_500_000 }),
        move({ kind: 'expense', id: 'e1', method: 'cash', amount: -500_000 }),
      ],
      reserve: { sums: 15_000_000, usd: 1_200 },
    })).toEqual({ kassa: 2_234_000, collected: 2_000_000, reserveSums: 15_000_000, reserveUsd: 1_200, totalSums: 19_234_000 });
  });
});

describe('collectedHeldNow', () => {
  const today = '2026-12-28';
  const moves = [
    // November's money reset on the 1st: it holds nothing now.
    move({ id: 'o1', date: '2026-11-30', method: 'cash', amount: 9_000_000 }),
    move({ id: 'r1', date: '2026-12-02', method: 'cash', amount: 2_000_000 }),
    move({ id: 'r1', date: '2026-12-02', method: 'terminal', amount: 700_000 }),
    move({ kind: 'expense', id: 'e1', date: '2026-12-10', method: 'cash', amount: -500_000 }),
    move({ kind: 'reserve', id: 'v1', date: '2026-12-20', method: 'terminal', amount: -200_000 }),
  ];

  it('holds this business month\'s collected money, less what it paid and moved', () => {
    expect(collectedHeldNow(moves, today)).toEqual({ cash: 1_500_000, terminal: 500_000, card: 0, playstation: 0, bar: 0, total: 2_000_000 });
  });

  it('is the figure Reports\' "Collected" card shows for the same moves', () => {
    // Reports counts collected money held over the month to date, whatever period it shows.
    const reportsCard = whereaboutsOn(today, {
      left: { cash: 4_000_000, terminal: 1_000_000, card: 0, playstation: 0 },
      collectedMoves: collectedMovesHeldOn(moves, today),
      reserve: { sums: 0, usd: 0 },
    })!.collected;
    expect(collectedHeldNow(moves, today).total).toBe(reportsCard);
    // Moves read for the month to date alone give the same figure.
    const monthToDate = moves.filter((entry) => entry.date >= '2026-12-01');
    expect(collectedHeldNow(monthToDate, today).total).toBe(reportsCard);
  });
});

describe('where a period\'s money is', () => {
  const today = '2026-12-28';

  it('stands on the period\'s last day, or today when the period reaches it', () => {
    expect(whereaboutsDay({ from: '2026-12-01', to: '2026-12-31' }, today)).toBe(today);
    expect(whereaboutsDay({ from: '2026-12-10', to: today }, today)).toBe(today);
    expect(whereaboutsDay({ from: '2026-11-01', to: '2026-11-30' }, today)).toBe('2026-11-30');
    expect(whereaboutsDay({ from: '2026-12-20', to: '2026-12-20' }, today)).toBe('2026-12-20');
  });

  it('counts the till from the 1st of that day\'s month, reusing a period that already is that', () => {
    expect(tillBalanceSpan('2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodIsTillBalance({ from: '2026-12-01', to: '2026-12-31' }, today)).toBe(true);
    expect(periodIsTillBalance({ from: '2026-11-01', to: '2026-11-30' }, today)).toBe(true);
    // A mid-month or cross-month period needs the balance read on its own.
    expect(periodIsTillBalance({ from: '2026-12-10', to: '2026-12-20' }, today)).toBe(false);
    expect(periodIsTillBalance({ from: '2026-11-15', to: today }, today)).toBe(false);
  });

  it('never splits a one-day period into a negative till: the collector\'s money is held from the 1st', () => {
    // 20 Nov alone: 300 000 cash came in, and the collector took 1 500 000 built up since 1 December.
    const moves = [
      move({ id: 'r1', date: '2026-12-20', method: 'cash', amount: 1_500_000 }),
      move({ kind: 'expense', id: 'e1', date: '2026-12-20', method: 'cash', amount: -200_000 }),
      move({ id: 'r0', date: '2026-11-30', method: 'cash', amount: 9_000_000 }),
    ];
    const day = whereaboutsDay({ from: '2026-12-20', to: '2026-12-20' }, today);
    // The till's balance on 20 Nov, counted from the 1st: 2 100 000 cash.
    const where = whereaboutsOn(day, {
      left: { cash: 2_100_000, terminal: 0, card: 0, playstation: 0 },
      collectedMoves: collectedMovesHeldOn(moves, day),
      reserve: { sums: 0, usd: 0 },
    })!;
    expect(where.collected).toBe(1_300_000);
    expect(where.kassa).toBe(800_000);
    // The Collected page shows the same figure for the same period.
    expect(collectedHeldNow(moves, day).total).toBe(where.collected);
  });
});

describe('collected money held at a period end', () => {
  const moves = [
    move({ id: 'r1', date: '2026-11-20', method: 'cash', amount: 1_500_000, createdAt: '2026-11-20T10:00:00Z' }),
    move({ kind: 'expense', id: 'e1', date: '2026-11-22', method: 'cash', amount: -400_000, createdAt: '2026-11-22T10:00:00Z' }),
    move({ id: 'r2', date: '2026-12-03', method: 'cash', amount: 700_000, createdAt: '2026-12-03T10:00:00Z' }),
    move({ kind: 'reserve', id: 'v1', date: '2026-12-04', method: 'cash', amount: -200_000, createdAt: '2026-12-04T10:00:00Z' }),
    move({ id: 'r3', date: '2026-12-05', method: 'card', amount: 100_000, createdAt: '2026-12-05T10:00:00Z' }),
  ];

  it('keeps only the moves of the period end\'s month, through that day', () => {
    expect(collectedMovesHeldOn(moves, '2026-12-31').map((entry) => entry.id)).toEqual(['r2', 'v1', 'r3']);
    expect(collectedMovesHeldOn(moves, '2026-12-04').map((entry) => entry.id)).toEqual(['r2', 'v1']);
    expect(collectedMovesHeldOn(moves, '2026-11-30').map((entry) => entry.id)).toEqual(['r1', 'e1']);
  });

  it('counts held for a cross-month period from the 1st of its last month only', () => {
    // 12 Oct - 30 Nov: November's 1 100 000 still held on 31 Oct was reset on 1 December.
    const summary = summarizeCollectedMoneyThrough(moves, { from: '2026-11-12', to: '2026-12-31' });
    expect(summary.held).toEqual({ cash: 500_000, terminal: 0, card: 100_000, playstation: 0, bar: 0, total: 600_000 });
    // What was collected, spent and moved covers the whole period.
    expect(summary.collected.total).toBe(2_300_000);
    expect(summary.spent.total).toBe(400_000);
    expect(summary.toReserve.total).toBe(200_000);
    expect(summary.collections).toHaveLength(3);
  });

  it('counts collected, spent, moved and the collections only within the period', () => {
    // Fetched from 1 November; the period is 21 Oct - 4 Nov.
    const summary = summarizeCollectedMoneyThrough(moves, { from: '2026-11-21', to: '2026-12-04' });
    expect(summary.collected.total).toBe(700_000);
    expect(summary.spent.total).toBe(400_000);
    expect(summary.toReserve.total).toBe(200_000);
    expect(summary.collections.map((group) => group.id)).toEqual(['r2']);
    // Held is still the balance on 4 December, counted from 1 December.
    expect(summary.held.total).toBe(500_000);
  });

  it('keeps held counted from the 1st when a period starts mid-month', () => {
    // 5 - 30 Nov: only card was collected in the period's own days, yet 3 Nov's cash is still held.
    const summary = summarizeCollectedMoneyThrough(moves, { from: '2026-12-05', to: '2026-12-31' });
    expect(summary.collected).toEqual({ cash: 0, terminal: 0, card: 100_000, playstation: 0, bar: 0, total: 100_000 });
    expect(summary.toReserve.total).toBe(0);
    expect(summary.held).toEqual({ cash: 500_000, terminal: 0, card: 100_000, playstation: 0, bar: 0, total: 600_000 });
  });

  it('is the plain summary for a whole month', () => {
    const november = moves.slice(2);
    expect(summarizeCollectedMoneyThrough(november, { from: '2026-12-01', to: '2026-12-31' })).toEqual(summarizeCollectedMoney(november));
  });

  it('keeps the moves dated within a period, both ends included', () => {
    expect(collectedMovesWithin(moves, { from: '2026-11-22', to: '2026-12-04' }).map((entry) => entry.id)).toEqual(['e1', 'r2', 'v1']);
    expect(collectedMovesWithin(moves, { from: '2027-01-01', to: '2027-01-31' })).toEqual([]);
  });
});

describe('the bar\'s line (201)', () => {
  const moves = [
    move({ id: 'r1', date: '2026-12-02', method: 'cash', amount: 2_000_000 }),
    move({ id: 'r1', date: '2026-12-02', method: 'bar', amount: 800_000 }),
    move({ kind: 'expense', id: 'e1', date: '2026-12-03', method: 'bar', amount: -300_000 }),
    move({ kind: 'reserve', id: 'v1', date: '2026-12-04', method: 'bar', amount: -100_000 }),
  ];

  it('is a figure of its own that never changes a Game Club total', () => {
    const summary = summarizeCollectedMoney(moves);
    expect(summary.collected).toEqual({ cash: 2_000_000, terminal: 0, card: 0, playstation: 0, bar: 800_000, total: 2_000_000 });
    expect(summary.spent).toMatchObject({ bar: 300_000, total: 0 });
    expect(summary.toReserve).toMatchObject({ bar: 100_000, total: 0 });
    expect(summary.held).toMatchObject({ cash: 2_000_000, bar: 400_000, total: 2_000_000 });
    // One save of Game Club and bar money is one collection; its total is Game Club's.
    expect(summary.collections).toHaveLength(1);
    expect(summary.collections[0]).toMatchObject({ cash: 2_000_000, bar: 800_000, total: 2_000_000 });
    expect(collectedHeldNow(moves, '2026-12-28')).toMatchObject({ bar: 400_000, total: 2_000_000 });
  });

  it('stays out of where the Game Club money is', () => {
    expect(whereaboutsOn('2026-12-31', {
      left: { cash: 3_000_000, terminal: 0, card: 0, playstation: 0 },
      collectedMoves: moves,
      reserve: { sums: 0, usd: 0 },
    })).toMatchObject({ kassa: 1_000_000, collected: 2_000_000, totalSums: 3_000_000 });
    expect(gameClubCollectedMoves(moves).map((entry) => entry.method)).toEqual(['cash']);
    expect(isBarMove(moves[1])).toBe(true);
  });

  it('reads bar moves and drops unknown lines', () => {
    expect(parseCollectedMoneyMoves([
      { kind: 'collect', id: 'a', date: '2026-12-02', method: 'bar', amount: 5 },
      { kind: 'collect', id: 'b', date: '2026-12-02', method: 'usd', amount: 5 },
    ]).map((entry) => entry.method)).toEqual(['bar']);
  });

  it('offers the bar row once the bar holds or sold something', () => {
    const balances = (bar: { till: number; collected: number; month_sales: number }) => parseCollectionBalances({ bar });
    expect(barCollectable(null)).toBe(false);
    expect(barCollectable(balances({ till: 0, collected: 0, month_sales: 0 }))).toBe(false);
    expect(barCollectable(balances({ till: 10, collected: 0, month_sales: 0 }))).toBe(true);
    expect(barCollectable(balances({ till: 0, collected: 5, month_sales: 0 }))).toBe(true);
    expect(barCollectable(balances({ till: 0, collected: 0, month_sales: 7 }))).toBe(true);
  });

  it('moves on all the collector holds but what the bar till is short by (255), and caps nothing when unknown', () => {
    const held = { cash: 400_000, terminal: 0, card: 0, playstation: 0, bar: 500_000, total: 400_000 };
    expect(collectedMovable(held, parseCollectionBalances({ bar: { till: 0, collected: 500_000, collected_spendable: 300_000 } })))
      .toEqual({ ...held, bar: 300_000 });
    expect(collectedMovable(held, parseCollectionBalances({ bar: { till: 0, collected: 500_000 } }))).toEqual(held);
    expect(collectedMovable(held, null)).toBe(held);
  });
});

describe('the bar\'s line carries across months (204)', () => {
  const moves = [
    move({ id: 'r1', date: '2026-12-20', method: 'cash', amount: 1_000_000 }),
    move({ id: 'r1', date: '2026-12-20', method: 'bar', amount: 700_000 }),
    move({ kind: 'expense', id: 'e1', date: '2026-12-25', method: 'bar', amount: -200_000 }),
    move({ id: 'r2', date: '2027-01-02', method: 'cash', amount: 300_000 }),
    move({ id: 'r2', date: '2027-01-02', method: 'bar', amount: 50_000 }),
  ];

  it('keeps every bar move from the bar\'s start, but only the month\'s Game Club moves', () => {
    expect(collectedMovesHeldOn(moves, '2027-01-03').map((entry) => [entry.id, entry.method])).toEqual([
      ['r1', 'bar'], ['e1', 'bar'], ['r2', 'cash'], ['r2', 'bar'],
    ]);
    // December's cash was reset on 1 January; its bar money is still held.
    expect(collectedHeldNow(moves, '2027-01-03')).toMatchObject({ cash: 300_000, bar: 550_000, total: 300_000 });
    expect(collectedHeldNow(moves, '2026-12-31')).toMatchObject({ cash: 1_000_000, bar: 500_000, total: 1_000_000 });
  });

  it('holds the bar\'s balance on a period end in another month than its moves', () => {
    const summary = summarizeCollectedMoneyThrough(moves, { from: '2027-01-01', to: '2027-01-31' });
    expect(summary.collected).toMatchObject({ cash: 300_000, bar: 50_000, total: 300_000 });
    expect(summary.held).toMatchObject({ cash: 300_000, bar: 550_000, total: 300_000 });
  });

  it('fetches moves from the bar\'s start, or the month\'s 1st when that is earlier', () => {
    // The owner's decision of 23 Dec 2026 (230): the till and collected bar money both count from here.
    expect(BAR_BALANCE_START).toBe('2026-12-01');
    expect(BAR_COLLECTED_START).toBe('2026-12-01');
    expect(collectedMovesFetchStart('2027-05-15')).toBe('2026-12-01');
    expect(collectedMovesFetchStart('2027-01-20')).toBe('2026-12-01');
    expect(collectedMovesFetchStart('2026-12-20')).toBe('2026-12-01');
    expect(collectedMovesFetchStart('2026-12-01')).toBe('2026-12-01');
    expect(collectedMovesFetchStart('2026-10-10')).toBe('2026-10-01');
  });
});

describe('collectedSpendingByCategory', () => {
  it('sums Game Club payments by category and the reserve as its own slice, largest first', () => {
    const moves = [
      move({ id: 'r1', method: 'cash', amount: 5_000_000 }),
      move({ kind: 'expense', id: 'e1', method: 'cash', amount: -300_000 }),
      move({ kind: 'expense', id: 'e2', method: 'card', amount: -200_000 }),
      move({ kind: 'expense', id: 'e3', method: 'cash', amount: -1_000_000 }),
      move({ kind: 'expense', id: 'e4', method: 'cash', amount: -50_000 }),
      move({ kind: 'reserve', id: 'res1', method: 'cash', amount: -700_000 }),
      // The bar's line never joins a Game Club figure.
      move({ kind: 'expense', id: 'b1', method: 'bar', amount: -900_000 }),
      move({ kind: 'reserve', id: 'b2', method: 'bar', amount: -400_000 }),
    ];
    const categories = new Map([['e1', 'repair'], ['e2', 'repair'], ['e3', 'rent'], ['b1', 'cleaning']]);
    expect(collectedSpendingByCategory(moves, categories)).toEqual([
      { category: 'rent', value: 1_000_000 },
      { category: 'reserve', value: 700_000 },
      { category: 'repair', value: 500_000 },
      { category: 'other', value: 50_000 },
    ]);
  });

  it('is empty when nothing was paid or moved', () => {
    expect(collectedSpendingByCategory([move({ amount: 1_000 })], new Map())).toEqual([]);
  });
});

describe('owner withdrawals from collected money (218)', () => {
  const moves = [
    move({ method: 'cash', amount: 2_500_000 }),
    move({ kind: 'expense', id: 'e1', method: 'cash', amount: -500_000 }),
    move({ kind: 'withdrawal', id: 'w1', date: '2026-12-04', method: 'cash', amount: -1_000_000, createdAt: '2026-12-04T10:00:00Z' }),
    move({ kind: 'withdrawal', id: 'w2', date: '2026-12-04', method: 'bar', amount: -50_000, createdAt: '2026-12-04T11:00:00Z' }),
    move({ id: 'r2', method: 'bar', amount: 80_000 }),
  ];

  it('lowers what collected money holds and counts as taken, per line, the bar apart', () => {
    const summary = summarizeCollectedMoney(moves);
    expect(summary.taken).toMatchObject({ cash: 1_000_000, bar: 50_000, total: 1_000_000 });
    expect(summary.held).toMatchObject({ cash: 1_000_000, bar: 30_000, total: 1_000_000 });
    expect(collectedHeldNow(moves, '2026-12-31').cash).toBe(1_000_000);
  });

  it('keeps it out of the till: money left is before owner withdrawals', () => {
    expect(collectedOutOfTill(moves)).toMatchObject({ cash: 2_000_000, bar: 80_000, total: 2_000_000 });
    expect(collectedOutOfTillOn(moves, '2026-12-03')).toMatchObject({ cash: 2_000_000 });
    const left = { cash: 3_000_000, terminal: 0, card: 0, playstation: 0 };
    const whereabouts = whereaboutsOn('2026-12-31', { left, collectedMoves: moves, reserve: { sums: 0, usd: 0 } });
    // The till keeps its 1 000 000; collected money and the total drop by what the owner took.
    expect(whereabouts).toMatchObject({ kassa: 1_000_000, collected: 1_000_000, totalSums: 2_000_000 });
  });

  it('reads it from the RPC, lists it in the ledger and in where the money went', () => {
    expect(parseCollectedMoneyMoves([{ kind: 'withdrawal', id: 'w9', date: '2026-12-04', method: 'card', amount: '-70', comment: 'home', created_by: 'o', created_at: 'x' }]))
      .toEqual([{ kind: 'withdrawal', id: 'w9', date: '2026-12-04', method: 'card', amount: -70, comment: 'home', createdBy: 'o', createdAt: 'x' }]);
    const ledger = buildCollectedLedger(moves);
    expect(ledger.find((line) => line.id === 'w1')).toMatchObject({ kind: 'withdrawal', cash: -1_000_000, heldAfter: 1_000_000 });
    expect(collectedSpendingByCategory(moves, new Map([['e1', 'rent']]))).toEqual([
      { category: COLLECTED_TAKEN_KEY, value: 1_000_000 },
      { category: 'rent', value: 500_000 },
    ]);
  });
});
