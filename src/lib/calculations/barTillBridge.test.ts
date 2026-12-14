import { describe, expect, it } from 'vitest';
import { buildBarSummary, type BarSummary } from './barSummary';
import {
  barSummaryInTill,
  buildBarTillBridge,
  foldOwnerWithdrawals,
  type BarTillBridgeInput,
  type BarTillBridgeLine,
  type BarTillBridgeMove,
} from './barTillBridge';
import type { BarTillFlows } from './barTillBreakdown';
import type { ReserveMove } from './reserveMoves';

/**
 * From the period's bar left to the till now (docs/plans/one-bar-use-case.md,
 * slice 3). The generated test builds one club's ledgers, reads them the way
 * each side does (the period rule through `buildBarSummary` over the rows the
 * report snapshot gives, the till through a model of migrations 204, 205, 217
 * and 219), and holds the bridge to the till to the tiyin.
 */

// ---- A model of the two reads -----------------------------------------------------------------

const TILL_START = '2026-07-01';
const PURCHASES_FROM = '2026-07-02';
const WITHDRAWALS_BEFORE = '2026-12-04';

interface Ledgers {
  counts: { date: string; bar_income: number; bar_cost: number }[];
  purchases: { date: string; quantity: number; cost_price: number; fromCollected: boolean }[];
  expenses: { date: string; amount: number; payment_source: string | null; paid_from_reserve: boolean; payment_method: string | null; fromCollected: boolean }[];
  /** Owner reserve entries, dated by both reads on their entry date (get_reserve_moves since 162, the till since 204). */
  reserve: { entryDate: string; kind: 'deposit' | 'return'; amount: number; source: 'bar' | 'game_club'; fromCollected: boolean }[];
  /** Owner bar withdrawals, on the business day they were recorded. */
  withdrawals: { day: string; amount: number }[];
  collections: { date: string; amount: number }[];
}

const cost = (row: { quantity: number; cost_price: number }) => row.quantity * row.cost_price;
const sum = <T,>(rows: readonly T[], amount: (row: T) => number) => rows.reduce((total, row) => total + amount(row), 0);
const signed = (entry: Ledgers['reserve'][number]) => (entry.kind === 'deposit' ? entry.amount : -entry.amount);
const countedThrough = (ledgers: Ledgers) =>
  ledgers.counts.filter((row) => row.bar_income > 0).reduce<string | null>((last, row) => (!last || row.date > last ? row.date : last), null);

/** The period as the report snapshot and get_reserve_moves give it, through the one bar function. */
function periodSummary(ledgers: Ledgers, from: string, to: string, onOrAfter = ''): BarSummary {
  const inside = (date: string) => date >= from && date <= to && date >= onOrAfter;
  const reserveMoves: ReserveMove[] = ledgers.reserve
    .filter((entry) => inside(entry.entryDate))
    .map((entry) => ({ date: entry.entryDate, source: entry.source, method: null, amount: signed(entry) }));
  return buildBarSummary({
    stockRows: ledgers.counts.filter((row) => inside(row.date)),
    purchaseRows: ledgers.purchases.filter((row) => inside(row.date)),
    // The snapshot's expense rows carry no collected mark: the period rule does not read it.
    expenseRows: ledgers.expenses.filter((row) => inside(row.date)).map((row) => {
      const copy: Partial<typeof row> = { ...row };
      delete copy.fromCollected;
      return copy as Omit<typeof row, 'fromCollected'>;
    }),
    reserveMoves,
  });
}

