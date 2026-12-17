import { describe, expect, it } from 'vitest';
import { calculateFinancialReportTotals as calculateFinancialReportTotalsOf, calculateManualIncome, sumDebtIncome, type FinancialReportInput } from './dailyReport';
import { buildMonthlyReport as buildMonthlyReportOf, EMPTY_MONTHLY_REPORT, type MonthlyReportRows } from './monthlyReport';
import { roundMoney } from './roundMoney';
import type { ReserveMove } from './reserveMoves';
import type { FinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import type { DailyCashEntry, Expense } from '@/types';

/** These months have no shortage repaid from salary (the old pages had none to read). */
const calculateFinancialReportTotals = (input: Omit<FinancialReportInput, 'shortageSalaryRows'>) => (
  calculateFinancialReportTotalsOf({ ...input, shortageSalaryRows: [] })
);
const buildMonthlyReport = (rows: MonthlyReportRows, reserveMoves: readonly ReserveMove[]) => buildMonthlyReportOf(rows, reserveMoves, []);

/**
 * Golden test for the Monthly Report's figures moving out of the page
 * (docs/plans/unified-repositories-use-cases.md, slice 3b). `oldBuildDayRows`
 * and `oldTotals` are `buildDayRows` and the totals `useMemo` of
 * `MonthlyReportPage.tsx` as they stood on 13 December 2026 (HEAD 40fbf0f),
 * copied verbatim. `buildMonthlyReport` must return the same rows, in the same
 * order, on a hand-made month and on generated ones with fractional unit costs
 * that cross both boundary days (2026-07-01, the bar's first day, and
 * 2026-07-02, the first day stock purchases come off bar money). Its totals are
 * no longer the day rows added up (D6, 14 Dec 2026): they are the month in one
 * pass, rounded once, so they equal `oneMonthPass` exactly and stay within half
 * a tiyin per day (plus the month's own half tiyin) of the old totals.
 */

// --- The oracle: verbatim copies of the old page code. ---

interface DayRow {
  date: string;
  manualIncome: number;
  barSales: number;
  debtIncome: number;
  /** Entered income plus debt income. */
  gameClubIncome: number;
  gameClubExpenses: number;
  gameClubProfit: number;
  barCost: number;
  /** Added with shortage charges (228): zero in these months. */
  barChargedToStaff: number;
  barSalaryRepaidShortages: number;
  gameClubSalaryRepaidShortages: number;
  stockPurchaseCost: number;
  barExpenses: number;
  barCashLeft: number;
  barProfit: number;
}

type DayTotals = Omit<DayRow, 'date'>;

const emptyTotals: DayTotals = {
  manualIncome: 0,
  barSales: 0,
  debtIncome: 0,
  gameClubIncome: 0,
  gameClubExpenses: 0,
  gameClubProfit: 0,
  barCost: 0,
  barChargedToStaff: 0,
  barSalaryRepaidShortages: 0,
  gameClubSalaryRepaidShortages: 0,
  stockPurchaseCost: 0,
  barExpenses: 0,
  barCashLeft: 0,
  barProfit: 0,
};

function groupRowsByDate<T extends { date: string }>(items: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const rows = grouped.get(item.date);
    if (rows) rows.push(item);
    else grouped.set(item.date, [item]);
  }
  return grouped;
}

