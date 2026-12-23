import { describe, expect, it } from 'vitest';
import {
  BAR_COLLECTED_START,
  adminHolds,
  collectedHeldNow,
  collectedMoneyHeld,
  collectedMovesHeldOn,
  collectedMovesWithin,
  collectedOutOfTill,
  collectedOutOfTillOn,
  isBarMove,
  moneyStillHeldByMethod,
  summarizeCollectedMoneyThrough,
  whereaboutsDay,
  type CollectedMethod,
  type CollectedMoneyMove,
  type MoneyWhereabouts,
} from './collectedMoney';
import { moneyLeftByMethod, type MoneyReport } from './moneyReport';
import {
  buildCollectedView,
  buildMoneyWhereabouts,
  buildPeriodMoneyWhereabouts,
  periodCollectedMoney,
  type TillBalanceRows,
} from './moneyWhereaboutsView';

/**
 * Golden test for collected money held and the till moving into one use case
 * (docs/plans/unified-repositories-use-cases.md, slice 4b). Each oracle below
 * is the code a surface ran itself on 13 December 2026 (HEAD 38abd0e), copied
 * verbatim with its variable names bound to the inputs: the view must give
 * every one of them, to the last bit.
 */

type Range = { from: string; to: string };
type Left = Record<CollectedMethod, number>;

// --- The oracles: verbatim copies of the old surface code. ---

/** ReportsPage.tsx `moneyWhereabouts` (with the `balanceDay` above it). */
function oldReports(range: Range, businessToday: string, paymentCardData: MoneyReport['paymentMethods'], reportRows: {
  collectedMoves: CollectedMoneyMove[];
  tillBalance: { methods: MoneyReport['paymentMethods']; collectedMoves: CollectedMoneyMove[] } | null;
  barTill: { now: number | null; onBalanceDay: number | null };
}) {
  const balanceDay = whereaboutsDay(range, businessToday);
  const balanceMoves = reportRows.tillBalance?.collectedMoves ?? reportRows.collectedMoves;
  const collected = collectedHeldNow(balanceMoves, balanceDay);
  // Money left is before owner withdrawals: what the owner took from collected money (218) is in it, not in the till.
  const kassa = moneyStillHeldByMethod(moneyLeftByMethod(reportRows.tillBalance?.methods ?? paymentCardData), collectedOutOfTillOn(balanceMoves, balanceDay));
  return {
    kassa: adminHolds(kassa.total, reportRows.barTill.onBalanceDay),
    kassaByMethod: kassa,
    collected: collected.total,
    collectedByMethod: collected,
  };
}

/** ReportsPage.tsx: the period's own collected money per method (the method breakdown). */
function oldReportsPeriod(reportRows: { collectedMoves: CollectedMoneyMove[] }, range: Range) {
  const periodCollectedMoves = collectedMovesWithin(reportRows.collectedMoves, range);
  const collectedByMethod = collectedOutOfTill(periodCollectedMoves);
  const collectedHeldByMethod = collectedMoneyHeld(periodCollectedMoves);
  return { collectedByMethod, collectedHeldByMethod };
}

/** collectedMoney.ts `summarizeMoneyWhereabouts`, as dailyFinanceReport.ts called it, and its `tillHeld`. */
function oldTelegram(rows: { collectedMoves: CollectedMoneyMove[]; reserveHoldings: { sums: number; usd: number } }, monthMoney: { byMethod: Left }) {
  function summarizeMoneyWhereabouts(input: {
    left: Readonly<Record<CollectedMethod, number>>;
    collectedMoves: readonly CollectedMoneyMove[];
    reserve: { sums: number; usd: number };
  }): MoneyWhereabouts {
    const collected = collectedMoneyHeld(input.collectedMoves);
    // What the owner took from collected money (218) left money left as it was: it is not in the till.
    const kassa = moneyStillHeldByMethod(input.left, collectedOutOfTill(input.collectedMoves)).total;
    return {
      kassa,
      collected: collected.total,
      reserveSums: input.reserve.sums,
      reserveUsd: input.reserve.usd,
      totalSums: kassa + collected.total + input.reserve.sums,
    };
  }
  return {
    moneyWhereabouts: summarizeMoneyWhereabouts({ left: monthMoney.byMethod, collectedMoves: rows.collectedMoves, reserve: rows.reserveHoldings }),
    tillHeld: moneyStillHeldByMethod(monthMoney.byMethod, collectedOutOfTill(rows.collectedMoves)),
  };
}

