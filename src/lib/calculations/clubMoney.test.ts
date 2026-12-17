import { describe, expect, it } from 'vitest';
import { calculateBarMoney, calculateBarMoneyLeft } from './barMoney';
import { buildClubMoney, isBarPaidExpense, sumDebtIncome } from './clubMoney';
import { calculateFinancialReportTotals, calculateManualIncome, type FinancialReportInput, type FinancialReportTotals } from './dailyReport';
import {
  calculateDashboardTotals,
  calculateGameClubMoneyLeftByPaymentMethod,
  calculateInventoryValue,
  gameClubExpensePaymentBucket,
  gameClubMethodSums,
  sumGameClubRows,
  type DailyCashRow,
  type DashboardTotals,
  type DebtPaymentValueRow,
  type DebtValueRow,
  type ExpenseRow,
  type MoneyLeftByPaymentMethod,
  type ProductValueRow,
  type StockCountRow,
  type StockPurchaseCostRow,
} from './dashboardMetrics';
import { exchangeFlowByMethod, exchangeNetByMethod, type MoneyExchangeRow } from './moneyExchanges';
import { buildMoneyReport, type MoneyReport, type MoneyReportPaymentBreakdown } from './moneyReport';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import { roundMoney } from './roundMoney';

/**
 * Golden test for the one totals formula (docs/plans/unified-repositories-use-cases.md,
 * slice 3a). The `old*` functions below are the formulas as they stood on
 * 13 December 2026 (HEAD 9d586e3), copied verbatim from dailyReport.ts,
 * dashboardMetrics.ts and moneyReport.ts before they were rebuilt on
 * `buildClubMoney` and `gameClubMethodSums`. They call only helpers this slice
 * did not change. Every figure the rebuilt functions return must equal the
 * oracle's, on a hand-made month and on generated ones that cross both
 * boundary days: 2026-07-01 (the bar's first day) and 2026-07-02 (the first
 * day stock purchases come off bar money). Since decision D6 (14 December
 * 2026) each money figure is rounded to the tiyin at its end: the new figure
 * is the oracle's rounded (`tiyin`), never more than half a tiyin from it.
 */

// --- The oracle: verbatim copies of the old code. ---

function oldCalculateFinancialReportTotals({
  manualIncome,
  debtIncome = 0,
  stockRows,
  purchaseRows,
  expenseRows,
  reserveMoves = [],
}: FinancialReportInput): FinancialReportTotals {
  const { barSales, stockPurchaseCost, barMoney } = calculateBarMoney(stockRows, purchaseRows);
  const barCost = stockRows.reduce((sum, row) => sum + Number(row.bar_cost ?? 0), 0);
  const totalExpenses = expenseRows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const barExpenses = expenseRows.reduce(
    (sum, row) => row.payment_source === 'bar' ? sum + Number(row.amount ?? 0) : sum,
    0,
  );
  const gameClubExpenses = totalExpenses - barExpenses;

  return {
    manualIncome,
    debtIncome,
    gameClubIncome: manualIncome + debtIncome,
    barUnitsSold: stockRows.reduce((sum, row) => sum + Number(row.sold_quantity ?? 0), 0),
    barGrossProfit: stockRows.reduce((sum, row) => sum + Number(row.bar_profit ?? 0), 0),
    barSales,
    barCost,
    // Shortage charges (228) came after this code: none in these months.
    barChargedToStaff: 0,
    barSalaryRepaidShortages: 0,
    gameClubSalaryRepaidShortages: 0,
    stockPurchaseCost,
    barExpenses,
    gameClubExpenses,
    barCashLeft: calculateBarMoneyLeft(barMoney, expenseRows, reserveMoves),
    gameClubProfit: manualIncome + debtIncome - gameClubExpenses,
    barProfit: barSales - barCost - barExpenses,
  };
}