function oldBuildDayRows(data: FinanceReportRows, reserveMoves: readonly ReserveMove[]): DayRow[] {
  const cashByDate = groupRowsByDate(data.cashRows);
  const stockByDate = groupRowsByDate(data.stockTotalRows);
  const purchasesByDate = groupRowsByDate(data.purchaseRows);
  const expensesByDate = groupRowsByDate(data.expenseRows);
  const debtsByDate = groupRowsByDate(data.debtRows);
  const barReserveByDate = groupRowsByDate(reserveMoves.filter((move) => move.source === 'bar'));
  const datesSet = new Set<string>([
    ...cashByDate.keys(),
    ...stockByDate.keys(),
    ...purchasesByDate.keys(),
    ...expensesByDate.keys(),
    ...debtsByDate.keys(),
    ...barReserveByDate.keys(),
  ]);
  const dates = Array.from(datesSet).sort().reverse();

  return dates.map((date) => {
    const cashEntry = cashByDate.get(date)?.[0];
    const manualIncome = cashEntry ? calculateManualIncome(cashEntry) : 0;
    const debtIncome = sumDebtIncome(debtsByDate.get(date) ?? []);
    const totals = calculateFinancialReportTotals({
      manualIncome,
      debtIncome,
      stockRows: stockByDate.get(date) ?? [],
      purchaseRows: purchasesByDate.get(date) ?? [],
      expenseRows: expensesByDate.get(date) ?? [],
      reserveMoves: barReserveByDate.get(date) ?? [],
    });
    return {
      date,
      manualIncome,
      barSales: totals.barSales,
      debtIncome,
      gameClubIncome: totals.gameClubIncome,
      gameClubExpenses: totals.gameClubExpenses,
      gameClubProfit: totals.gameClubProfit,
      barCost: totals.barCost,
      barChargedToStaff: totals.barChargedToStaff,
      barSalaryRepaidShortages: totals.barSalaryRepaidShortages,
      gameClubSalaryRepaidShortages: totals.gameClubSalaryRepaidShortages,
      stockPurchaseCost: totals.stockPurchaseCost,
      barExpenses: totals.barExpenses,
      barCashLeft: totals.barCashLeft,
      barProfit: totals.barProfit,
    };
  });
}

const oldTotals = (rows: DayRow[]) => rows.reduce<DayTotals>((sum, row) => ({
  manualIncome: sum.manualIncome + row.manualIncome,
  barSales: sum.barSales + row.barSales,
  debtIncome: sum.debtIncome + row.debtIncome,
  gameClubIncome: sum.gameClubIncome + row.gameClubIncome,
  gameClubExpenses: sum.gameClubExpenses + row.gameClubExpenses,
  gameClubProfit: sum.gameClubProfit + row.gameClubProfit,
  barCost: sum.barCost + row.barCost,
  barChargedToStaff: sum.barChargedToStaff + row.barChargedToStaff,
  barSalaryRepaidShortages: sum.barSalaryRepaidShortages + row.barSalaryRepaidShortages,
  gameClubSalaryRepaidShortages: sum.gameClubSalaryRepaidShortages + row.gameClubSalaryRepaidShortages,
  stockPurchaseCost: sum.stockPurchaseCost + row.stockPurchaseCost,
  barExpenses: sum.barExpenses + row.barExpenses,
  barCashLeft: sum.barCashLeft + row.barCashLeft,
  barProfit: sum.barProfit + row.barProfit,
}), emptyTotals);

/** The month as the Dashboard and Reports count it (D6): the day report's formula once over all of its rows. */
function oneMonthPass(data: FinanceReportRows, reserveMoves: readonly ReserveMove[]): DayTotals {
  const firstCashByDate = new Map<string, DailyCashEntry>();
  for (const row of data.cashRows) if (!firstCashByDate.has(row.date)) firstCashByDate.set(row.date, row);
  const manualIncome = roundMoney([...firstCashByDate.values()].reduce((sum, row) => sum + calculateManualIncome(row), 0));
  const debtIncome = roundMoney(sumDebtIncome(data.debtRows));
  const totals = calculateFinancialReportTotals({
    manualIncome,
    debtIncome,
    stockRows: data.stockTotalRows,
    purchaseRows: data.purchaseRows,
    expenseRows: data.expenseRows,
    reserveMoves: reserveMoves.filter((move) => move.source === 'bar'),
  });
  return {
    manualIncome,
    barSales: totals.barSales,
    debtIncome,
    gameClubIncome: totals.gameClubIncome,
    gameClubExpenses: totals.gameClubExpenses,
    gameClubProfit: totals.gameClubProfit,
    barCost: totals.barCost,
    barChargedToStaff: totals.barChargedToStaff,
    barSalaryRepaidShortages: totals.barSalaryRepaidShortages,
    gameClubSalaryRepaidShortages: totals.gameClubSalaryRepaidShortages,
    stockPurchaseCost: totals.stockPurchaseCost,
    barExpenses: totals.barExpenses,
    barCashLeft: totals.barCashLeft,
    barProfit: totals.barProfit,
  };
}