/** The till's flow rows, each on its day (method_daily_balances' bar till, 219). */
function tillRows(ledgers: Ledgers): { date: string; amount: number }[] {
  return [
    ...ledgers.counts.filter((row) => row.date >= TILL_START).map((row) => ({ date: row.date, amount: row.bar_income })),
    ...ledgers.purchases.filter((row) => row.date >= PURCHASES_FROM && !row.fromCollected).map((row) => ({ date: row.date, amount: -cost(row) })),
    ...ledgers.expenses
      .filter((row) => row.date >= TILL_START && row.payment_source === 'bar' && !row.paid_from_reserve && row.payment_method !== 'usd' && !row.fromCollected)
      .map((row) => ({ date: row.date, amount: -row.amount })),
    ...ledgers.reserve
      .filter((entry) => entry.source === 'bar' && entry.entryDate >= TILL_START && !entry.fromCollected)
      .map((entry) => ({ date: entry.entryDate, amount: -signed(entry) })),
    ...ledgers.withdrawals.filter((row) => row.day >= TILL_START && row.day < WITHDRAWALS_BEFORE).map((row) => ({ date: row.day, amount: -row.amount })),
    ...ledgers.collections.filter((row) => row.date >= TILL_START).map((row) => ({ date: row.date, amount: -row.amount })),
  ];
}

/** get_bar_till_breakdown(club, through) (217, 219). */
function flowsThrough(ledgers: Ledgers, through: string): BarTillFlows {
  const counted = countedThrough(ledgers);
  const tillPurchases = ledgers.purchases.filter((row) => row.date >= PURCHASES_FROM && row.date <= through && !row.fromCollected);
  return {
    sales: sum(ledgers.counts.filter((row) => row.date >= TILL_START && row.date <= through), (row) => row.bar_income),
    purchases: sum(tillPurchases, cost),
    purchasesUncounted: sum(tillPurchases.filter((row) => counted !== null && row.date > counted), cost),
    expenses: sum(
      ledgers.expenses.filter((row) => row.date >= TILL_START && row.date <= through && row.payment_source === 'bar'
        && !row.paid_from_reserve && row.payment_method !== 'usd' && !row.fromCollected),
      (row) => row.amount,
    ),
    reserve: sum(ledgers.reserve.filter((entry) => entry.source === 'bar' && entry.entryDate >= TILL_START && entry.entryDate <= through && !entry.fromCollected), signed),
    withdrawals: sum(ledgers.withdrawals.filter((row) => row.day >= TILL_START && row.day <= through && row.day < WITHDRAWALS_BEFORE), (row) => row.amount),
    collected: sum(ledgers.collections.filter((row) => row.date >= TILL_START && row.date <= through), (row) => row.amount),
    countedThrough: counted,
  };
}

/**
 * get_collection_balances(club, today).bar.till: the running balance with the
 * stock bought after the last counted day added back (205), what it holds on
 * today capped by every later day, floored at zero and to whole sums (169, 201).
 */
function tillOn(ledgers: Ledgers, today: string): number {
  const counted = countedThrough(ledgers);
  const rows = tillRows(ledgers);
  const days = [...new Set(rows.map((row) => row.date))].sort();
  const uncounted = ledgers.purchases.filter((row) => !row.fromCollected && row.date >= PURCHASES_FROM && counted !== null && row.date > counted);
  const capped = (day: string) => sum(rows.filter((row) => row.date <= day), (row) => row.amount)
    + sum(uncounted.filter((row) => row.date <= day), cost);
  const onDay = [...days].reverse().find((day) => day <= today);
  const held = onDay ? capped(onDay) : 0;
  const later = days.filter((day) => day >= today).map(capped);
  return Math.floor(Math.max(0, Math.min(held, ...later)));
}

