import { describe, expect, it } from 'vitest';
import type { MoneyReportActivity } from './moneyReport';
import type { CollectedMoneyMove } from './collectedMoney';
import {
  collectCoveredMethods,
  entryCollectCandidates,
  entryCollectedAmounts,
  entryMethodCollectState,
  collectedOn,
  entryCollectActions,
  entryCollectDoneByEntry,
  entryCollectStatus,
  entryDayMoney,
  entryMethodCollectAmounts,
  entryMethodOffer,
} from './entryCollect';

const income = (breakdown: Partial<NonNullable<MoneyReportActivity['paymentBreakdown']>> = {}): MoneyReportActivity => {
  const paymentBreakdown = { cash: 0, terminal: 0, card: 0, playstation: 0, ...breakdown };
  return {
    id: 'd1',
    source: 'daily_cash',
    kind: 'income',
    category: null,
    amount: Object.values(paymentBreakdown).reduce((sum, value) => sum + value, 0),
    paymentMethod: null,
    comment: null,
    createdAt: '2026-11-20T10:00:00Z',
    paymentBreakdown,
  };
};

const expense: MoneyReportActivity = {
  id: 'e1', source: 'expense', kind: 'expense', category: 'cleaning', amount: -100_000,
  paymentMethod: 'cash', paymentSource: 'game_club', comment: null, createdAt: null,
};

type Move = Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>;

describe('entryCollectActions', () => {
  const entry = income({ cash: 1_200_000, terminal: 850_000, card: 0, playstation: -10_000 });

  it('gives a member who may collect one action per method that brought money in, and one for all of them', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry })).toEqual({
      kind: 'open',
      methods: ['cash', 'terminal'],
      collected: [],
      reserved: [],
      nothingToCollect: [],
      notInTill: [],
      all: { cash: 1_200_000, terminal: 850_000 },
    });
  });

  it('leaves a method already collected out of what is still to collect', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry, collected: ['terminal', 'card'] })).toEqual({
      kind: 'open',
      methods: ['cash', 'terminal'],
      collected: ['terminal'],
      reserved: [],
      nothingToCollect: [],
      notInTill: [],
      all: { cash: 1_200_000 },
    });
  });

  it('offers no collect for a method in the reserve, even when it was also collected', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry, collected: ['cash'], reserved: ['cash'] })).toEqual({
      kind: 'open',
      methods: ['cash', 'terminal'],
      collected: [],
      reserved: ['cash'],
      nothingToCollect: [],
      notInTill: [],
      all: { terminal: 850_000 },
    });
  });

  it('gives a member who may not collect nothing', () => {
    expect(entryCollectActions({ canCollect: false, activity: entry })).toEqual({ kind: 'none' });
  });

  it('gives nothing on an expense, a debt payment or an exchange, or when no money came in', () => {
    expect(entryCollectActions({ canCollect: true, activity: expense })).toEqual({ kind: 'none' });
    expect(entryCollectActions({ canCollect: true, activity: { ...expense, kind: 'debt_payment', source: 'debt_payment', amount: 50_000 } })).toEqual({ kind: 'none' });
    expect(entryCollectActions({ canCollect: true, activity: { ...expense, kind: 'exchange', source: 'exchange', amount: 0 } })).toEqual({ kind: 'none' });
    expect(entryCollectActions({ canCollect: true, activity: income({ cash: -5 }) })).toEqual({ kind: 'none' });
  });

  it('offers whole sums only', () => {
    expect(entryCollectActions({ canCollect: true, activity: income({ cash: 1_000.7, card: 0.4 }) })).toEqual({
      kind: 'open', methods: ['cash'], collected: [], reserved: [], nothingToCollect: [], notInTill: [], all: { cash: 1_000 },
    });
  });
});