// --- Months to compare on. ---

const at = (date: string) => `${date}T10:00:00Z`;

const cash = (date: string, amounts: [number, number, number, number], id = `c-${date}`): DailyCashEntry => ({
  id, club_id: 'club', date, cash_income: amounts[0], terminal_income: amounts[1], card_income: amounts[2], playstation_income: amounts[3],
  comment: null, created_by: null, created_at: at(date), updated_at: at(date),
});

/** An expense row as the database may return it: an old row can have no payment source. */
const expense = (id: string, date: string, amount: number, extra: Partial<Omit<Expense, 'payment_source'>> & { payment_source?: Expense['payment_source'] | null } = {}): Expense => ({
  id, club_id: 'club', date, amount, category: 'supplies', comment: null, payment_method: 'cash', payment_source: 'game_club',
  created_by: null, created_at: at(date), ...extra,
} as Expense);

const purchase = (id: string, date: string, quantity: number, costPrice: number) => ({
  id, club_id: 'club', date, product_id: 'cola', quantity, cost_price: costPrice, sale_price: null, payment_method: 'cash',
  comment: null, created_by: null, created_at: at(date), product_name: 'Cola',
});

interface Month {
  rows: FinanceReportRows;
  reserveMoves: ReserveMove[];
}

/** A hand-made week across both boundary days: two cash entries on one date (the first counts), every expense kind, bar and Game Club reserve moves, a day with only a bar reserve move. */
const HAND_MONTH: Month = {
  rows: {
    cashRows: [
      cash('2026-06-30', [500_000, 200_000, 100_000, 50_000]),
      cash('2026-07-01', [700_000, 0, 150_000, 0]),
      cash('2026-07-01', [1, 1, 1, 1], 'c-second'),
      cash('2026-07-03', [300_000, 300_000, 0, 20_000]),
    ],
    stockTotalRows: [
      { date: '2026-06-30', bar_income: 90_000, bar_cost: 41_666.666666666664 },
      { date: '2026-07-01', bar_income: 120_000, bar_cost: 55_333.33 },
      { date: '2026-07-01', bar_income: 30_000, bar_cost: 12_500.5 },
      { date: '2026-07-02', bar_income: 60_000, bar_cost: 33_333.333333333336 },
    ],
    stockCountRows: [],
    purchaseRows: [
      purchase('p1', '2026-07-01', 24, 5_033.33),
      purchase('p2', '2026-07-02', 12, 4_166.666666666667),
      purchase('p3', '2026-07-04', 6, 7_000),
    ],
    expenseRows: [
      expense('e1', '2026-06-30', 40_000),
      expense('e2', '2026-07-01', 25_000, { payment_source: 'bar' }),
      expense('e3', '2026-07-02', 300_000, { paid_from_reserve: true }),
      expense('e4', '2026-07-02', 240_000, { payment_method: 'usd' }),
      expense('e5', '2026-07-03', 15_000, { payment_source: 'bar', paid_from_reserve: true }),
      expense('e6', '2026-07-03', 70_000, { paid_from_collected: true }),
      expense('e7', '2026-07-03', 10_000, { payment_source: null }),
    ],
    debtRows: [
      { id: 'd1', date: '2026-07-01', amount: 200_000 },
      { id: 'd2', date: '2026-07-01', amount: 50_000 },
      { id: 'd3', date: '2026-07-04', amount: 80_000 },
    ],
  },
  reserveMoves: [
    { date: '2026-07-02', source: 'bar', method: null, amount: 40_000 },
    { date: '2026-07-02', source: 'game_club', method: 'cash', amount: 400_000 },
    { date: '2026-07-05', source: 'bar', method: null, amount: -10_000 },
    { date: '2026-07-06', source: 'game_club', method: 'terminal', amount: 100_000 },
  ],
};

/** A small seeded generator, so a failure names the month that broke and repeats. */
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

const DAYS = ['2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04'];