/** get_collected_money_moves(club, from, to) (218), with some Game Club moves the bridge must not read. */
function movesIn(ledgers: Ledgers, from: string, to: string): BarTillBridgeMove[] {
  const inside = (date: string) => date >= from && date <= to;
  return [
    ...ledgers.collections.filter((row) => inside(row.date)).map((row) => ({ kind: 'collect' as const, method: 'bar' as const, date: row.date, amount: row.amount })),
    ...ledgers.expenses.filter((row) => row.fromCollected && inside(row.date)).map((row) => ({ kind: 'expense' as const, method: 'bar' as const, date: row.date, amount: -row.amount })),
    ...ledgers.purchases.filter((row) => row.fromCollected && inside(row.date)).map((row) => ({ kind: 'expense' as const, method: 'bar' as const, date: row.date, amount: -cost(row) })),
    ...ledgers.reserve.filter((entry) => entry.fromCollected && entry.source === 'bar' && inside(entry.entryDate))
      .map((entry) => ({ kind: 'reserve' as const, method: 'bar' as const, date: entry.entryDate, amount: -entry.amount })),
    { kind: 'expense', method: 'cash', date: from, amount: -77_000 },
    { kind: 'reserve', method: 'cash', date: from, amount: -55_000 },
  ];
}

function bridgeFor(ledgers: Ledgers, from: string, to: string, today: string, tillNow = tillOn(ledgers, today)) {
  const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const input: BarTillBridgeInput = {
    from,
    to,
    today,
    period: periodSummary(ledgers, from, to),
    inTill: from < TILL_START ? periodSummary(ledgers, from, to, TILL_START) : undefined,
    before: dayBefore >= TILL_START ? flowsThrough(ledgers, dayBefore) : null,
    end: flowsThrough(ledgers, to),
    now: flowsThrough(ledgers, today),
    collectedMoves: movesIn(ledgers, from, to),
    tillNow,
  };
  return { input, lines: buildBarTillBridge(input) };
}

// ---- Generated ledgers ------------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const DAYS = ['2026-06-29', '2026-07-01', '2026-07-02', '2026-10-15', '2026-11-30', '2026-12-01', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-14', '2026-12-20'];
const TODAY = '2026-12-14';
const PERIODS = [
  ['2026-12-01', '2026-12-31'],
  ['2026-12-01', '2026-12-14'],
  ['2026-11-01', '2026-11-30'],
  ['2026-11-20', '2026-12-05'],
  ['2026-07-01', '2026-12-14'],
  ['2026-06-01', '2026-07-31'],
  ['2026-06-01', '2026-06-30'],
  ['2026-12-14', '2026-12-14'],
] as const;

function generate(seed: number): Ledgers {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const many = <T,>(make: () => T, most = 6) => Array.from({ length: Math.floor(next() * (most + 1)) }, make);
  const whole = () => Math.round(next() * 800) * 1000;
  const price = () => pick([2_333.33, 1_666.6667, 5_000, 12_500.5, 2_444.4433]);
  const collectedFrom = (date: string) => date >= PURCHASES_FROM;
  return {
    counts: many(() => ({ date: pick(DAYS), bar_income: pick([whole(), whole(), 0]), bar_cost: Math.round(next() * 30) * price() }), 8),
    purchases: many(() => {
      const date = pick(DAYS);
      return { date, quantity: 1 + Math.floor(next() * 40), cost_price: price(), fromCollected: collectedFrom(date) && next() < 0.3 };
    }),
    expenses: many(() => {
      const date = pick(DAYS);
      const source = pick(['bar', 'bar', 'game_club', null]);
      const reserve = next() < 0.25;
      const method = reserve ? 'cash' : pick(['cash', 'cash', 'usd', null]);
      // Only a bar expense in cash, not the reserve's, may be paid from collected bar money (201).
      const fromCollected = source === 'bar' && method === 'cash' && !reserve && collectedFrom(date) && next() < 0.4;
      return { date, amount: pick([whole(), 1_082_003, 12_345.67]), payment_source: source, paid_from_reserve: reserve, payment_method: method, fromCollected };
    }),
    reserve: many(() => {
      const entryDate = pick(DAYS);
      const kind = pick(['deposit', 'deposit', 'return'] as const);
      return {
        entryDate,
        kind,
        amount: pick([whole(), 123_456.78]),
        source: pick(['bar', 'bar', 'game_club'] as const),
        fromCollected: kind === 'deposit' && collectedFrom(entryDate) && next() < 0.3,
      };
    }, 4),
    withdrawals: many(() => ({ day: pick(DAYS), amount: whole() }), 3),
    collections: many(() => ({ date: pick(DAYS.filter(collectedFrom)), amount: whole() }), 4),
  };
}