/** CollectedPage.tsx: its summary, held card and bar column. */
function oldCollectedPage(rows: { moves: CollectedMoneyMove[] }, range: Range, businessToday: string) {
  const summary = summarizeCollectedMoneyThrough(rows.moves, { from: range.from, to: range.to });
  const endsToday = range.to >= businessToday;
  const heldOn = endsToday ? businessToday : range.to;
  const heldNow = collectedHeldNow(rows.moves, heldOn);
  const showBar = rows.moves.some(isBarMove);
  return { summary, endsToday, heldOn, heldNow, showBar };
}

// --- Inputs to compare on. ---

/** A small seeded generator, so a failure names the inputs that broke and repeats. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (max: number) => Math.floor(next() * (max + 1));
  const pick = <T,>(items: readonly T[]): T => items[int(items.length - 1)];
  return { next, int, pick };
}

/** Days from June to December 2026: before and after the bar's start (1 December), the 1st and last day of months among them. */
const DAYS = [
  '2026-06-15', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-20', '2026-08-31', '2026-09-01', '2026-09-14',
  '2026-10-01', '2026-10-02', '2026-10-17', '2026-10-31', '2026-11-01', '2026-11-12', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-07', '2026-12-13',
];
const METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;

/** Moves as the repository returns them: every kind on every line, the bar's from its first collected day (1 December, 230), some at fractional amounts. */
function generatedMoves(seed: number): CollectedMoneyMove[] {
  const g = generator(seed);
  const amount = () => (g.int(4) === 0 ? g.int(900_000) + 0.5 : g.int(900) * 1_000);
  return Array.from({ length: g.int(24) }, (_, i) => {
    const kind = g.pick(['collect', 'collect', 'expense', 'reserve', 'withdrawal'] as const);
    const bar = g.int(4) === 0;
    const date = bar ? g.pick(DAYS.filter((day) => day >= BAR_COLLECTED_START)) : g.pick(DAYS);
    return {
      kind,
      // One save collects several methods under one request id.
      id: kind === 'collect' ? `c${g.int(6)}` : `${kind}${i}`,
      date,
      method: bar ? 'bar' : g.pick(METHODS),
      amount: kind === 'collect' ? amount() : -amount(),
      comment: null,
      createdBy: g.pick(['u1', 'u2', null]),
      createdAt: `${date}T${String(8 + g.int(12)).padStart(2, '0')}:00:00Z`,
    };
  });
}

function generatedLeft(seed: number): Left {
  const g = generator(seed * 7919);
  const value = () => (g.int(5) === 0 ? -g.int(500) * 1_000 : g.int(9_000) * 1_000 + (g.int(3) === 0 ? 0.25 : 0));
  return { cash: value(), terminal: value(), card: value(), playstation: value() };
}

/** Report method cards as `moneyLeftByMethod` reads them: only `left`. */
const paymentMethods = (left: Left) => Object.fromEntries(METHODS.map((method) => [method, { left: left[method] }])) as unknown as MoneyReport['paymentMethods'];

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
const TODAY = '2026-12-13';
/** Reports and Collected page periods: a whole month, one reaching today, a mid-month span, one day, one across months. */
const PERIODS: Range[] = [
  { from: '2026-11-01', to: '2026-11-30' },
  { from: '2026-12-01', to: '2026-12-31' },
  { from: '2026-11-10', to: TODAY },
  { from: '2026-10-02', to: '2026-10-17' },
  { from: '2026-07-20', to: '2026-07-20' },
  { from: '2026-09-14', to: '2026-11-12' },
];
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

