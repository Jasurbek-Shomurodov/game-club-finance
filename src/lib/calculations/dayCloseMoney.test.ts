import { describe, expect, it } from 'vitest';
import type { CollectedLine } from './collectedMoney';
import { collectionBehindRefusal, parseDayCloseLedger, planDayClose, uncollectedByDay, type DayCloseLedger, type DayCloseRow } from './dayCloseMoney';

/** A line's days as [day of December, net, collected by hand, collected as the day's own], balances added up from `opening` (what November carried into the bar till). */
type Flow = [day: number, net: number, byHand?: number, own?: number];
const DEC = (day: number) => `2026-12-${String(day).padStart(2, '0')}`;
function line(flows: Flow[], opening = 0): DayCloseRow[] {
  let balance = opening;
  return flows.map(([day, net, byHand = 0, own = 0]) => {
    balance += net - byHand - own;
    return { day: DEC(day), net, collected: byHand + own, collectedOwn: own, balance };
  });
}
const ledger = (lines: Partial<Record<CollectedLine, DayCloseRow[]>>, closed: number[] = [], carried = 0): DayCloseLedger => ({
  lines: { cash: [], terminal: [], card: [], playstation: [], bar: [], ...lines },
  carried,
  closed: closed.map(DEC),
  requests: { gameClub: [], bar: [] },
});
const NOTHING = { gameClub: 0, bar: 0 };