describe('entryCollectActions with earlier collects and the till', () => {
  const entry = income({ cash: 1_200_000, card: 350_000, playstation: 250_000 });

  it('offers what is left of each part, capped by what the till can still give from that day on', () => {
    expect(entryCollectActions({
      canCollect: true, activity: entry, stored: { cash: 200_000 }, till: { cash: 5_000_000, card: 270_000.9, playstation: 250_000 },
    })).toEqual({
      kind: 'open',
      methods: ['cash', 'card', 'playstation'],
      collected: [],
      reserved: [],
      nothingToCollect: [],
      notInTill: [],
      all: { cash: 1_000_000, card: 270_000, playstation: 250_000 },
    });
  });

  it('gives a method the till holds nothing of no action, and says so', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry, till: { cash: 0, card: -10 }, collected: ['playstation'] })).toEqual({
      kind: 'open',
      methods: ['cash', 'card', 'playstation'],
      collected: ['playstation'],
      reserved: [],
      nothingToCollect: [],
      notInTill: ['cash', 'card'],
      all: {},
    });
  });

  it('offers the whole left part when the till is not known', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry, stored: { card: 50_000 }, till: null })).toMatchObject({
      notInTill: [], all: { cash: 1_200_000, card: 300_000, playstation: 250_000 },
    });
  });
});

describe('entryCollectActions capped by the day\'s net', () => {
  // 2 December: the entry brought 928 000 in cash, the day's cash salaries took 410 000, and the till still
  // holds the day before's uncollected cash too.
  const entry = income({ cash: 928_000, terminal: 300_000, card: 100_000 });
  const till = { cash: 1_500_000, terminal: 300_000, card: 100_000 };

  it('offers no more of a method than the day\'s net left for it, whatever else the till holds', () => {
    expect(entryCollectActions({
      canCollect: true, activity: entry, till, day: { left: { cash: 518_000, terminal: 300_000, card: 100_000 }, collected: {} },
    })).toEqual({
      kind: 'open',
      methods: ['cash', 'terminal', 'card'],
      collected: [],
      reserved: [],
      nothingToCollect: [],
      notInTill: [],
      all: { cash: 518_000, terminal: 300_000, card: 100_000 },
    });
  });

  it('takes off what the day\'s collections of the method already took', () => {
    expect(entryCollectActions({
      canCollect: true, activity: entry, till, day: { left: { cash: 518_000.6, terminal: 300_000, card: 100_000 }, collected: { cash: 18_000, terminal: 300_000 } },
    })).toMatchObject({ notInTill: ['terminal'], all: { cash: 500_000, card: 100_000 } });
  });

  it('caps by the smallest of the part left, the day and the till', () => {
    expect(entryCollectActions({
      canCollect: true, activity: entry, stored: { cash: 600_000 }, till: { cash: 200_000, terminal: 300_000, card: 100_000 },
      day: { left: { cash: 518_000, terminal: 300_000, card: 100_000 }, collected: {} },
    })).toMatchObject({ all: { cash: 200_000, terminal: 300_000, card: 100_000 } });
    expect(entryCollectActions({
      canCollect: true, activity: entry, stored: { cash: 600_000 }, till,
      day: { left: { cash: 518_000, terminal: 300_000, card: 100_000 }, collected: {} },
    })).toMatchObject({ all: { cash: 328_000 } });
  });

  it('gives a method whose day\'s net is zero or less no action and no badge', () => {
    expect(entryCollectActions({
      canCollect: true, activity: entry, till, collected: ['terminal'], day: { left: { cash: 518_000, terminal: 0, card: -40_000 }, collected: {} },
    })).toEqual({
      kind: 'open',
      methods: ['cash', 'terminal', 'card'],
      collected: ['terminal'],
      reserved: [],
      nothingToCollect: ['card'],
      notInTill: [],
      all: { cash: 518_000 },
    });
  });

  it('does not cap when the day is not known', () => {
    expect(entryCollectActions({ canCollect: true, activity: entry, till, day: null })).toMatchObject({
      all: { cash: 928_000, terminal: 300_000, card: 100_000 },
    });
  });
});