describe('golden: the money whereabouts view returns what each surface computed', () => {
  it.each(PERIODS)('Reports\' "Where the money is" for $from - $to, on 300 generated inputs', (range) => {
    for (const seed of SEEDS) {
      const g = generator(seed * 31);
      const moves = generatedMoves(seed);
      const tillBalance = g.int(1) === 0 ? null : { methods: paymentMethods(generatedLeft(seed + 1)), collectedMoves: generatedMoves(seed + 1000) };
      const barNow = g.pick([null, 0, 1_250_000, 33_000.5]);
      const barTill = { now: barNow, onBalanceDay: whereaboutsDay(range, TODAY) === TODAY ? barNow : null };
      const periodMethods = paymentMethods(generatedLeft(seed));
      const old = oldReports(range, TODAY, periodMethods, { collectedMoves: moves, tillBalance, barTill });
      const view = buildPeriodMoneyWhereabouts({
        period: range,
        businessToday: TODAY,
        periodMethods,
        periodCollectedMoves: moves,
        tillBalance,
        barTillOnDay: barTill.onBalanceDay,
        barCollectedOnDay: barTill.onBalanceDay === null ? null : 777_000,
      });
      const context = `seed ${seed}`;
      expect(view.till, context).toStrictEqual(old.kassa);
      expect(view.tillByMethod, context).toStrictEqual(old.kassaByMethod);
      expect(Object.is(view.collected, old.collected), context).toBe(true);
      expect(view.collectedByMethod, context).toStrictEqual(old.collectedByMethod);
      // Collected bar money stands beside the total and moves no other figure.
      expect(view.barCollected, context).toBe(barTill.onBalanceDay === null ? null : 777_000);
      expect(view.day, context).toBe(whereaboutsDay(range, TODAY));
      expect(view.summary, context).toBeNull();

      const period = periodCollectedMoney(moves, range);
      const oldPeriod = oldReportsPeriod({ collectedMoves: moves }, range);
      expect(period.outOfTill, context).toStrictEqual(oldPeriod.collectedByMethod);
      expect(period.held, context).toStrictEqual(oldPeriod.collectedHeldByMethod);
    }
  });

  it.each(['2026-07-01', '2026-07-20', '2026-10-31', '2026-11-30', TODAY])('the Telegram report\'s whereabouts and till per method on %s', (businessDate) => {
    for (const seed of SEEDS) {
      // The report reads the month's moves alone: from its 1st through the report date.
      const collectedMoves = generatedMoves(seed).filter((move) => move.date >= monthStart(businessDate) && move.date <= businessDate);
      const reserveHoldings = { sums: generator(seed).int(5_000) * 1_000 + 0.5, usd: generator(seed).int(300) };
      const monthMoney = { byMethod: generatedLeft(seed) };
      const old = oldTelegram({ collectedMoves, reserveHoldings }, monthMoney);
      const view = buildMoneyWhereabouts({ day: businessDate, left: monthMoney.byMethod, collectedMoves, reserve: reserveHoldings });
      const context = `seed ${seed}`;
      expect(view.summary, context).toStrictEqual(old.moneyWhereabouts);
      expect(Object.is(view.summary!.totalSums, old.moneyWhereabouts.totalSums), context).toBe(true);
      expect(view.tillByMethod, context).toStrictEqual(old.tillHeld);
    }
  });

  it.each(PERIODS)('the Collected page for $from - $to, on 300 generated inputs', (range) => {
    for (const seed of SEEDS) {
      const moves = generatedMoves(seed);
      expect(buildCollectedView(moves, { range, businessToday: TODAY }), `seed ${seed}`).toStrictEqual(oldCollectedPage({ moves }, range, TODAY));
    }
  });
});