function oldCalculateGameClubMoneyLeftByPaymentMethod(
  cashRows: DailyCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: DebtPaymentValueRow[] = [],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
): MoneyLeftByPaymentMethod {
  const gameClub = sumGameClubRows(cashRows);
  // Exchanges move money between methods (dollars are the reserve's, see moneyExchanges.ts).
  const exchanged = exchangeNetByMethod(exchangeRows);
  // Money put into the reserve left its method; a purchase the reserve paid never took any (156).
  const reserved = (method: string) => reservedNetBy(reserveMoves, 'game_club', method);
  const expensesByPayment = expenseRows.reduce(
    (acc, row) => {
      if (isBarPaidExpense(row) || isReservePaidExpense(row)) return acc;

      const bucket = gameClubExpensePaymentBucket(row.payment_method);
      acc[bucket] += Number(row.amount ?? 0);
      return acc;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );
  const debtPaymentsByMethod = debtPaymentRows.reduce(
    (acc, row) => {
      acc[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
      return acc;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );

  return {
    cash: gameClub.cashIncome + debtPaymentsByMethod.cash - expensesByPayment.cash + exchanged.cash - reserved('cash'),
    terminal: gameClub.terminalIncome + debtPaymentsByMethod.terminal - expensesByPayment.terminal + exchanged.terminal - reserved('terminal'),
    card: gameClub.cardIncome + debtPaymentsByMethod.card - expensesByPayment.card + exchanged.card - reserved('card'),
    playstation: gameClub.playstationIncome - expensesByPayment.playstation - reserved('playstation'),
  };
}

function oldCalculateDashboardTotals(
  cashRows: DailyCashRow[],
  stockRows: StockCountRow[],
  purchaseRows: StockPurchaseCostRow[],
  expenseRows: ExpenseRow[],
  products: ProductValueRow[],
  debts: DebtValueRow[],
  debtPaymentRows: DebtPaymentValueRow[] = [],
  activeDebtSnapshot: DebtValueRow[] = debts,
  reserveMoves: readonly ReserveMove[] = [],
): DashboardTotals {
  const collectedGameClub = sumGameClubRows(cashRows);
  const debtIncome = debts.reduce((sum, debt) => sum + Number(debt.amount ?? 0), 0);
  const debtPaymentsCollected = debtPaymentRows.reduce(
    (sum, payment) => sum + Number(payment.amount ?? 0),
    0,
  );
  const computerIncome = collectedGameClub.computerIncome + debtIncome;
  const gameClubIncome = collectedGameClub.gameClubIncome + debtIncome;
  const barMoney = calculateBarMoney(stockRows, purchaseRows);
  const barCost = stockRows.reduce((sum, row) => sum + Number(row.bar_cost ?? 0), 0);
  const totalExpenses = expenseRows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const barExpenses = expenseRows.reduce(
    (sum, row) => (isBarPaidExpense(row) ? sum + Number(row.amount ?? 0) : sum),
    0,
  );
  const gameClubExpenses = totalExpenses - barExpenses;
  // Money left keeps the reserve out (156): purchases it paid stay in expenses
  // and profit, but take nothing from the side; money put into it leaves the side.
  const reservePaidGameClub = expenseRows.reduce(
    (sum, row) => (isReservePaidExpense(row) && !isBarPaidExpense(row) ? sum + Number(row.amount ?? 0) : sum),
    0,
  );
  const barIncome = calculateBarMoneyLeft(barMoney.barMoney, expenseRows, reserveMoves);
  const barProfit = barMoney.barSales - barCost - barExpenses;
  const gameClubMoneyLeft = collectedGameClub.gameClubIncome + debtPaymentsCollected - gameClubExpenses
    + reservePaidGameClub - reservedNetBy(reserveMoves, 'game_club');
  const inventoryValue = calculateInventoryValue(products);
  const activeDebtRows = activeDebtSnapshot.filter((debt) => debt.status !== 'paid');
  const activeDebts = activeDebtRows.reduce(
    (sum, debt) => sum + Number(debt.remaining_amount ?? 0),
    0,
  );

  return {
    ...collectedGameClub,
    computerIncome,
    gameClubIncome,
    debtIncome,
    debtPaymentsCollected,
    barSales: barMoney.barSales,
    barCost,
    // Shortage charges (228) came after this code: none in these months.
    barChargedToStaff: 0,
    barSalaryRepaidShortages: 0,
    gameClubSalaryRepaidShortages: 0,
    stockPurchaseCost: barMoney.stockPurchaseCost,
    barProfit,
    barIncome,
    totalExpenses,
    gameClubExpenses,
    barExpenses,
    gameClubMoneyLeft,
    gameClubProfit: gameClubIncome - gameClubExpenses,
    inventoryValue,
    activeDebts,
    activeDebtCount: activeDebtRows.length,
  };
}

/** moneyReport.ts `buildPaymentMethods`, with the old money left above. */
function oldBuildPaymentMethods(
  cashRows: DailyCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: DebtPaymentValueRow[],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
): MoneyReport['paymentMethods'] {
  const collected = cashRows.reduce(
    (totals, row) => {
      totals.cash += Number(row.cash_income ?? 0);
      totals.terminal += Number(row.terminal_income ?? 0);
      totals.card += Number(row.card_income ?? 0);
      totals.playstation += Number(row.playstation_income ?? 0);
      return totals;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );

  debtPaymentRows.forEach((row) => {
    collected[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
  });

  const expenses = expenseRows.reduce(
    (totals, row) => {
      // The reserve paid its purchases, not a method (156).
      if (row.payment_source !== 'bar' && !isReservePaidExpense(row)) {
        totals[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
      }
      return totals;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );

  const left = oldCalculateGameClubMoneyLeftByPaymentMethod(cashRows, expenseRows, debtPaymentRows, exchangeRows, reserveMoves);
  // Only set when money moved, so methods without reserve activity read as before.
  const reservedField = (key: keyof MoneyLeftByPaymentMethod) => {
    const reserved = reservedNetBy(reserveMoves, 'game_club', key);
    return reserved === 0 ? {} : { reserved };
  };
  const flow = exchangeFlowByMethod(exchangeRows);
  const method = (key: 'cash' | 'terminal' | 'card'): MoneyReportPaymentBreakdown => ({
    opening: 0,
    collected: collected[key],
    expenses: expenses[key],
    exchanged: flow[key].in - flow[key].out,
    exchangedIn: flow[key].in,
    exchangedOut: flow[key].out,
    ...reservedField(key),
    left: left[key],
  });

  return {
    cash: method('cash'),
    terminal: method('terminal'),
    card: method('card'),
    playstation: {
      opening: 0,
      collected: collected.playstation,
      expenses: expenses.playstation,
      exchanged: 0,
      exchangedIn: 0,
      exchangedOut: 0,
      ...reservedField('playstation'),
      left: left.playstation,
    },
  };
}

/** moneyReport.ts `buildMoneyReport`'s bar money left of the period. */
function oldMoneyReportBarLeft(
  expenseRows: ExpenseRow[],
  barSalesRows: { bar_income: number }[],
  stockPurchaseRows: StockPurchaseCostRow[],
  reserveMoves: readonly ReserveMove[],
): number {
  const barExpenses = expenseRows.reduce(
    (sum, row) => row.payment_source === 'bar' ? sum + Number(row.amount ?? 0) : sum,
    0,
  );
  // Bar purchases the reserve paid take nothing from the Bar; money it put in left it (156).
  const barReservePaid = expenseRows.reduce(
    (sum, row) => (row.payment_source === 'bar' && isReservePaidExpense(row) ? sum + Number(row.amount ?? 0) : sum),
    0,
  );
  const barMoney = calculateBarMoney(barSalesRows, stockPurchaseRows);
  return barMoney.barMoney - barExpenses + barReservePaid
    - reservedNetBy(reserveMoves, 'bar');
}

// --- Months to compare on. ---

interface Month {
  cashRows: DailyCashRow[];
  stockRows: StockCountRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: ExpenseRow[];
  products: ProductValueRow[];
  debts: (DebtValueRow & { date: string })[];
  activeDebts: DebtValueRow[];
  debtPayments: DebtPaymentValueRow[];
  exchanges: MoneyExchangeRow[];
  reserveMoves: ReserveMove[];
}

const at = (date: string) => `${date}T12:00:00Z`;

/** A hand-made week across both boundary days, with every kind of expense and move. */
const HAND_MONTH: Month = {
  cashRows: [
    { date: '2026-06-30', cash_income: 400_000, terminal_income: 100_000, card_income: 50_000, playstation_income: 20_000 },
    { date: '2026-07-01', cash_income: 800_000, terminal_income: 300_000, card_income: 100_000, playstation_income: 60_000 },
    { date: '2026-07-02', cash_income: 700_000, terminal_income: 240_000, card_income: 160_000 },
  ],
  stockRows: [
    { date: '2026-07-01', bar_income: 957_000, bar_cost: 520_000.37, bar_profit: 436_999.63, sold_quantity: 120 },
    { date: '2026-07-02', bar_income: 410_000, bar_cost: 230_000, bar_profit: 180_000, sold_quantity: 55 },
  ],
  purchaseRows: [
    { date: '2026-07-01', quantity: 24, cost_price: 5_000 },
    { date: '2026-07-02', quantity: 40, cost_price: 6_123.45 },
    { date: '2026-07-03', quantity: 7, cost_price: 3_333.33 },
  ],
  expenseRows: [
    { id: 'e1', date: '2026-07-01', amount: 150_000, category: 'utilities', payment_source: 'game_club', payment_method: 'cash', comment: null, created_at: at('2026-07-01') },
    { id: 'e2', date: '2026-07-02', amount: 90_000, category: 'internet', payment_source: null, payment_method: 'terminal', comment: null, created_at: at('2026-07-02') },
    { id: 'e3', date: '2026-07-02', amount: 25_000, category: 'repair', payment_method: 'playstation', comment: null, created_at: at('2026-07-02') },
    { id: 'e4', date: '2026-07-02', amount: 800_000, category: 'equipment', payment_source: 'game_club', payment_method: 'cash', paid_from_reserve: true, comment: null, created_at: at('2026-07-02') },
    { id: 'e5', date: '2026-07-03', amount: 70_000, category: 'cleaning', payment_source: 'game_club', payment_method: 'card', paid_from_collected: true, comment: null, created_at: at('2026-07-03') },
    { id: 'e6', date: '2026-07-03', amount: 250_000, category: 'equipment', payment_source: 'game_club', payment_method: 'usd', usd_amount: 20, usd_rate: 12_500, comment: null, created_at: at('2026-07-03') },
    { id: 'e7', date: '2026-07-01', amount: 60_000, category: 'supplies', payment_source: 'bar', payment_method: 'cash', comment: null, created_at: at('2026-07-01') },
    { id: 'e8', date: '2026-07-02', amount: 90_000, category: 'equipment', payment_source: 'bar', payment_method: 'cash', paid_from_reserve: true, comment: null, created_at: at('2026-07-02') },
    { id: 'e9', date: '2026-07-03', amount: 40_000, category: 'supplies', payment_source: 'bar', payment_method: 'cash', paid_from_collected: true, comment: null, created_at: at('2026-07-03') },
  ],
  products: [{ current_stock: 8, cost_price: 10_000 }, { current_stock: 3, cost_price: 2_500, tracks_inventory: false }],
  debts: [
    { date: '2026-07-01', amount: 300_000, remaining_amount: 200_000, status: 'partial' },
    { date: '2026-07-02', amount: 150_000, remaining_amount: 150_000, status: 'unpaid' },
  ],
  activeDebts: [
    { amount: 400_000, remaining_amount: 0, status: 'paid' },
    { amount: 300_000, remaining_amount: 200_000, status: 'partial' },
  ],
  debtPayments: [
    { date: '2026-07-02', amount: 400_000, payment_method: 'terminal' },
    { date: '2026-07-03', amount: 100_000, payment_method: 'cash' },
    // Kept as the old code read it: money left does not add it, collected does.
    { date: '2026-07-03', amount: 30_000, payment_method: 'playstation' },
  ],
  exchanges: [
    { id: 'x1', date: '2026-07-02', from_method: 'cash', to_method: 'terminal', from_amount: 50_000, to_amount: 50_000, rate: null, created_at: at('2026-07-02') },
    { id: 'x2', date: '2026-07-02', from_method: 'cash', to_method: 'usd', from_amount: 1_200_000, to_amount: 100, rate: 12_000, created_at: at('2026-07-02') },
  ],
  reserveMoves: [
    { date: '2026-07-02', source: 'game_club', method: 'terminal', amount: 500_000 },
    { date: '2026-07-02', source: 'game_club', method: 'usd', amount: 1_200_000 },
    { date: '2026-07-03', source: 'bar', method: null, amount: 200_000 },
    { date: '2026-07-03', source: 'game_club', method: 'card', amount: -100_000 },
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
const METHODS = ['cash', 'terminal', 'card', 'playstation', 'usd', null, 'bank'] as const;

/** A generated month: whole-sum money (as every form stores it) and stock at fractional unit costs. */
function generatedMonth(seed: number): Month {
  const g = generator(seed);
  const sums = (max: number) => g.int(max) * 1_000;
  const times = <T,>(max: number, make: (index: number) => T): T[] => Array.from({ length: g.int(max) }, (_, index) => make(index));
  return {
    cashRows: times(6, () => ({
      date: g.pick(DAYS),
      cash_income: sums(900),
      terminal_income: sums(400),
      card_income: sums(300),
      ...(g.next() < 0.8 ? { playstation_income: sums(100) } : {}),
    })),
    stockRows: times(6, () => {
      const sold = g.int(80);
      const cost = Math.round(g.next() * 900_000) / 100;
      return { date: g.pick(DAYS), bar_income: sums(900), bar_cost: cost * sold, bar_profit: sums(400), sold_quantity: sold };
    }),
    purchaseRows: times(6, () => ({ date: g.pick(DAYS), quantity: g.int(60), cost_price: Math.round(g.next() * 1_200_000) / 100 })),
    expenseRows: times(14, (index) => ({
      id: `e${index}`,
      date: g.pick(DAYS),
      amount: sums(700),
      category: g.pick(['salary', 'utilities', 'repair', 'supplies']),
      payment_source: g.pick(['game_club', 'bar', null, undefined] as const),
      payment_method: g.pick(METHODS),
      ...(g.next() < 0.25 ? { paid_from_reserve: g.next() < 0.8 } : {}),
      ...(g.next() < 0.25 ? { paid_from_collected: true } : {}),
      comment: null,
      created_at: at(g.pick(DAYS)),
    })),
    products: times(4, () => ({ current_stock: g.int(40), cost_price: Math.round(g.next() * 2_000_000) / 100, ...(g.next() < 0.2 ? { tracks_inventory: false } : {}) })),
    debts: times(4, () => ({ date: g.pick(DAYS), amount: sums(500), remaining_amount: sums(300), status: g.pick(['paid', 'partial', 'unpaid']) })),
    activeDebts: times(4, () => ({ amount: sums(500), remaining_amount: sums(300), status: g.pick(['paid', 'partial', 'unpaid']) })),
    debtPayments: times(5, () => ({ date: g.pick(DAYS), amount: sums(300), payment_method: g.pick(['cash', 'terminal', 'card', 'playstation', 'other']) })),
    exchanges: times(4, (index) => {
      const from = g.pick(['cash', 'terminal', 'card', 'usd'] as const);
      const to = g.pick((['cash', 'terminal', 'card', 'usd'] as const).filter((method) => method !== from));
      const dollars = from === 'usd' || to === 'usd';
      const amount = sums(500);
      return {
        id: `x${index}`, date: g.pick(DAYS), from_method: from, to_method: to,
        from_amount: from === 'usd' ? g.int(50) : amount, to_amount: to === 'usd' ? g.int(50) : amount,
        rate: dollars ? 12_000 : null, created_at: at(g.pick(DAYS)),
      };
    }),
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

const MONTHS: [string, Month][] = [
  ['the hand-made week', HAND_MONTH],
  ['an empty month', { cashRows: [], stockRows: [], purchaseRows: [], expenseRows: [], products: [], debts: [], activeDebts: [], debtPayments: [], exchanges: [], reserveMoves: [] }],
  ...Array.from({ length: 300 }, (_, index): [string, Month] => [`generated month ${index + 1}`, generatedMonth(index + 1)]),
];

/** The rows of one day, as the daily report and the Dashboard's day sheet read them. */
function dayOf(month: Month, date: string): Month {
  const on = <T extends { date?: string }>(rows: T[]) => rows.filter((row) => row.date === date);
  return { ...month, cashRows: on(month.cashRows), stockRows: on(month.stockRows), purchaseRows: on(month.purchaseRows), expenseRows: on(month.expenseRows), debts: on(month.debts), debtPayments: on(month.debtPayments), exchanges: on(month.exchanges), reserveMoves: on(month.reserveMoves) };
}

const reportInput = (month: Month): FinancialReportInput => ({
  manualIncome: month.cashRows.reduce((sum, row) => sum + calculateManualIncome(row), 0),
  debtIncome: sumDebtIncome(month.debts),
  stockRows: month.stockRows,
  purchaseRows: month.purchaseRows,
  expenseRows: month.expenseRows,
  reserveMoves: month.reserveMoves,
  shortageSalaryRows: [],
});

/** The oracle's figures as D6 rounds them: every number to the tiyin (counts are whole, so they stay). */
function tiyin<T>(value: T): T {
  if (typeof value === 'number') return roundMoney(value) as T;
  if (Array.isArray(value)) return value.map(tiyin) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, tiyin(item)])) as T;
  return value;
}

/** Every number of `actual` within half a tiyin of the oracle's: rounding, never a changed formula. */
function expectWithinHalfTiyin(actual: unknown, old: unknown) {
  if (typeof old === 'number') {
    expect(Math.abs((actual as number) - old)).toBeLessThan(0.005);
    return;
  }
  if (old && typeof old === 'object') {
    for (const [key, item] of Object.entries(old)) expectWithinHalfTiyin((actual as Record<string, unknown>)[key], item);
  }
}

/** The rebuilt figure is the oracle's rounded to the tiyin (D6). */
function expectGolden(actual: unknown, old: unknown) {
  expectWithinHalfTiyin(actual, old);
  expect(actual).toStrictEqual(tiyin(old));
}

describe('golden: the totals formulas return what they returned before buildClubMoney', () => {
  it('the generated months cross both boundary days and every expense kind', () => {
    const months = MONTHS.map(([, month]) => month);
    const expenses = months.flatMap((month) => month.expenseRows);
    expect(new Set(months.flatMap((month) => month.purchaseRows.map((row) => row.date)))).toEqual(new Set(DAYS));
    expect(new Set(months.flatMap((month) => month.stockRows.map((row) => row.date)))).toEqual(new Set(DAYS));
    expect(expenses.some((row) => row.payment_source === 'bar' && isReservePaidExpense(row))).toBe(true);
    expect(expenses.some((row) => row.payment_source !== 'bar' && row.payment_method === 'usd')).toBe(true);
    expect(expenses.some((row) => row.paid_from_collected === true)).toBe(true);
    expect(months.some((month) => month.purchaseRows.some((row) => !Number.isInteger(row.cost_price)))).toBe(true);
  });

  it.each(MONTHS)('%s: Dashboard totals', (_, month) => {
    const args = [month.cashRows, month.stockRows, month.purchaseRows, month.expenseRows, month.products, month.debts, month.debtPayments, month.activeDebts, month.reserveMoves] as const;
    expectGolden(calculateDashboardTotals(...args), oldCalculateDashboardTotals(...args));
    // With the defaults the callers lean on (no payments, the period's debts as the snapshot, no reserve).
    expectGolden(
      calculateDashboardTotals(month.cashRows, month.stockRows, month.purchaseRows, month.expenseRows, month.products, month.debts),
      oldCalculateDashboardTotals(month.cashRows, month.stockRows, month.purchaseRows, month.expenseRows, month.products, month.debts),
    );
  });

  it.each(MONTHS)('%s: report totals of the month and of each day', (_, month) => {
    expectGolden(calculateFinancialReportTotals(reportInput(month)), oldCalculateFinancialReportTotals(reportInput(month)));
    for (const date of DAYS) {
      const day = reportInput(dayOf(month, date));
      expectGolden(calculateFinancialReportTotals(day), oldCalculateFinancialReportTotals(day));
    }
    const { manualIncome, stockRows, purchaseRows, expenseRows } = reportInput(month);
    const withoutDefaults = { manualIncome, stockRows, purchaseRows, expenseRows, shortageSalaryRows: [] };
    expectGolden(calculateFinancialReportTotals(withoutDefaults), oldCalculateFinancialReportTotals(withoutDefaults));
  });

  it.each(MONTHS)('%s: money left per method', (_, month) => {
    const args = [month.cashRows, month.expenseRows, month.debtPayments, month.exchanges, month.reserveMoves] as const;
    expect(calculateGameClubMoneyLeftByPaymentMethod(...args)).toStrictEqual(oldCalculateGameClubMoneyLeftByPaymentMethod(...args));
  });

  it.each(MONTHS)('%s: the Reports method breakdown, its days and bar money left', (_, month) => {
    const report = buildMoneyReport(month.cashRows, month.expenseRows, month.debtPayments, month.stockRows, month.purchaseRows, month.exchanges, month.reserveMoves);
    expectGolden(report.paymentMethods, oldBuildPaymentMethods(month.cashRows, month.expenseRows, month.debtPayments, month.exchanges, month.reserveMoves));
    // Bar money left is now calculateBarMoneyLeft, the Dashboard's own sum, to the last bit; the old
    // order of operations (sales - purchases - every bar expense + the reserve's) could differ from it
    // in the last binary digit when a unit cost has a fraction, never in a shown figure.
    const oldBarLeft = oldMoneyReportBarLeft(month.expenseRows, month.stockRows, month.purchaseRows, month.reserveMoves);
    expect(Math.abs(report.barLeft - oldBarLeft)).toBeLessThanOrEqual(1e-6);
    expect(Math.round(report.barLeft * 100)).toBe(Math.round(oldBarLeft * 100));
    expect(report.barLeft).toBe(calculateDashboardTotals(month.cashRows, month.stockRows, month.purchaseRows, month.expenseRows, [], [], [], [], month.reserveMoves).barIncome);
    if (month.purchaseRows.every((row) => Number.isInteger(row.cost_price))) expect(report.barLeft).toBe(oldBarLeft);
    for (const day of report.days) {
      const rows = dayOf(month, day.date);
      const methods = oldBuildPaymentMethods(rows.cashRows, rows.expenseRows.filter((row) => row.paid_from_collected !== true), rows.debtPayments, rows.exchanges);
      expectGolden({ cash: day.cash, terminal: day.terminal, card: day.card, playstation: day.playstation, total: day.total }, {
        cash: methods.cash.left,
        terminal: methods.terminal.left,
        card: methods.card.left,
        playstation: methods.playstation.left,
        total: Object.values(methods).reduce((sum, method) => sum + method.left, 0),
      });
    }
  });
});

describe('buildClubMoney', () => {
  const money = buildClubMoney({
    collected: reportInput(HAND_MONTH).manualIncome,
    debtIncome: sumDebtIncome(HAND_MONTH.debts),
    debtPaymentsCollected: 530_000,
    stockRows: HAND_MONTH.stockRows,
    purchaseRows: HAND_MONTH.purchaseRows,
    expenseRows: HAND_MONTH.expenseRows,
    reserveMoves: HAND_MONTH.reserveMoves,
    shortageSalaryRows: [],
  });

  it('keeps each side apart, and the reserve out of money left but in expenses and profit', () => {
    // 2 930 000 taken in + 450 000 new debts.
    expect(money.gameClubIncome).toBe(3_380_000);
    // Every expense the bar did not pay: the till's, collected money's and the reserve's (800 000 sums, 250 000 dollars).
    expect(money.gameClubExpenses).toBe(1_385_000);
    expect(money.gameClubProfit).toBe(1_995_000);
    // 2 930 000 + 530 000 debt payments - 1 385 000 + 1 050 000 the reserve paid - 1 600 000 put into the reserve.
    expect(money.gameClubMoneyLeft).toBe(1_525_000);
    expect(money.barExpenses).toBe(190_000);
    expect(money.totalExpenses).toBe(money.gameClubExpenses + money.barExpenses);
    // 1 July's purchase is before the deduction start; 2 and 3 July count.
    expect(money.stockPurchaseCost).toBeCloseTo(40 * 6_123.45 + 7 * 3_333.33, 6);
    expect(money.barMoneyLeft).toBeCloseTo(1_367_000 - money.stockPurchaseCost - 100_000 - 200_000, 6);
    expect(money.barProfit).toBeCloseTo(1_367_000 - 750_000.37 - 190_000, 6);
    expect(money.barUnitsSold).toBe(175);
  });

  it('takes shortages repaid from salary off the paying side\'s profit only, and shows the charge credit', () => {
    const shortageSalaryRows = [
      { date: '2026-07-02', amount: 30_000, payment_source: 'game_club' as const },
      { date: '2026-07-03', amount: 12_500, payment_source: 'bar' as const },
    ];
    const stockRows = HAND_MONTH.stockRows.map((row, index) => (index === 0 ? { ...row, charge_credit: 8_000 } : row));
    const withCharges = buildClubMoney({
      collected: reportInput(HAND_MONTH).manualIncome,
      debtIncome: sumDebtIncome(HAND_MONTH.debts),
      debtPaymentsCollected: 530_000,
      stockRows,
      purchaseRows: HAND_MONTH.purchaseRows,
      expenseRows: HAND_MONTH.expenseRows,
      reserveMoves: HAND_MONTH.reserveMoves,
      shortageSalaryRows,
    });
    expect(withCharges).toMatchObject({
      barChargedToStaff: 8_000,
      gameClubSalaryRepaidShortages: 30_000,
      barSalaryRepaidShortages: 12_500,
      gameClubProfit: money.gameClubProfit - 30_000,
      gameClubMoneyLeft: money.gameClubMoneyLeft,
      gameClubExpenses: money.gameClubExpenses,
      barProfit: money.barProfit - 12_500,
      barMoneyLeft: money.barMoneyLeft,
      barExpenses: money.barExpenses,
      totalExpenses: money.totalExpenses,
    });
    expect(money).toMatchObject({ barChargedToStaff: 0, gameClubSalaryRepaidShortages: 0, barSalaryRepaidShortages: 0 });
  });

  it('reads optional inputs as none', () => {
    const bare = buildClubMoney({ collected: 100, stockRows: [], purchaseRows: [], expenseRows: [{ amount: 30 }], shortageSalaryRows: [] });
    expect(bare).toMatchObject({ gameClubIncome: 100, gameClubExpenses: 30, gameClubProfit: 70, gameClubMoneyLeft: 70, barMoneyLeft: 0 });
  });

  it('gameClubMethodSums splits income, debt payments and the expenses a method paid', () => {
    expect(gameClubMethodSums(HAND_MONTH.cashRows, HAND_MONTH.expenseRows, HAND_MONTH.debtPayments)).toEqual({
      income: { cash: 1_900_000, terminal: 640_000, card: 310_000, playstation: 80_000 },
      debtPayments: { cash: 100_000, terminal: 400_000, card: 0, playstation: 30_000 },
      // Not the bar's, not the reserve's (sums or dollars); collected money's card bill counts.
      expenses: { cash: 150_000, terminal: 90_000, card: 70_000, playstation: 25_000 },
    });
  });
});