describe('planDayClose', () => {
  it('collects the closed day\'s money of each line and leaves earlier open days theirs', () => {
    const plan = planDayClose(ledger({
      cash: line([[18, 700_000], [19, 500_000], [20, 300_000], [21, 900_000]]),
      terminal: line([[18, 2_000_000], [20, 1_555_000]]),
      playstation: line([[20, 45_000]]),
      bar: line([[19, 60_000], [20, 80_000]]),
    }), DEC(20));
    expect(plan).toEqual({
      gameClub: { cash: 300_000, terminal: 1_555_000, playstation: 45_000 },
      bar: 80_000,
      openDays: [{ date: DEC(18), gameClub: 2_700_000, bar: 0 }, { date: DEC(19), gameClub: 500_000, bar: 60_000 }],
      rest: NOTHING,
    });
  });

  it('takes nothing twice after an old close that swept several days', () => {
    const cash = line([[18, 700_000], [19, 500_000], [20, 300_000, 1_500_000]]);
    for (const day of [18, 19, 20]) expect(planDayClose(ledger({ cash }, [20]), DEC(day)).gameClub).toEqual({});
    expect(planDayClose(ledger({ cash }), DEC(20))).toMatchObject({ openDays: [], rest: NOTHING });
  });

  it('collects 0 of a day whose expenses exceed its income, and of a day without money', () => {
    const cash = line([[1, 500_000], [2, -200_000]]);
    expect(planDayClose(ledger({ cash }), DEC(2))).toEqual({ gameClub: {}, bar: 0, openDays: [{ date: DEC(1), gameClub: 300_000, bar: 0 }], rest: NOTHING });
    // A day without a row still has a till: what stands on it.
    expect(planDayClose(ledger({ cash }, [1]), DEC(3))).toEqual({ gameClub: {}, bar: 0, openDays: [], rest: { gameClub: 300_000, bar: 0 } });
    expect(planDayClose(ledger({}), DEC(3))).toEqual({ gameClub: {}, bar: 0, openDays: [], rest: NOTHING });
  });

  it('is lowered by an earlier shortfall the day covered, and by a later one', () => {
    // The bar may go below zero: 100 000 of stock before anything was sold.
    expect(planDayClose(ledger({ bar: line([[1, -100_000], [2, 250_000]]) }), DEC(2)).bar).toBe(150_000);
    // 400 000 of the 500 000 was already spent on the 7th.
    const cash = line([[5, 500_000], [7, -400_000], [8, 50_000]]);
    expect(planDayClose(ledger({ cash }), DEC(5)).gameClub).toEqual({ cash: 100_000 });
    expect(planDayClose(ledger({ cash }), DEC(8))).toMatchObject({ gameClub: { cash: 50_000 }, openDays: [{ date: DEC(5), gameClub: 100_000 }], rest: NOTHING });
  });

  it('collects only what is left of the day after its own collections, and leaves the day be when money was taken by hand', () => {
    // An entry's one-tap collect took 150 000 of the 5th.
    expect(planDayClose(ledger({ cash: line([[4, 200_000], [5, 500_000, 0, 150_000]]) }), DEC(5))).toMatchObject({
      gameClub: { cash: 350_000 }, openDays: [{ date: DEC(4), gameClub: 200_000 }],
    });
    // Collect money took it: that is the 4th's money.
    expect(planDayClose(ledger({ cash: line([[4, 200_000], [5, 500_000, 150_000]]) }), DEC(5))).toMatchObject({
      gameClub: { cash: 500_000 }, openDays: [{ date: DEC(4), gameClub: 50_000 }],
    });
  });

  it('collects all of a day after older money was taken by hand that day (review case A)', () => {
    const cash = line([[10, 700_000], [11, 600_000, 700_000]]);
    expect(planDayClose(ledger({ cash }), DEC(11))).toEqual({ gameClub: { cash: 600_000 }, bar: 0, openDays: [], rest: NOTHING });
    const closed = line([[10, 700_000], [11, 600_000, 700_000, 600_000]]);
    expect(planDayClose(ledger({ cash: closed }, [11]), DEC(10)).gameClub).toEqual({});
  });

  it('takes the carried bar money first for a sum collected by hand (review case B)', () => {
    // The 10th closed (500 000), the carried 9 190 000 taken by hand that day; the 9th's 800 000 is still its own.
    const bar = line([[9, 800_000], [10, 500_000, 9_190_000, 500_000]], 9_190_000);
    expect(planDayClose(ledger({ bar }, [10], 9_190_000), DEC(9)).bar).toBe(800_000);
    // Taken before that day's sales are counted (B2): the count then adds money of the day.
    expect(planDayClose(ledger({ bar: line([[10, 0, 9_190_000]], 9_190_000) }, [], 9_190_000), DEC(10)).bar).toBe(0);
    expect(planDayClose(ledger({ bar: line([[10, 500_000, 9_190_000]], 9_190_000) }, [], 9_190_000), DEC(10)).bar).toBe(500_000);
  });

  it('leaves the bar money carried over from November in the till, named as the rest', () => {
    const bar = line([[1, 100_000], [2, 80_000]], 500_000);
    expect(planDayClose(ledger({ bar }, [], 500_000), DEC(2))).toEqual({
      gameClub: {}, bar: 80_000, openDays: [{ date: DEC(1), gameClub: 0, bar: 100_000 }], rest: { gameClub: 0, bar: 500_000 },
    });
  });

  it('has nothing of the bar before 1 December 2026', () => {
    const plan = planDayClose({ ...ledger({ bar: line([[1, 100_000]], 500_000) }), lines: {
      ...ledger({}).lines, bar: line([[1, 100_000]], 500_000), cash: [{ day: '2026-11-30', net: 70_000, collected: 0, collectedOwn: 0, balance: 70_000 }],
    } }, '2026-11-30');
    expect(plan).toEqual({ gameClub: { cash: 70_000 }, bar: 0, openDays: [], rest: NOTHING });
  });

  it('names a closed day\'s leftover as the rest, never as an open day', () => {
    expect(planDayClose(ledger({ cash: line([[1, 90_000], [2, 40_000]]) }, [1]), DEC(2))).toEqual({
      gameClub: { cash: 40_000 }, bar: 0, openDays: [], rest: { gameClub: 90_000, bar: 0 },
    });
  });

  it('collects whole sums, and the noise of adding fractions costs no sum', () => {
    expect(planDayClose(ledger({ bar: line([[1, 100.7], [2, 200.7]]) }), DEC(2))).toMatchObject({ bar: 200, openDays: [{ bar: 100 }], rest: { bar: 1 } });
    expect(planDayClose(ledger({ bar: line([[1, 0.6]]) }), DEC(1)).bar).toBe(0);
    // 4.35 - 1.35 is a hair below 3 in floating point.
    expect(planDayClose(ledger({ bar: [{ day: DEC(1), net: 4.35, collected: 1.35, collectedOwn: 1.35, balance: 3 }] }), DEC(1)).bar).toBe(3);
  });

  it('never promises more than the till holds, and every order of closing collects the same in all', () => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    for (let round = 0; round < 200; round += 1) {
      const carried = random(400);
      let held = carried;
      const flows = Array.from({ length: 6 }, (_, index): Flow => {
        const net = Math.max(-held, random(900) - 250);
        const byHand = random(3) === 0 ? random(held + net + 1) : 0;
        const own = random(3) === 0 ? random(held + net - byHand + 1) : 0;
        held += net - byHand - own;
        return [index + 1, net, byHand, own];
      });
      const state = ledger({ bar: line(flows, carried) }, [1, 2, 3, 4, 5, 6].filter(() => random(4) === 0), carried);
      for (let day = 1; day <= 6; day += 1) {
        const plan = planDayClose(state, DEC(day));
        const till = Math.max(0, Math.min(...state.lines.bar.filter((row) => row.day >= DEC(day)).map((row) => row.balance)));
        const own = plan.bar;
        expect(own).toBeLessThanOrEqual(Math.max(0, flows[day - 1][1]));
        expect(own + plan.openDays.reduce((sum, open) => sum + open.bar, 0) + plan.rest.bar, `round ${round} day ${day}`).toBe(till);
      }
    }
  });
});

