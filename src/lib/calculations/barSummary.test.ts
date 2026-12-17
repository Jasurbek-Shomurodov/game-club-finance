import { describe, expect, it } from 'vitest';
import { calculateBarMoney, calculateBarMoneyLeft, sumBarSales, sumStockPurchaseCost } from './barMoney';
import {
  buildBarSummary as buildBarSummaryOf,
  stockPurchaseCostOf,
  STOCK_PURCHASE_DEDUCTION_START_DATE,
  type BarSummary,
  type BarSummaryInput,
  type BarSummaryOptions,
  type BarSummaryCollectedPurchase,
  type BarSummaryExpenseRow,
  type BarSummaryStockRow,
  type StockPurchaseCostRow,
} from './barSummary';
import type { ReserveMove } from './reserveMoves';
import { roundMoney } from './roundMoney';

/** These cases have no shortage repaid from salary unless they say so. */
const buildBarSummary = (input: Partial<BarSummaryInput>, options?: BarSummaryOptions) => (
  buildBarSummaryOf({ shortageSalaryRows: [], ...input }, options)
);

/**
 * The one bar function (docs/plans/one-bar-use-case.md). It must give what
 * the surfaces computed before it, to the tiyin: `buildClubMoney`'s bar
 * figures (profit and money left over the period) and Reports' day bar left
 * (the till rule, REP-R89), both copied below from HEAD 0af2c731. Its bridge
 * must add up from profit to money left exactly, on any rows.
 */

// ---- Oracles: the formulas at HEAD 0af2c731 ----------------------------------------------------

/** `buildClubMoney`'s bar figures, before rounding. */
function oldPeriod(stockRows: BarSummaryStockRow[], purchaseRows: StockPurchaseCostRow[], expenseRows: BarSummaryExpenseRow[], reserveMoves: ReserveMove[]) {
  const bar = calculateBarMoney(stockRows, purchaseRows);
  const barCost = stockRows.reduce((sum, row) => sum + Number(row.bar_cost ?? 0), 0);
  const barExpenses = expenseRows.reduce((sum, row) => (row.payment_source === 'bar' ? sum + Number(row.amount ?? 0) : sum), 0);
  return {
    sales: bar.barSales,
    goodsCost: barCost,
    expenses: barExpenses,
    purchases: bar.stockPurchaseCost,
    profit: bar.barSales - barCost - barExpenses,
    moneyLeft: calculateBarMoneyLeft(bar.barMoney, expenseRows, reserveMoves),
  };
}

/** `buildMoneyReport`'s day bar left (REP-R89), before rounding. */
function oldDayBarLeft(stockRows: BarSummaryStockRow[], purchaseRows: StockPurchaseCostRow[], expenseRows: BarSummaryExpenseRow[], collected: BarSummaryCollectedPurchase[]) {
  const collectedPaidPurchases = collected
    .filter((row) => row.date >= STOCK_PURCHASE_DEDUCTION_START_DATE)
    .reduce((sum, row) => sum + Math.abs(Number(row.amount ?? 0)), 0);
  const purchases = purchaseRows.reduce((sum, row) => sum + sumStockPurchaseCost([row]), 0);
  return calculateBarMoneyLeft(
    sumBarSales(stockRows) - purchases + collectedPaidPurchases,
    expenseRows.filter((row) => row.paid_from_collected !== true),
  );
}

// ---- Generated rows ---------------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

interface Rows {
  stockRows: BarSummaryStockRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: BarSummaryExpenseRow[];
  reserveMoves: ReserveMove[];
  collectedPaidPurchases: BarSummaryCollectedPurchase[];
}

function generate(seed: number): Rows {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const count = () => Math.floor(next() * 7);
  const day = () => pick(['2026-06-30', '2026-07-01', '2026-07-02', '2026-11-04', '2026-12-13']);
  // Whole sums, and costs with a fraction of a sum (2 333.33, 1 666.6667) as the clubs' products have.
  const sum = () => Math.round(next() * 500) * 1000;
  const price = () => pick([2_333.33, 1_666.6667, 5_000, 12_500.5, Math.round(next() * 9_000)]);
  const many = <T,>(make: () => T) => Array.from({ length: count() }, make);
  return {
    stockRows: many(() => ({ bar_income: sum(), bar_cost: next() < 0.9 ? Math.round(next() * 30) * price() : null })),
    purchaseRows: many(() => ({ date: day(), quantity: 1 + Math.floor(next() * 40), cost_price: price() })),
    expenseRows: many(() => ({
      amount: pick([sum(), String(sum()), 1_082_003]),
      payment_source: pick(['bar', 'bar', 'game_club', null]),
      paid_from_reserve: pick([true, false, null]),
      payment_method: pick(['cash', 'usd', null]),
      paid_from_collected: pick([true, false, null]),
    })),
    reserveMoves: many(() => ({ date: day(), source: pick(['bar', 'game_club'] as const), method: null, amount: pick([sum(), -sum(), 123_456.78]) })),
    collectedPaidPurchases: many(() => ({ date: day(), amount: pick([sum(), -sum(), 69_999.9]) })),
  };
}