/** A generated month: whole-sum money (as every form stores it) and stock at fractional unit costs. */
function generatedMonth(seed: number): Month {
  const g = generator(seed);
  const sums = (max: number) => g.int(max) * 1_000;
  const times = <T,>(max: number, make: (index: number) => T): T[] => Array.from({ length: g.int(max) }, (_, index) => make(index));
  return {
    rows: {
      cashRows: times(6, (index) => cash(g.pick(DAYS), [sums(900), sums(400), sums(300), sums(100)], `c${index}`)),
      stockTotalRows: times(8, () => {
        const sold = g.int(80);
        const cost = Math.round(g.next() * 900_000) / 100;
        return { date: g.pick(DAYS), bar_income: sums(900), bar_cost: cost * sold };
      }),
      stockCountRows: [],
      purchaseRows: times(6, (index) => purchase(`p${index}`, g.pick(DAYS), g.int(60), Math.round(g.next() * 1_200_000) / 100)),
      expenseRows: times(10, (index) => expense(`e${index}`, g.pick(DAYS), sums(700), {
        payment_source: g.pick(['game_club', 'bar', null] as const),
        payment_method: g.pick(['cash', 'terminal', 'card', 'playstation', 'usd'] as const),
        ...(g.next() < 0.25 ? { paid_from_reserve: g.next() < 0.8 } : {}),
        ...(g.next() < 0.25 ? { paid_from_collected: true } : {}),
      })),
      debtRows: times(4, (index) => ({ id: `d${index}`, date: g.pick(DAYS), amount: sums(500) })),
    },
    reserveMoves: times(5, () => {
      const source = g.pick(['game_club', 'bar'] as const);
      return {
        date: g.pick(DAYS),
        source,
        method: source === 'bar' ? null : g.pick(['cash', 'terminal', 'card', 'playstation', 'usd']),
        amount: (g.next() < 0.3 ? -1 : 1) * sums(400),
      };
    }),
  };
}

const NO_ROWS: FinanceReportRows = { cashRows: [], stockTotalRows: [], stockCountRows: [], purchaseRows: [], expenseRows: [], debtRows: [] };

const MONTHS: [string, Month][] = [
  ['the hand-made week', HAND_MONTH],
  ['an empty month', { rows: NO_ROWS, reserveMoves: [] }],
  ['a month with only a bar reserve move', { rows: NO_ROWS, reserveMoves: [{ date: '2026-07-03', source: 'bar', method: null, amount: 25_000 }] }],
  ['a month with only a Game Club reserve move', { rows: NO_ROWS, reserveMoves: [{ date: '2026-07-03', source: 'game_club', method: 'cash', amount: 25_000 }] }],
  ...Array.from({ length: 300 }, (_, index): [string, Month] => [`generated month ${index + 1}`, generatedMonth(index + 1)]),
];

describe('golden: buildMonthlyReport returns what MonthlyReportPage computed', () => {
  it('the generated months cross both boundary days, with fractional costs', () => {
    const months = MONTHS.map(([, month]) => month);
    expect(new Set(months.flatMap((month) => month.rows.purchaseRows.map((row) => row.date)))).toEqual(new Set(DAYS));
    expect(new Set(months.flatMap((month) => month.rows.stockTotalRows.map((row) => row.date)))).toEqual(new Set(DAYS));
    expect(months.some((month) => month.rows.purchaseRows.some((row) => !Number.isInteger(row.cost_price)))).toBe(true);
    expect(months.some((month) => month.rows.stockTotalRows.some((row) => !Number.isInteger(row.bar_cost)))).toBe(true);
  });

  it.each(MONTHS)('%s: the same day rows in the same order, and the month in one pass (D6)', (_, { rows, reserveMoves }) => {
    const oldRows = oldBuildDayRows(rows, reserveMoves);
    const report = buildMonthlyReport(rows, reserveMoves);
    expect(report.days).toStrictEqual(oldRows);
    expect(report.totals).toStrictEqual(oneMonthPass(rows, reserveMoves));
    // Each day row and the month are each rounded once, so the old day sum is at most half a tiyin per day (and the month's own half) away.
    const old = oldTotals(oldRows);
    const bound = 0.005 * (oldRows.length + 1) + 1e-9;
    for (const key of Object.keys(old) as (keyof DayTotals)[]) {
      expect(Math.abs(report.totals[key] - old[key]), key).toBeLessThanOrEqual(bound);
    }
  });

  it('the empty report is the old page before its first load', () => {
    expect(EMPTY_MONTHLY_REPORT).toStrictEqual({ days: [], totals: oldTotals([]) });
    expect(buildMonthlyReport(NO_ROWS, [])).toStrictEqual(EMPTY_MONTHLY_REPORT);
  });
});