const SEEDS = Array.from({ length: 400 }, (_, index) => index + 1);
const tiyin = (amount: number) => Math.round(amount * 100);
const total = (lines: readonly BarTillBridgeLine[]) => lines.reduce((sumSoFar, line) => sumSoFar + tiyin(line.amount), 0);
/** A line as it is shown, in whole sums (`formatNumber`). */
const shownSums = (amount: number) => Math.sign(amount) * Math.round(Math.abs(amount)) + 0;
const shownTotal = (lines: readonly BarTillBridgeLine[]) => lines.reduce((sumSoFar, line) => sumSoFar + shownSums(line.amount), 0);
const amountOf = (lines: readonly BarTillBridgeLine[], key: BarTillBridgeLine['key']) => lines.find((line) => line.key === key)?.amount ?? 0;
/** The lines that take what the ledgers leave: what was in the till before, what moved after the period, "other". */
const TAKERS = new Set<BarTillBridgeLine['key']>(['carriedIn', 'afterPeriod', 'other']);

// ---- Tests ------------------------------------------------------------------------------------

describe('buildBarTillBridge: generated ledgers', () => {
  it("starts at the period's bar left (after the carried-in till) and ends in the till now, the lines as shown adding up to it", () => {
    let unshownLeftovers = 0;
    for (const seed of SEEDS) {
      for (const [from, to] of PERIODS) {
        const ledgers = generate(seed);
        const { input, lines } = bridgeFor(ledgers, from, to, TODAY);
        const where = `seed ${seed}, ${from}..${to}`;
        expect(lines, where).not.toBeNull();
        const shown = lines!;
        expect(shown.at(-1), where).toEqual({ key: 'tillNow', amount: input.tillNow });
        const periodIndex = shown.findIndex((line) => line.key === 'periodLeft');
        expect(shown[periodIndex], where).toEqual({ key: 'periodLeft', amount: input.period.moneyLeft });
        expect(periodIndex === 0 || (periodIndex === 1 && shown[0].key === 'carriedIn'), where).toBe(true);
        // Zero lines are left out, except the two figures.
        expect(shown.filter((line) => line.key !== 'periodLeft' && line.key !== 'tillNow').every((line) => line.amount !== 0), where).toBe(true);
        const between = shown.slice(0, -1);
        if (shownTotal(between) !== input.tillNow) {
          // Only when no line can take a leftover under one sum, which is then not shown.
          expect(between.some((line) => TAKERS.has(line.key)), where).toBe(false);
          expect(Math.abs(total(between) - tiyin(input.tillNow)), where).toBeLessThan(112);
          unshownLeftovers += 1;
        }
      }
    }
    // Some periods have no line to take the till's whole sums; most add up as shown.
    expect(unshownLeftovers).toBeGreaterThan(0);
    expect(unshownLeftovers).toBeLessThan(SEEDS.length * PERIODS.length / 2);
  });

  it('names each difference by what it is, each ledger line equal to its ledger', () => {
    for (const seed of SEEDS) {
      const ledgers = generate(seed);
      for (const [from, to] of PERIODS) {
        const { lines } = bridgeFor(ledgers, from, to, TODAY);
        const where = `seed ${seed}, ${from}..${to}`;
        const inside = (date: string) => date >= from && date <= to && date >= TILL_START;
        const spentFromCollected = sum(ledgers.expenses.filter((row) => row.fromCollected && inside(row.date)), (row) => row.amount)
          + sum(ledgers.purchases.filter((row) => row.fromCollected && inside(row.date)), cost)
          + sum(ledgers.reserve.filter((entry) => entry.fromCollected && entry.source === 'bar' && inside(entry.entryDate)), (entry) => entry.amount);
        const collected = sum(ledgers.collections.filter((row) => inside(row.date)), (row) => row.amount);
        const withdrawn = sum(ledgers.withdrawals.filter((row) => inside(row.day) && row.day < WITHDRAWALS_BEFORE), (row) => row.amount);
        const uncounted = flowsThrough(ledgers, TODAY).purchasesUncounted;
        // To the tiyin: nothing rides on a ledger line.
        expect(Math.abs(amountOf(lines!, 'collectedPaid') - spentFromCollected), where).toBeLessThan(0.006);
        expect(Math.abs(amountOf(lines!, 'collected') + collected), where).toBeLessThan(0.006);
        expect(Math.abs(amountOf(lines!, 'withdrawals') + withdrawn), where).toBeLessThan(0.006);
        expect(Math.abs(amountOf(lines!, 'uncountedPurchases') - uncounted), where).toBeLessThan(0.006);
        // "Other" is one sum or more.
        const other = amountOf(lines!, 'other');
        if (other !== 0) expect(Math.abs(other), where).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('has nothing on "other" when the till is neither floored at zero nor capped by a later day', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const ledgers = generate(seed);
      const flows = flowsThrough(ledgers, TODAY);
      const sumToday = flows.sales - flows.purchases + flows.purchasesUncounted - flows.expenses - flows.reserve - flows.withdrawals - flows.collected;
      // No floor or cap: the till is its flows in whole sums.
      if (tillOn(ledgers, TODAY) !== Math.floor(sumToday) || sumToday < 0) continue;
      for (const [from, to] of PERIODS) {
        const { lines } = bridgeFor(ledgers, from, to, TODAY);
        expect(amountOf(lines!, 'other'), `seed ${seed}, ${from}..${to}`).toBe(0);
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('buildBarTillBridge: the lines', () => {
  const flows = (overrides: Partial<BarTillFlows> = {}): BarTillFlows => ({
    sales: 0, purchases: 0, purchasesUncounted: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0, countedThrough: null, ...overrides,
  });

  it("explains the owner's December: what was in the till before it, December's bar left, what was collected, the stock not counted yet", () => {
    // Sales 8 196 500, stock 6 606 638 bought from bar cash (1 000 000 of it today, after the last
    // counted day), nothing else: December's bar left 1 589 862.
    const period = buildBarSummary({
      stockRows: [{ bar_income: 8_196_500, bar_cost: 4_922_889 }],
      purchaseRows: [{ date: '2026-12-03', quantity: 1, cost_price: 5_606_638 }, { date: '2026-12-14', quantity: 1, cost_price: 1_000_000 }],
    });
    const before = flows({ sales: 30_000_000, purchases: 24_000_000, collected: 3_436_509, countedThrough: '2026-12-13' });
    const now = flows({
      sales: 38_196_500, purchases: 30_606_638, purchasesUncounted: 1_000_000, collected: 4_936_509, countedThrough: '2026-12-13',
    });
    const lines = buildBarTillBridge({
      from: '2026-12-01', to: '2026-12-31', today: '2026-12-14',
      period, before, end: now, now, collectedMoves: [{ kind: 'collect', method: 'bar', date: '2026-12-05', amount: 1_500_000 }],
      tillNow: 3_653_353,
    });
    expect(lines).toEqual([
      { key: 'carriedIn', amount: 2_563_491, date: '2026-12-01' },
      { key: 'periodLeft', amount: 1_589_862 },
      { key: 'uncountedPurchases', amount: 1_000_000, date: '2026-12-13' },
      { key: 'collected', amount: -1_500_000 },
      { key: 'tillNow', amount: 3_653_353 },
    ]);
  });

  // November: 1 000 000 sales, 300 000 stock of which 100 000 collected money paid, a 50 000 bar expense
  // collected money paid, 200 000 put into the reserve from the till and 70 000 from collected money,
  // both on their entry day; in December 300 000 collected.
  const november = buildBarSummary({
    stockRows: [{ bar_income: 1_000_000, bar_cost: 0 }],
    purchaseRows: [{ date: '2026-11-10', quantity: 1, cost_price: 200_000 }, { date: '2026-11-11', quantity: 1, cost_price: 100_000 }],
    expenseRows: [{ amount: 50_000, payment_source: 'bar', payment_method: 'cash' }],
    reserveMoves: [
      { date: '2026-11-20', source: 'bar', method: null, amount: 200_000 },
      { date: '2026-11-21', source: 'bar', method: null, amount: 70_000 },
    ],
  });
  const novemberMoves = [
    { kind: 'expense', method: 'bar', date: '2026-11-11', amount: -100_000 },
    { kind: 'expense', method: 'bar', date: '2026-11-12', amount: -50_000 },
    { kind: 'reserve', method: 'bar', date: '2026-11-21', amount: -70_000 },
    { kind: 'expense', method: 'cash', date: '2026-11-12', amount: -999 },
  ] as const;

  it('adds back what collected money paid, reserve deposits included, and what moved after the period', () => {
    expect(november.moneyLeft).toBe(380_000);
    const end = flows({ sales: 1_000_000, purchases: 200_000, reserve: 200_000, countedThrough: '2026-11-30' });
    const now = flows({ sales: 1_000_000, purchases: 200_000, reserve: 200_000, collected: 300_000, countedThrough: '2026-11-30' });
    const lines = buildBarTillBridge({
      from: '2026-11-01', to: '2026-11-30', today: '2026-12-14',
      period: november, before: flows(), end, now, collectedMoves: [...novemberMoves], tillNow: 300_000,
    });
    expect(lines).toEqual([
      { key: 'periodLeft', amount: 380_000 },
      { key: 'collectedPaid', amount: 220_000 },
      { key: 'afterPeriod', amount: -300_000, date: '2026-11-30' },
      { key: 'tillNow', amount: 300_000 },
    ]);
  });

  it('is not shown when the till dates a reserve move the period does not have', () => {
    // Both reads date a reserve move by its entry day (162, 204): a move only one of them saw is a disagreement, not a line.
    const end = flows({ sales: 1_000_000, purchases: 200_000, reserve: 150_000, countedThrough: '2026-11-30' });
    expect(buildBarTillBridge({
      from: '2026-11-01', to: '2026-11-30', today: '2026-12-14',
      period: november, before: flows(), end, now: end, collectedMoves: [...novemberMoves], tillNow: 350_000,
    })).toBeNull();
  });

  it('takes out entries dated after today in a period that runs past it, and the period before the till began', () => {
    // June and July: 100 000 of June sales the till never held; July sold 400 000, and a 50 000 purchase
    // is dated 20 July, after today (15 July).
    const rows = { stockRows: [{ bar_income: 100_000, bar_cost: 0 }, { bar_income: 400_000, bar_cost: 0 }], purchaseRows: [{ date: '2026-07-20', quantity: 1, cost_price: 50_000 }] };
    const period = buildBarSummary(rows);
    const inTill = buildBarSummary({ stockRows: [rows.stockRows[1]], purchaseRows: rows.purchaseRows });
    const now = flows({ sales: 400_000 });
    const end = flows({ sales: 400_000, purchases: 50_000 });
    const lines = buildBarTillBridge({
      from: '2026-06-01', to: '2026-07-31', today: '2026-07-15',
      period, inTill, before: null, end, now, collectedMoves: [], tillNow: 400_000,
    });
    expect(lines).toEqual([
      { key: 'periodLeft', amount: 450_000 },
      { key: 'beforeTillStart', amount: -100_000, date: '2026-07-01' },
      { key: 'datedAfterToday', amount: 50_000 },
      { key: 'tillNow', amount: 400_000 },
    ]);
  });

  describe('the till in whole sums', () => {
    // November's bar left 434 000.10 (30 x 2 333.33 of stock), 100 000 collected: the till keeps whole sums.
    const period = buildBarSummary({ stockRows: [{ bar_income: 504_000, bar_cost: 0 }], purchaseRows: [{ date: '2026-11-03', quantity: 30, cost_price: 2_333.33 }] });
    const november = { from: '2026-11-01', to: '2026-11-30', period, collectedMoves: [] };

    it('keeps the ledger lines exact and puts what is under one sum on what was in the till before', () => {
      expect(period.moneyLeft).toBe(434_000.1);
      const before = flows({ sales: 200_000 });
      const now = flows({ sales: 704_000, purchases: 69_999.9, collected: 100_000 });
      const lines = buildBarTillBridge({ ...november, today: '2026-11-30', before, end: now, now, tillNow: 534_000 });
      expect(lines).toEqual([
        { key: 'carriedIn', amount: 199_999.9, date: '2026-11-01' },
        { key: 'periodLeft', amount: 434_000.1 },
        { key: 'collected', amount: -100_000 },
        { key: 'tillNow', amount: 534_000 },
      ]);
    });

    it('puts it on what moved after the period when nothing was in the till before', () => {
      const end = flows({ sales: 504_000, purchases: 69_999.9, collected: 100_000 });
      const now = flows({ sales: 604_000, purchases: 69_999.9, collected: 100_000 });
      const lines = buildBarTillBridge({ ...november, today: '2026-12-14', before: flows(), end, now, tillNow: 434_000 });
      expect(lines).toEqual([
        { key: 'periodLeft', amount: 434_000.1 },
        { key: 'collected', amount: -100_000 },
        { key: 'afterPeriod', amount: 99_999.9, date: '2026-11-30' },
        { key: 'tillNow', amount: 434_000 },
      ]);
    });

    it('leaves it unshown with neither, never "other", collected exactly what was collected', () => {
      const now = flows({ sales: 504_000, purchases: 69_999.9, collected: 100_000 });
      const lines = buildBarTillBridge({ ...november, today: '2026-11-30', before: flows(), end: now, now, tillNow: 334_000 });
      expect(lines).toEqual([
        { key: 'periodLeft', amount: 434_000.1 },
        { key: 'collected', amount: -100_000 },
        { key: 'tillNow', amount: 334_000 },
      ]);
    });

    it('1 July 2026 to today, bar left 1 000.40, till 1 000: no "other" line', () => {
      const small = buildBarSummary({ stockRows: [{ bar_income: 1_000.4, bar_cost: 0 }] });
      expect(small.moneyLeft).toBe(1_000.4);
      const now = flows({ sales: 1_000.4 });
      expect(buildBarTillBridge({
        from: '2026-07-01', to: '2026-12-14', today: '2026-12-14', period: small, before: null, end: now, now, collectedMoves: [], tillNow: 1_000,
      })).toEqual([
        { key: 'periodLeft', amount: 1_000.4 },
        { key: 'tillNow', amount: 1_000 },
      ]);
    });

    it('sets what was in the till before so the lines as shown add up to the till as shown', () => {
      // 5 000.50 left (shown 5 001) and 4 999.50 bought after the last count (shown 5 000): exactly 30 000
      // with 20 000 before, but 30 001 as shown, so the line before reads 19 999.
      const half = buildBarSummary({ stockRows: [{ bar_income: 10_000, bar_cost: 0 }], purchaseRows: [{ date: '2026-12-14', quantity: 3, cost_price: 1_666.5 }] });
      expect(half.moneyLeft).toBe(5_000.5);
      const before = flows({ sales: 20_000, countedThrough: '2026-12-13' });
      const now = flows({ sales: 30_000, purchases: 4_999.5, purchasesUncounted: 4_999.5, countedThrough: '2026-12-13' });
      const lines = buildBarTillBridge({
        from: '2026-12-01', to: '2026-12-31', today: '2026-12-14', period: half, before, end: now, now, collectedMoves: [], tillNow: 30_000,
      })!;
      expect(lines).toEqual([
        { key: 'carriedIn', amount: 19_999, date: '2026-12-01' },
        { key: 'periodLeft', amount: 5_000.5 },
        { key: 'uncountedPurchases', amount: 4_999.5, date: '2026-12-13' },
        { key: 'tillNow', amount: 30_000 },
      ]);
      expect(shownTotal(lines.slice(0, -1))).toBe(30_000);
    });

    it('shows "other" from one sum on: the till never below zero', () => {
      const short = buildBarSummary({ purchaseRows: [{ date: '2026-11-03', quantity: 1, cost_price: 100_000 }] });
      const now = flows({ purchases: 100_000 });
      expect(buildBarTillBridge({
        from: '2026-11-01', to: '2026-11-30', today: '2026-11-30', period: short, before: flows(), end: now, now, collectedMoves: [], tillNow: 0,
      })).toEqual([
        { key: 'periodLeft', amount: -100_000 },
        { key: 'other', amount: 100_000 },
        { key: 'tillNow', amount: 0 },
      ]);
    });
  });

  it('is not shown when the two reads disagree on what both count, or the period starts after today', () => {
    const period = buildBarSummary({ stockRows: [{ bar_income: 100_000, bar_cost: 0 }] });
    const base = { from: '2026-12-01', to: '2026-12-31', today: '2026-12-14', period, before: flows(), collectedMoves: [], tillNow: 100_000 };
    // A sale the member's rows do not have.
    expect(buildBarTillBridge({ ...base, end: flows({ sales: 150_000 }), now: flows({ sales: 150_000 }) })).toBeNull();
    // Stock the till took that neither the period nor collected money's moves have.
    expect(buildBarTillBridge({ ...base, end: flows({ sales: 100_000, purchases: 10_000 }), now: flows({ sales: 100_000, purchases: 10_000 }) })).toBeNull();
    // A reserve deposit the period does not have.
    expect(buildBarTillBridge({ ...base, end: flows({ sales: 100_000, reserve: 10_000 }), now: flows({ sales: 100_000, reserve: 10_000 }) })).toBeNull();
    expect(buildBarTillBridge({ ...base, from: '2026-12-15', end: flows({ sales: 100_000 }), now: flows({ sales: 100_000 }) })).toBeNull();
    expect(buildBarTillBridge({ ...base, end: flows({ sales: 100_000 }), now: flows({ sales: 100_000 }) })).toEqual([
      { key: 'periodLeft', amount: 100_000 },
      { key: 'tillNow', amount: 100_000 },
    ]);
  });
});

describe('barSummaryInTill', () => {
  it("is the period's rows from 1 July 2026, and nothing when none is earlier", () => {
    const rows = {
      stockRows: [{ date: '2026-06-30', bar_income: 100_000, bar_cost: 0 }, { date: '2026-07-05', bar_income: 400_000, bar_cost: 0 }],
      reserveMoves: [{ date: '2026-06-20', source: 'bar' as const, method: null, amount: 30_000 }],
    };
    expect(barSummaryInTill(rows)).toEqual(buildBarSummary({ stockRows: [rows.stockRows[1]] }));
    expect(barSummaryInTill({ stockRows: [rows.stockRows[1]] })).toBeUndefined();
  });
});

describe('foldOwnerWithdrawals', () => {
  it('renames the owner withdrawals, same amount, so the lines still add up', () => {
    const lines: BarTillBridgeLine[] = [
      { key: 'periodLeft', amount: 500_000 },
      { key: 'withdrawals', amount: -200_000 },
      { key: 'tillNow', amount: 300_000 },
    ];
    expect(foldOwnerWithdrawals(lines)).toEqual([
      { key: 'periodLeft', amount: 500_000 },
      { key: 'otherTaken', amount: -200_000 },
      { key: 'tillNow', amount: 300_000 },
    ]);
  });
});