const SEEDS = Array.from({ length: 300 }, (_, index) => index + 1);
const tiyin = (amount: number) => Math.round(amount * 100);

/** The bridge's middle lines added to profit, in whole tiyin, against money left. */
function bridgeMisses(summary: BarSummary): number {
  const [first, ...rest] = summary.bridge;
  const last = rest.pop()!;
  expect(first).toEqual({ key: 'profit', amount: summary.profit });
  expect(last).toEqual({ key: 'moneyLeft', amount: summary.moneyLeft });
  return tiyin(first.amount) + rest.reduce((total, line) => total + tiyin(line.amount), 0) - tiyin(last.amount);
}

// ---- Tests ------------------------------------------------------------------------------------

describe('buildBarSummary: the same figures as before it, to the tiyin', () => {
  it("gives buildClubMoney's bar figures on 300 generated periods", () => {
    for (const seed of SEEDS) {
      const rows = generate(seed);
      const old = oldPeriod(rows.stockRows, rows.purchaseRows, rows.expenseRows, rows.reserveMoves);
      const summary = buildBarSummary(rows);
      expect(summary, `seed ${seed}`).toMatchObject({
        sales: roundMoney(old.sales),
        goodsCost: roundMoney(old.goodsCost),
        expenses: roundMoney(old.expenses),
        purchases: roundMoney(old.purchases),
        profit: roundMoney(old.profit),
        moneyLeft: roundMoney(old.moneyLeft),
      });
    }
  });

  it("gives Reports' day bar left by the till rule (REP-R89) on 300 generated days", () => {
    for (const seed of SEEDS) {
      const rows = generate(seed);
      const summary = buildBarSummary({ ...rows, reserveMoves: [] }, { tillOnly: true });
      expect(summary.moneyLeft, `seed ${seed}`).toBe(roundMoney(oldDayBarLeft(rows.stockRows, rows.purchaseRows, rows.expenseRows, rows.collectedPaidPurchases)));
    }
  });

  it('counts collected money and its purchases only with the till rule', () => {
    const rows = generate(7);
    expect(buildBarSummary(rows).collectedPaid).toBe(0);
    expect(buildBarSummary(rows)).toEqual(buildBarSummary({ ...rows, collectedPaidPurchases: [] }));
  });
});