describe('one figure, whatever window the moves were read with', () => {
  it('Reports, the Collected page and Telegram hold the same collected money and till on a day, each from its own read', () => {
    for (const seed of SEEDS) {
      const day = '2026-11-30';
      const all = generatedMoves(seed).filter((move) => move.date <= day);
      const left = generatedLeft(seed);
      // Reports' till balance: the 1st of the month through the day. The Collected page: from the bar's start. Telegram: the month.
      const reports = buildMoneyWhereabouts({ day, left, collectedMoves: all.filter((move) => move.date >= monthStart(day)) });
      const collectedPage = buildCollectedView(all, { range: { from: '2026-11-01', to: day }, businessToday: day });
      const telegram = buildMoneyWhereabouts({ day, left, collectedMoves: all.filter((move) => move.date >= monthStart(day)), reserve: { sums: 0, usd: 0 } });
      const everything = buildMoneyWhereabouts({ day, left, collectedMoves: all });
      const context = `seed ${seed}`;
      expect(collectedPage.heldNow.total, context).toBe(reports.collected);
      expect(telegram.summary!.collected, context).toBe(reports.collected);
      expect(telegram.summary!.kassa, context).toBe(reports.till.gameClub);
      expect(everything.tillByMethod, context).toStrictEqual(reports.tillByMethod);
      // The bar's held figure needs moves from its start: the Collected page's read has them.
      expect(everything.collectedByMethod.bar, context).toBe(collectedPage.heldNow.bar);
      expect(everything.collectedByMethod.bar, context).toBe(collectedHeldNow(collectedMovesHeldOn(all, day), day).bar);
    }
  });

  it('adds the bar till to "With the admin" only when it is known, and the reserve only to the summary', () => {
    const left = { cash: 1_000_000, terminal: 0, card: 0, playstation: 0 };
    const moves: CollectedMoneyMove[] = [
      { kind: 'collect', id: 'c1', date: '2026-11-10', method: 'cash', amount: 600_000, comment: null, createdBy: null, createdAt: '2026-11-10T09:00:00Z' },
      { kind: 'withdrawal', id: 'w1', date: '2026-11-11', method: 'cash', amount: -100_000, comment: null, createdBy: null, createdAt: '2026-11-11T09:00:00Z' },
    ];
    const withBar = buildMoneyWhereabouts({ day: '2026-11-30', left, collectedMoves: moves, barTill: 250_000 });
    // What the owner took home is out of the till and out of collected money: money left is before owner withdrawals.
    expect(withBar.till).toEqual({ gameClub: 400_000, bar: 250_000, total: 650_000 });
    expect(withBar.collected).toBe(500_000);
    expect(withBar.summary).toBeNull();
    const withReserve = buildMoneyWhereabouts({ day: '2026-11-30', left, collectedMoves: moves, reserve: { sums: 2_000_000, usd: 40 } });
    expect(withReserve.till).toEqual({ gameClub: 400_000, bar: null, total: 400_000 });
    expect(withReserve.summary).toEqual({ kassa: 400_000, collected: 500_000, reserveSums: 2_000_000, reserveUsd: 40, totalSums: 2_900_000 });
  });

  it('reads the till balance\'s own method cards and moves over the period\'s when they are given', () => {
    const left = (cash: number) => paymentMethods({ cash, terminal: 0, card: 0, playstation: 0 });
    const tillBalance: TillBalanceRows = { methods: left(900_000), collectedMoves: [] };
    const view = buildPeriodMoneyWhereabouts({
      period: { from: '2026-11-15', to: '2026-11-20' },
      businessToday: TODAY,
      periodMethods: left(100_000),
      periodCollectedMoves: [{ kind: 'collect', id: 'c', date: '2026-11-16', method: 'cash', amount: 50_000, comment: null, createdBy: null, createdAt: '' }],
      tillBalance,
      barTillOnDay: null,
      barCollectedOnDay: null,
    });
    expect(view).toMatchObject({ barCollected: null, day: '2026-11-20', collected: 0, till: { gameClub: 900_000, bar: null, total: 900_000 } });
  });
});