describe('uncollectedByDay', () => {
  const left = (flows: Flow[]) => [...uncollectedByDay(line(flows)).values()];

  it('pays off the day itself first for a day\'s own collection, then what is over the oldest days', () => {
    expect(left([[1, 300], [2, 300], [3, 300, 0, 300]])).toEqual([300, 300, 0]);
    expect(left([[1, 300], [2, 300], [3, 300, 0, 700]])).toEqual([0, 200, 0]);
    expect(left([[1, 300], [2, -50, 0, 100], [3, 300]])).toEqual([200, 0, 300]);
  });

  it('pays off the oldest days first for a collection by hand, its own day last', () => {
    expect(left([[1, 300], [2, 300], [3, 300, 300]])).toEqual([0, 300, 300]);
    expect(left([[1, 300], [2, 300], [3, 300, 700]])).toEqual([0, 0, 200]);
    // A sweep of the whole till covers every day.
    expect(left([[1, 300], [2, 300], [3, 300, 900]])).toEqual([0, 0, 0]);
  });

  it('counts the days\' own collections before the ones by hand, on one day and across days', () => {
    // 200 by hand on the 2nd, whose own 300 was closed: the 1st pays.
    expect(left([[1, 300], [2, 300, 200, 300]])).toEqual([100, 0]);
    // By hand on the 2nd, before the 1st was closed: nothing of the 1st is left for it to take.
    expect(left([[1, 300, 0, 300], [2, 300, 200]])).toEqual([0, 100]);
  });

  it('never makes a later day pay', () => {
    expect(left([[1, 100, 400], [2, 300]])).toEqual([0, 300]);
    expect(left([[1, 100, 0, 400], [2, 300]])).toEqual([0, 300]);
  });

  it('takes money that is no day\'s own first, by hand only', () => {
    const due = (flows: Flow[]) => [...uncollectedByDay(line(flows, 500), 500).values()];
    expect(due([[1, 300], [2, 300, 400], [3, 300, 200]])).toEqual([200, 300, 300]);
    expect(due([[1, 300], [2, 300, 0, 300]])).toEqual([300, 0]);
    // Exactly the day's own sum by hand (what the Collect money form offers) is that day's, so its close takes nothing more.
    expect(due([[1, 300], [2, 400, 400]])).toEqual([300, 0]);
    expect(planDayClose(ledger({ bar: line([[1, 300], [2, 400, 400]], 500) }, [], 500), DEC(2))).toMatchObject({
      bar: 0, openDays: [{ date: DEC(1), gameClub: 0, bar: 300 }], rest: { gameClub: 0, bar: 500 },
    });
  });
});