describe('entryDayMoney', () => {
  const day = { date: '2026-12-02', cash: 518_000, terminal: 0, card: -5_000, playstation: 120_000 };

  it('takes the day header\'s net per method and that day\'s collect moves per Game Club method', () => {
    expect(entryDayMoney(day, [
      { kind: 'collect', date: '2026-12-02', method: 'cash', amount: 300_000 },
      { kind: 'collect', date: '2026-12-02', method: 'cash', amount: -18_000 },
      { kind: 'collect', date: '2026-12-01', method: 'cash', amount: 900_000 },
      { kind: 'collect', date: '2026-12-02', method: 'bar', amount: 70_000 },
    ])).toEqual({
      left: { cash: 518_000, terminal: 0, card: -5_000, playstation: 120_000 },
      collected: { cash: 318_000 },
    });
  });

  it('adds back the day\'s expenses paid out of collected money: they never left the till', () => {
    expect(entryDayMoney(day, [
      { kind: 'expense', date: '2026-12-02', method: 'playstation', amount: -50_000 },
      { kind: 'expense', date: '2026-12-02', method: 'card', amount: -5_000 },
      // Another day's, and the bar's, are not this day's Game Club till.
      { kind: 'expense', date: '2026-12-01', method: 'cash', amount: -400_000 },
      { kind: 'expense', date: '2026-12-02', method: 'bar', amount: -30_000 },
    ]).left).toEqual({ cash: 518_000, terminal: 0, card: 0, playstation: 170_000 });
  });

  it('takes off the day\'s Game Club reserve deposits from the till, net of returns, but not those out of collected money', () => {
    const reserveMoves = [
      { date: '2026-12-02', source: 'game_club' as const, method: 'cash', amount: 200_000 },
      { date: '2026-12-02', source: 'game_club' as const, method: 'cash', amount: -50_000 },
      // 100 000 of the card deposit came out of collected money: it shows again as a `reserve` collected move.
      { date: '2026-12-02', source: 'game_club' as const, method: 'card', amount: 100_000 },
      // A return only: it comes back into the till.
      { date: '2026-12-02', source: 'game_club' as const, method: 'playstation', amount: -30_000 },
      // Another day's, the bar's and dollars are not this day's Game Club till.
      { date: '2026-12-01', source: 'game_club' as const, method: 'cash', amount: 400_000 },
      { date: '2026-12-02', source: 'bar' as const, method: null, amount: 80_000 },
      { date: '2026-12-02', source: 'game_club' as const, method: 'usd', amount: 90_000 },
    ];
    expect(entryDayMoney(day, [
      { kind: 'reserve', date: '2026-12-02', method: 'card', amount: -100_000 },
      { kind: 'collect', date: '2026-12-02', method: 'card', amount: 100_000 },
    ], reserveMoves)).toEqual({
      left: { cash: 368_000, terminal: 0, card: -5_000, playstation: 150_000 },
      collected: { card: 100_000 },
    });
  });
});

describe('entryMethodOffer', () => {
  it('names what a row\'s collect takes only when it is above zero and short of the row\'s amount', () => {
    const actions = entryCollectActions({
      canCollect: true,
      activity: income({ cash: 928_000, terminal: 300_000.4, card: 100_000 }),
      till: { cash: 1_500_000, terminal: 300_000, card: 0 },
      day: { left: { cash: 518_000, terminal: 400_000, card: 100_000 }, collected: {} },
    });
    expect(entryMethodOffer(actions, 'cash', 928_000)).toBe(518_000);
    expect(entryMethodOffer(actions, 'terminal', 300_000.4)).toBeNull();
    expect(entryMethodOffer(actions, 'card', 100_000)).toBeNull();
    expect(entryMethodOffer({ kind: 'none' }, 'cash', 928_000)).toBeNull();
  });
});

describe('entryMethodCollectAmounts', () => {
  const actions = entryCollectActions({ canCollect: true, activity: income({ cash: 300_000, terminal: 200_000 }), collected: ['cash'] });

  it('passes only the tapped method, and nothing once it is collected', () => {
    expect(entryMethodCollectAmounts(actions, 'terminal')).toEqual({ terminal: 200_000 });
    expect(entryMethodCollectAmounts(actions, 'cash')).toBeNull();
  });

  it('passes nothing for a method without money, in the reserve or without actions', () => {
    expect(entryMethodCollectAmounts(actions, 'card')).toBeNull();
    expect(entryMethodCollectAmounts(entryCollectActions({ canCollect: true, activity: income({ cash: 1 }), reserved: ['cash'] }), 'cash')).toBeNull();
    expect(entryMethodCollectAmounts({ kind: 'none' }, 'cash')).toBeNull();
  });
});