describe('buildBarSummary: the bridge from profit to money left', () => {
  it('adds up exactly on 300 generated periods and days, by both rules', () => {
    for (const seed of SEEDS) {
      const rows = generate(seed);
      expect(bridgeMisses(buildBarSummary(rows)), `seed ${seed}`).toBe(0);
      expect(bridgeMisses(buildBarSummary(rows, { tillOnly: true })), `seed ${seed}, till rule`).toBe(0);
    }
  });

  it('names each difference between the two definitions, in order, and leaves zero lines out', () => {
    for (const seed of SEEDS) {
      const summary = buildBarSummary(generate(seed), { tillOnly: seed % 2 === 0 });
      const keys = summary.bridge.map((line) => line.key);
      const order = ['profit', 'stockNotSold|soldFromEarlierStock', 'chargedToStaff', 'salaryRepaidShortages', 'reservePaidExpenses', 'collectedPaid', 'reserveNet', 'moneyLeft'];
      const positions = keys.map((key) => order.findIndex((entry) => entry.split('|').includes(key)));
      expect(positions, `seed ${seed}`).toEqual([...positions].sort((a, b) => a - b));
      expect(summary.bridge.slice(1, -1).every((line) => line.amount !== 0), `seed ${seed}`).toBe(true);
      const stock = summary.bridge.find((line) => line.key === 'stockNotSold' || line.key === 'soldFromEarlierStock');
      if (stock) expect(stock.key, `seed ${seed}`).toBe(stock.amount > 0 ? 'soldFromEarlierStock' : 'stockNotSold');
    }
  });

  it("explains the owner's December: profit 3 273 611 is money left 1 589 862 plus the stock bought and not sold", () => {
    const summary = buildBarSummary({
      stockRows: [{ bar_income: 8_196_500, bar_cost: 4_922_889 }],
      purchaseRows: [{ date: '2026-12-03', quantity: 1, cost_price: 6_606_638 }],
    });
    expect(summary).toMatchObject({ sales: 8_196_500, goodsCost: 4_922_889, purchases: 6_606_638, profit: 3_273_611, moneyLeft: 1_589_862 });
    expect(summary.bridge).toEqual([
      { key: 'profit', amount: 3_273_611 },
      { key: 'stockNotSold', amount: -1_683_749 },
      { key: 'moneyLeft', amount: 1_589_862 },
    ]);
  });

  it('shows a reserve purchase, a deposit and earlier stock sold as their own lines', () => {
    const summary = buildBarSummary({
      stockRows: [{ bar_income: 500_000, bar_cost: 300_000 }],
      purchaseRows: [{ date: '2026-12-01', quantity: 10, cost_price: 20_000 }],
      expenseRows: [
        { amount: 40_000, payment_source: 'bar' },
        { amount: 60_000, payment_source: 'bar', paid_from_reserve: true },
        { amount: 90_000, payment_source: 'game_club' },
      ],
      reserveMoves: [
        { date: '2026-12-05', source: 'bar', method: null, amount: 150_000 },
        { date: '2026-12-06', source: 'game_club', method: 'cash', amount: 70_000 },
      ],
    });
    expect(summary).toMatchObject({ expenses: 100_000, paidByBar: 40_000, reservePaidExpenses: 60_000, reserveNet: 150_000, profit: 100_000, moneyLeft: 110_000 });
    expect(summary.bridge).toEqual([
      { key: 'profit', amount: 100_000 },
      { key: 'soldFromEarlierStock', amount: 100_000 },
      { key: 'reservePaidExpenses', amount: 60_000 },
      { key: 'reserveNet', amount: -150_000 },
      { key: 'moneyLeft', amount: 110_000 },
    ]);
  });
});

describe('buildBarSummary: bar shortages charged to staff (shortage-charge-bar-cost-credit.md)', () => {
  /** `generate`'s rows with a charge credit on some stock rows and shortages repaid from salary on both sides. */
  function withCharges(seed: number) {
    const rows = generate(seed);
    const next = random(seed * 7919);
    return {
      ...rows,
      stockRows: rows.stockRows.map((row) => ({
        ...row,
        charge_credit: next() < 0.4 ? Math.round(next() * 90_000) + 0.37 : next() < 0.5 ? null : 0,
      })),
      shortageSalaryRows: Array.from({ length: Math.floor(next() * 4) }, () => ({
        amount: Math.round(next() * 200) * 1000 + (next() < 0.3 ? 0.5 : 0),
        payment_source: next() < 0.5 ? 'bar' : 'game_club',
      })),
    };
  }

  it('lowers profit by the bar\'s salary shortages only, and leaves money left as it was', () => {
    for (const seed of SEEDS) {
      const rows = withCharges(seed);
      const plain = buildBarSummary({ ...rows, shortageSalaryRows: [] });
      const summary = buildBarSummary(rows);
      const bar = rows.shortageSalaryRows.filter((row) => row.payment_source === 'bar').reduce((sum, row) => sum + row.amount, 0);
      expect(summary.salaryRepaidShortages, `seed ${seed}`).toBe(roundMoney(bar));
      expect(summary.profit, `seed ${seed}`).toBe(roundMoney(summary.sales - summary.goodsCost - summary.expenses - bar));
      expect(summary.moneyLeft, `seed ${seed}`).toBe(plain.moneyLeft);
      expect(summary.chargedToStaff, `seed ${seed}`).toBe(roundMoney(rows.stockRows.reduce((sum, row) => sum + Number(row.charge_credit ?? 0), 0)));
    }
  });

  it('still adds up exactly on 300 generated periods and days, by both rules', () => {
    for (const seed of SEEDS) {
      const rows = withCharges(seed);
      expect(bridgeMisses(buildBarSummary(rows)), `seed ${seed}`).toBe(0);
      expect(bridgeMisses(buildBarSummary(rows, { tillOnly: true })), `seed ${seed}, till rule`).toBe(0);
    }
  });

  it('shows the credit and the salary repayment as their own lines, and the stock line before the credit', () => {
    // Sold 300 000 at cost and wrote off 50 000, 40 000 of it charged to staff: bar cost 310 000.
    const summary = buildBarSummary({
      stockRows: [{ bar_income: 500_000, bar_cost: 310_000, charge_credit: 40_000 }],
      purchaseRows: [{ date: '2026-12-01', quantity: 10, cost_price: 35_000 }],
      shortageSalaryRows: [
        { amount: 25_000, payment_source: 'bar' },
        { amount: 15_000, payment_source: 'game_club' },
      ],
    });
    expect(summary).toMatchObject({ goodsCost: 310_000, chargedToStaff: 40_000, salaryRepaidShortages: 25_000, profit: 165_000, moneyLeft: 150_000 });
    expect(summary.bridge).toEqual([
      { key: 'profit', amount: 165_000 },
      // 350 000 bought against 350 000 off the shelf before the credit.
      { key: 'chargedToStaff', amount: -40_000 },
      { key: 'salaryRepaidShortages', amount: 25_000 },
      { key: 'moneyLeft', amount: 150_000 },
    ]);
  });
});