describe('parseDayCloseLedger', () => {
  const lines = { cash: [{ day: DEC(2), net: 5, collected: 3, collected_own: 2, balance: '12' }, { day: DEC(1), net: 10, collected: 0, collected_own: 0, balance: 10 }], terminal: [], card: [], playstation: [], bar: [] };
  const reply = { lines, carried: 40, closed: [DEC(1)], requests: { game_club: ['a'], bar: [] } };

  it('reads the reply, days oldest first', () => {
    expect(parseDayCloseLedger(reply)).toEqual({ ...ledger({ cash: line([[1, 10], [2, 5, 1, 2]]) }, [1], 40), requests: { gameClub: ['a'], bar: [] } });
  });

  it('is null for a reply with a part missing or unreadable, so nothing is guessed', () => {
    for (const broken of [
      null, {}, { ...reply, closed: undefined }, { ...reply, carried: undefined }, { ...reply, requests: {} }, { ...reply, lines: { ...lines, bar: undefined } },
      { ...reply, lines: { ...lines, cash: [{ day: DEC(1), net: 1, collected: 0, collected_own: 0 }] } }, { ...reply, lines: { ...lines, cash: [{ day: DEC(1), net: 1, collected: 0, balance: 1 }] } }, { ...reply, lines: { ...lines, cash: [null] } },
    ]) expect(parseDayCloseLedger(broken)).toBeNull();
  });
});

describe('collectionBehindRefusal', () => {
  const income = (day: number, cash: number, extra = {}) => ({ date: DEC(day), cash_income: cash, ...extra });

  it('names the close that took an earlier open day\'s money', () => {
    // What happened in Algoritm: the 20th was closed with the 18th and the 19th still open.
    const terminal = line([[18, 2_000_000], [19, 1_555_000], [20, 2_000_000, 5_555_000]]);
    const entry = { date: DEC(19), terminal_income: 1_000_000, qr_income: 555_000 };
    expect(collectionBehindRefusal(ledger({ terminal }), entry, { ...entry, terminal_income: 900_000 })).toBe(DEC(20));
    expect(collectionBehindRefusal(ledger({ terminal }), entry, { ...entry, qr_income: 0 })).toBe(DEC(20));
    expect(collectionBehindRefusal(ledger({ terminal }), entry, null)).toBe(DEC(20));
  });

  it('names the latest collection that covers the whole shortfall', () => {
    const cash = line([[1, 500, 100], [2, 0, 300], [3, 0, 50], [4, 0, 50]]);
    expect(collectionBehindRefusal(ledger({ cash }), income(1, 500), income(1, 200))).toBe(DEC(2));
    // Short from the first day on: a later collection is not what stands in the way.
    expect(collectionBehindRefusal(ledger({ cash }), income(1, 500), income(1, 450))).toBe(DEC(4));
  });

  it('names none when the money was spent, or when no single collection explains it', () => {
    expect(collectionBehindRefusal(ledger({ cash: line([[1, 500], [2, -500]]) }), income(1, 500), null)).toBeNull();
    expect(collectionBehindRefusal(ledger({ cash: line([[1, 500, 100], [2, -400]]) }), income(1, 500), null)).toBeNull();
    expect(collectionBehindRefusal(ledger({ cash: line([[1, 500]]) }), income(1, 500), null)).toBeNull();
    expect(collectionBehindRefusal(ledger({}), income(1, 500), null)).toBeNull();
  });

  it('follows income moved to a later day of the month, and to another month', () => {
    const cash = line([[1, 500], [2, 0, 500], [5, 100]]);
    expect(collectionBehindRefusal(ledger({ cash }), income(1, 500), income(5, 500))).toBe(DEC(2));
    expect(collectionBehindRefusal(ledger({ cash }), income(1, 500), { date: '2027-01-02', cash_income: 500 })).toBe(DEC(2));
    // Moved no later than the collection it still covers it.
    expect(collectionBehindRefusal(ledger({ cash }), income(1, 500), income(2, 500))).toBeNull();
  });
});