describe('collectCoveredMethods', () => {
  const day = '2026-11-21';
  const entries = [
    { ...income({ cash: 600_000, playstation: 100_000 }), id: 'd1' },
    { ...income({ cash: 400_000, terminal: 300_000 }), id: 'd2' },
  ];
  // The day header's net: 1 000 000 cash came in and 120 000 of it paid a cash expense.
  const net = { date: day, cash: 880_000, terminal: 300_000, card: 0, playstation: 100_000 };
  const collect = (method: string, amount: number, date = day): Move => ({ kind: 'collect', date, method: method as Move['method'], amount });
  const covered = (moves: Move[], dayNet = net) => collectCoveredMethods(entries, entryDayMoney(dayNet, moves, moves
    // Money moved into the reserve out of collected money is a reserve deposit too.
    .filter((move) => move.kind === 'reserve')
    .map((move) => ({ date: move.date, source: 'game_club' as const, method: move.method, amount: Math.abs(move.amount) }))));

  it('counts a method collected when the day\'s collections of it reach the day\'s net left for it', () => {
    expect(covered([collect('cash', 580_000), collect('cash', 300_000), collect('playstation', 150_000)]))
      .toEqual(['cash', 'playstation']);
  });

  it('leaves a method only partly collected', () => {
    expect(covered([collect('cash', 879_999), collect('terminal', 100_000)])).toEqual([]);
  });

  it('never covers a method whose day\'s net is zero or less: nothing is due', () => {
    expect(covered([collect('cash', 1_000_000), collect('terminal', 300_000)], { ...net, cash: 0, terminal: -20_000 })).toEqual([]);
  });

  it('ignores another day\'s collections, and payments and reserve moves out of collected money', () => {
    expect(covered([
      collect('cash', 1_000_000, '2026-11-20'),
      { kind: 'expense', date: day, method: 'terminal', amount: -300_000 },
      { kind: 'reserve', date: day, method: 'terminal', amount: -300_000 },
    ])).toEqual([]);
  });

  it('is not undone by money later paid or moved out of collected money', () => {
    expect(covered([
      collect('terminal', 300_000),
      { kind: 'reserve', date: day, method: 'terminal', amount: -300_000 },
    ])).toEqual(['terminal']);
  });

  it('covers nothing on a day without income entries', () => {
    expect(collectCoveredMethods([expense], entryDayMoney(net, [collect('cash', 1_000_000)]))).toEqual([]);
  });
});

describe('entryCollectDoneByEntry', () => {
  const ids = (entry: string, method: string) => ({ base: `${entry}:${method}`, remainder: `${entry}:${method}:rest` });

  it('counts a method done when its one-tap collects reach the entry\'s current part, or the day\'s collections cover it', () => {
    const days = [
      // The cleaning expense took 100 000 of the day's cash; the PlayStation's net is the whole 100 000.
      { date: '2026-11-21', cash: 500_000, terminal: 0, card: 50_000, playstation: 100_000, activities: [{ ...income({ cash: 600_000, playstation: 100_000, card: 50_000 }), id: 'd1' }, expense] },
      { date: '2026-11-22', cash: 500_000, terminal: 200_000, card: 0, playstation: 0, activities: [{ ...income({ cash: 500_000, terminal: 200_000 }), id: 'd2' }] },
      { date: '2026-11-23', cash: 10_000, terminal: 0, card: 0, playstation: 0, activities: [{ ...income({ cash: 10_000 }), id: 'd3' }] },
    ];
    expect(entryCollectDoneByEntry({
      days,
      collectedMoves: [{ kind: 'collect', date: '2026-11-21', method: 'playstation', amount: 100_000 }],
      ids: {
        d1: { cash: ids('d1', 'cash'), card: ids('d1', 'card'), playstation: ids('d1', 'playstation') },
        d2: { cash: ids('d2', 'cash'), terminal: ids('d2', 'terminal') },
        d3: { cash: ids('d3', 'cash') },
      },
      stored: {
        'd1:cash': 600_000,
        // The entry was raised after the first collect: 200 000 of 500 000, then the remainder.
        'd2:cash': 200_000,
        'd2:cash:rest': 300_000,
        // Only part of the terminal money is collected so far.
        'd2:terminal': 150_000,
      },
    })).toEqual({
      d1: ['cash', 'playstation'],
      d2: ['cash'],
    });
  });

  it('counts a method done once both its one-tap ids are used, even short of the part', () => {
    const days = [{ date: '2026-11-21', cash: 600_000, terminal: 0, card: 0, playstation: 0, activities: [{ ...income({ cash: 600_000 }), id: 'd1' }] }];
    const done = (stored: Record<string, number>) => entryCollectDoneByEntry({
      days, collectedMoves: [], ids: { d1: { cash: ids('d1', 'cash') } }, stored,
    });
    expect(done({ 'd1:cash': 100_000 })).toEqual({});
    expect(done({ 'd1:cash': 100_000, 'd1:cash:rest': 200_000 })).toEqual({ d1: ['cash'] });
  });
});