describe('buildMonthlyReport', () => {
  const report = buildMonthlyReport(HAND_MONTH.rows, HAND_MONTH.reserveMoves);

  it('has one row per date with any activity, newest first; a Game Club reserve move alone adds no row (MR-R04)', () => {
    expect(report.days.map((day) => day.date)).toEqual(['2026-07-05', '2026-07-04', '2026-07-03', '2026-07-02', '2026-07-01', '2026-06-30']);
  });

  it("counts a date's first cash entry and all of its new debts (MR-R05)", () => {
    const day = report.days.find((row) => row.date === '2026-07-01')!;
    expect(day).toMatchObject({ manualIncome: 850_000, debtIncome: 250_000, gameClubIncome: 1_100_000 });
  });

  it('keeps a day with only a bar reserve move, whose cash left is the money the reserve returned', () => {
    expect(report.days.find((row) => row.date === '2026-07-05')).toMatchObject({ manualIncome: 0, barSales: 0, barCashLeft: 10_000 });
  });

  it('totals are the month in one pass, equal to the day rows added up when no figure has a fraction of a tiyin (MR-R06)', () => {
    const rows = report.days;
    expect(report.totals).toStrictEqual(oneMonthPass(HAND_MONTH.rows, HAND_MONTH.reserveMoves));
    expect(report.totals.manualIncome).toBe(rows.reduce((sum, row) => sum + row.manualIncome, 0));
    expect(report.totals.barCashLeft).toBe(rows.reduce((sum, row) => sum + row.barCashLeft, 0));
    expect(report.totals.gameClubProfit).toBe(rows.reduce((sum, row) => sum + row.gameClubProfit, 0));
  });

  it('totals are rounded once over the month, not per day, so they can differ from the day column by a tiyin (MR-R06, D6)', () => {
    const days = ['2026-07-02', '2026-07-03', '2026-07-04'];
    const rows: MonthlyReportRows = {
      ...NO_ROWS,
      stockTotalRows: days.map((date) => ({ date, bar_income: 5_000, bar_cost: 3_333.3333333333 })),
      purchaseRows: days.map((date, index) => purchase(`p${index}`, date, 3, 333.3349)),
    };
    const month = buildMonthlyReport(rows, []);
    // Each day: cost 3 333.33, profit 1 666.67, purchases 1 000.00 (1 000.0047), cash left 4 000.00 (3 999.9953).
    expect(month.days.map((day) => [day.barCost, day.barProfit, day.stockPurchaseCost, day.barCashLeft]))
      .toEqual(days.map(() => [3_333.33, 1_666.67, 1_000, 4_000]));
    // The month: 10 000.00 cost (not 9 999.99), 5 000.00 profit (not 5 000.01), 3 000.01 purchases, 11 999.99 cash left (not 12 000.00).
    expect(month.totals).toMatchObject({ barSales: 15_000, barCost: 10_000, barProfit: 5_000, stockPurchaseCost: 3_000.01, barCashLeft: 11_999.99 });
  });

  it('two days of a cost with four decimals: 2 000.49 for the month, though each day shows 1 000.25 (D6)', () => {
    const rows: MonthlyReportRows = {
      ...NO_ROWS,
      stockTotalRows: ['2026-07-02', '2026-07-03'].map((date) => ({ date, bar_income: 0, bar_cost: 1_000.2474 })),
    };
    const month = buildMonthlyReport(rows, []);
    expect(month.days.map((day) => day.barCost)).toEqual([1_000.25, 1_000.25]);
    expect(month.totals.barCost).toBe(2_000.49);
  });

  it('accepts the rows the report repository returns as they are', () => {
    const rows: MonthlyReportRows = HAND_MONTH.rows;
    expect(buildMonthlyReport(rows, []).days.length).toBeGreaterThan(0);
  });
});