describe('buildBarSummary: the till rule for a day (REP-R89)', () => {
  it('keeps what collected bar money paid in the till, in profit and purchases all the same', () => {
    const rows = {
      stockRows: [{ bar_income: 300_000, bar_cost: 100_000 }],
      purchaseRows: [{ date: '2026-12-10', quantity: 5, cost_price: 10_000 }],
      expenseRows: [
        { amount: 20_000, payment_source: 'bar', paid_from_collected: true },
        { amount: 30_000, payment_source: 'bar' },
      ],
      collectedPaidPurchases: [{ date: '2026-12-10', amount: 50_000 }],
    };
    const period = buildBarSummary(rows);
    const day = buildBarSummary(rows, { tillOnly: true });
    expect(period).toMatchObject({ profit: 150_000, purchases: 50_000, paidByBar: 50_000, collectedPaid: 0, moneyLeft: 200_000 });
    expect(day).toMatchObject({ profit: 150_000, purchases: 50_000, paidByBar: 30_000, collectedPaid: 70_000, moneyLeft: 270_000 });
    expect(day.bridge).toEqual([
      { key: 'profit', amount: 150_000 },
      { key: 'soldFromEarlierStock', amount: 50_000 },
      { key: 'collectedPaid', amount: 70_000 },
      { key: 'moneyLeft', amount: 270_000 },
    ]);
  });

  it('leaves collected-paid stock bought before the deduction start out, as purchases are', () => {
    const day = buildBarSummary({ collectedPaidPurchases: [{ date: '2026-07-01', amount: 9_000 }] }, { tillOnly: true });
    expect(day.moneyLeft).toBe(0);
    expect(day.collectedPaid).toBe(0);
  });
});

describe('buildBarSummary: an empty period', () => {
  it('is all zeros, with only the first and last bridge lines', () => {
    const summary = buildBarSummary({});
    expect(summary).toEqual({
      sales: 0,
      goodsCost: 0,
      chargedToStaff: 0,
      expenses: 0,
      salaryRepaidShortages: 0,
      profit: 0,
      purchases: 0,
      paidByBar: 0,
      reservePaidExpenses: 0,
      collectedPaid: 0,
      reserveNet: 0,
      moneyLeft: 0,
      bridge: [{ key: 'profit', amount: 0 }, { key: 'moneyLeft', amount: 0 }],
    });
    expect(Object.is(summary.moneyLeft, -0)).toBe(false);
  });
});

describe('stockPurchaseCostOf', () => {
  it("is one purchase's cost, 0 before the deduction start", () => {
    expect(stockPurchaseCostOf({ date: STOCK_PURCHASE_DEDUCTION_START_DATE, quantity: 30, cost_price: 2_333.33 })).toBe(sumStockPurchaseCost([{ date: STOCK_PURCHASE_DEDUCTION_START_DATE, quantity: 30, cost_price: 2_333.33 }]));
    expect(stockPurchaseCostOf({ date: '2026-07-01', quantity: 30, cost_price: 2_333.33 })).toBe(0);
  });
});