describe('entryMethodCollectState', () => {
  const ids = { base: 'b', remainder: 'r' };

  it('uses the first id, then the remainder id, then none', () => {
    expect(entryMethodCollectState(ids, {})).toEqual({ stored: 0, nextId: 'b' });
    expect(entryMethodCollectState(ids, { b: 270_000 })).toEqual({ stored: 270_000, nextId: 'r' });
    expect(entryMethodCollectState(ids, { b: 270_000, r: 80_000 })).toEqual({ stored: 350_000, nextId: null });
  });
});

describe('entryCollectCandidates', () => {
  it('lists each method of a Game Club income entry with whole sums in, with its part', () => {
    expect(entryCollectCandidates([
      { ...income({ cash: 1_200_000, card: -5_000, playstation: 250_000 }), id: 'd1' },
      { ...income({ cash: 100 }), id: null },
      expense,
    ])).toEqual([
      { entryId: 'd1', method: 'cash', amount: 1_200_000 },
      { entryId: 'd1', method: 'playstation', amount: 250_000 },
    ]);
  });
});

describe('entryCollectedAmounts', () => {
  it('sums both ids of each method, leaving out what has none', () => {
    expect(entryCollectedAmounts(
      { d1: { cash: { base: 'a', remainder: 'b' }, card: { base: 'c', remainder: 'd' } }, d2: { cash: { base: 'e', remainder: 'f' } } },
      { a: 200_000, b: 300_000, d: 50_000 },
    )).toEqual({ d1: { cash: 500_000, card: 50_000 } });
  });
});

describe('entryCollectStatus', () => {
  const entry = income({ cash: 600_000, terminal: 300_000 });

  it('is all, partial or none by the methods that brought money in', () => {
    expect(entryCollectStatus(entry, ['cash', 'terminal'])).toBe('all');
    expect(entryCollectStatus(entry, ['terminal'])).toBe('partial');
    expect(entryCollectStatus(entry, [])).toBe('none');
    expect(entryCollectStatus(entry)).toBe('none');
  });

  it('counts a method in the reserve as settled, but needs one collected method to say anything', () => {
    expect(entryCollectStatus(entry, ['terminal'], ['cash'])).toBe('all');
    expect(entryCollectStatus(entry, [], ['cash'])).toBe('none');
    expect(entryCollectStatus(entry, ['cash'], ['cash'])).toBe('none');
  });

  it('counts a method with nothing due on its day as settled once another is collected', () => {
    const day = { left: { cash: 600_000, terminal: -10_000 }, collected: {} };
    expect(entryCollectStatus(entry, ['cash'], [], day)).toBe('all');
    expect(entryCollectStatus(entry, [], [], day)).toBe('none');
    expect(entryCollectStatus(entry, ['cash'])).toBe('partial');
  });

  it('ignores a method without money and gives no status to other entries', () => {
    expect(entryCollectStatus(entry, ['card'])).toBe('none');
    expect(entryCollectStatus(expense, ['cash'])).toBe('none');
  });
});

describe('collectedOn', () => {
  it('sums the day\'s collections of every Game Club method, and nothing else', () => {
    expect(collectedOn([
      { kind: 'collect', date: '2026-11-20', method: 'cash', amount: 300_000 },
      { kind: 'collect', date: '2026-11-20', method: 'card', amount: 200_000 },
      { kind: 'expense', date: '2026-11-20', method: 'cash', amount: -50_000 },
      { kind: 'reserve', date: '2026-11-20', method: 'cash', amount: -100_000 },
      { kind: 'collect', date: '2026-11-21', method: 'cash', amount: 70_000 },
      // The bar's cash (201) is never Game Club money.
      { kind: 'collect', date: '2026-11-20', method: 'bar', amount: 900_000 },
    ], '2026-11-20')).toBe(500_000);
    expect(collectedOn([], '2026-11-20')).toBe(0);
  });
});
