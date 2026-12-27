import { buildBarSummary, type BarSummary } from './barSummary';
import {
  calculateDashboardTotals,
  gameClubExpensePaymentBucket,
  getAverageIncomeDayCounts,
  isBarPaidExpense,
  percentChange,
  sumGameClubRows,
  type DailyCashRow,
  type DashboardTotals,
  type DebtPaymentValueRow,
  type DebtValueRow,
  type ExpenseRow,
  type MoneyLeftByPaymentMethod,
  type SideComparisonRanges,
  type StockCountRow,
  type StockPurchaseCostRow,
} from './dashboardMetrics';
import { exchangeFlowByMethod, type MoneyExchangeRow } from './moneyExchanges';
import { QR_MONEY_METHOD, qrMoneyOf, type ShownMethod } from './qrMoney';
import { roundMoney } from './roundMoney';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import type { ShortageSalaryRow } from './shortageCharges';

/**
 * Financial analysis: where the selected period's money came from and where it
 * went. The game club and the bar are separate businesses, so their money is
 * never added together; each side has its own totals, derived from
 * calculateDashboardTotals:
 *
 *   game club: in = computers + PlayStation + new debts, spent = expenses paid from game club money
 *              + shortages repaid from its salaries (no cash)
 *   bar:       in = bar sales, spent = bar cost of goods sold (net of what charges to staff
 *              brought back) + expenses paid from bar money + shortages repaid from its salaries
 *   left      = in - spent, per side
 */

export interface AnalysisLedgers {
  cashRows: DailyCashRow[];
  stockRows: StockCountRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: ExpenseRow[];
  /** New debts dated inside the period (debt principal counts as income). */
  debtRows: DebtValueRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  /** Money moved into or out of the owner reserve in the period (156); kept out of money left. */
  reserveMoves?: ReserveMove[];
  /**
   * Shortages repaid from salary in the period (`fetchShortageSalaryRows`):
   * each side's profit, never its money (shortage-charge-bar-cost-credit.md).
   */
  shortageSalaryRows?: ShortageSalaryRow[];
}

export type IncomeSourceKey = 'computers' | 'playstation' | 'bar' | 'debts' | 'shortfall';
export type SpendingGroupKey = 'barCost' | 'gameClubExpenses' | 'barExpenses';

export const SPENDING_GROUPS: SpendingGroupKey[] = ['barCost', 'gameClubExpenses', 'barExpenses'];

/** Expense categories drawn on their own before the rest fold into "other". */
export const TOP_CATEGORY_COUNT = 7;
export const OTHER_CATEGORY = 'other';
/** Sankey target that is not an expense category. */
export const BAR_COST_TARGET = '__bar_cost';
/**
 * Shortages staff repaid from salary (228): a side's salary cost with no cash, drawn as its own
 * category beside the expense ones and never folded into cash `salary`. An expense category
 * name (`expenses.categories.salaryRepaidShortages`), but no expense row carries it.
 */
export const SALARY_REPAID_SHORTAGES_KEY = 'salaryRepaidShortages';

export interface SankeyNode {
  key: string;
  amount: number;
}

export interface CategoryAmount {
  category: string;
  amount: number;
  share: number;
  count: number;
}

export interface CategoryComparisonRow {
  category: string;
  current: number;
  previous: number;
  change: number;
  /** null when the category had no spending in the previous period. */
  changePct: number | null;
}

export interface DailyAnalysisRow {
  date: string;
  gameClubIncome: number;
  barSales: number;
  /** Cost of goods, already less `barChargedToStaff`. */
  barCost: number;
  /** What the day's shortages charged to staff took off bar cost (the stock rows' `charge_credit`, 228). */
  barChargedToStaff: number;
  gameClubExpenses: number;
  /** Shortages repaid from salaries the Game Club pays that day: lower its profit, no cash. */
  gameClubSalaryRepaidShortages: number;
  barExpenses: number;
  /** Shortages repaid from salaries the bar pays that day: lower its profit, no cash. */
  barSalaryRepaidShortages: number;
  /** The day's bar profit (`buildBarSummary` over the day's rows): sales - cost of goods - bar expenses - shortages repaid from bar salaries. */
  barProfit: number;
}

export interface PaymentMethodFlowRow {
  method: keyof MoneyLeftByPaymentMethod;
  income: number;
  /** The QR payments among `income`, on the method that holds them; absent while no entry has a QR amount. */
  qr?: number;
  expenses: number;
  /** Net money moved in (+) or out (-) by exchanges; PlayStation is never exchanged. */
  exchanged: number;
  /** Money this method received from exchanges, as a positive amount. */
  exchangedIn: number;
  /** Money this method gave to exchanges, as a positive amount. */
  exchangedOut: number;
  /** Net money put into the owner reserve from this method (156); already taken out of `left`. */
  reserved?: number;
  left: number;
}

/** What came in by a method as the panel draws it: one bar, or the method's own and QR's where it holds QR money. */
export function moneyInParts(row: PaymentMethodFlowRow): { method: ShownMethod; amount: number }[] {
  if (row.qr === undefined) return [{ method: row.method, amount: row.income }];
  return [{ method: row.method, amount: roundMoney(row.income - row.qr) }, { method: 'qr', amount: row.qr }];
}

/**
 * Methods shown in the payment-method panel: the club's enabled ones, plus any
 * method that moved money in the period (switched off later, or unassigned
 * expenses bucketed into it), so the rows still add up to the totals.
 */
export function visiblePaymentMethodRows(
  rows: PaymentMethodFlowRow[],
  enabledMethods: readonly string[],
): PaymentMethodFlowRow[] {
  return rows.filter((row) => enabledMethods.includes(row.method) || row.income !== 0 || row.expenses !== 0 || row.exchangedIn !== 0 || row.exchangedOut !== 0);
}

/** One side of the club; never summed with the other side. */
export interface SourceIndicators {
  income: number;
  spent: number;
  left: number;
  /** left / income, percent with one decimal, null without income. */
  marginPct: number | null;
  averageDailyIncome: number;
}

export interface AnalysisIndicators {
  gameClub: SourceIndicators;
  bar: SourceIndicators;
}

export interface FinancialAnalysis {
  totals: DashboardTotals;
  indicators: AnalysisIndicators;
  sources: Array<{ key: Exclude<IncomeSourceKey, 'shortfall'>; amount: number }>;
  categories: CategoryAmount[];
  /** Top categories plus a folded "other" row, for the donut and comparison. */
  topCategories: CategoryAmount[];
  largest: ExpenseRow[];
  daily: DailyAnalysisRow[];
  paymentMethods: PaymentMethodFlowRow[];
  /** Days each side counts for its daily average, through its latest entry; PlayStation uses the game club's. */
  dayCounts?: { gameClub: number; bar: number };
}

const sum = <T>(rows: T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);
const amountOf = (row: { amount?: number | null }) => Number(row.amount ?? 0);

function pct(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

function datesInRange(range: { from: string; to: string }): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${range.from}T00:00:00Z`);
  const end = new Date(`${range.to}T00:00:00Z`);
  while (cursor <= end && dates.length < 1000) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function analysisTotals(ledgers: AnalysisLedgers): DashboardTotals {
  return calculateDashboardTotals(
    ledgers.cashRows,
    ledgers.stockRows,
    ledgers.purchaseRows,
    ledgers.expenseRows,
    [],
    ledgers.debtRows,
    ledgers.debtPaymentRows,
    [],
    ledgers.reserveMoves ?? [],
    ledgers.shortageSalaryRows ?? [],
  );
}

export function groupExpensesByCategory(expenseRows: ExpenseRow[]): CategoryAmount[] {
  const byCategory = new Map<string, { amount: number; count: number }>();
  for (const row of expenseRows) {
    const category = row.category || OTHER_CATEGORY;
    const entry = byCategory.get(category) ?? { amount: 0, count: 0 };
    entry.amount += amountOf(row);
    entry.count += 1;
    byCategory.set(category, entry);
  }
  const total = sum(expenseRows, amountOf);
  return Array.from(byCategory, ([category, { amount, count }]) => ({
    category,
    amount,
    count,
    share: pct(amount, total) ?? 0,
  }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
}

export interface SideCategoryAmount extends CategoryAmount {
  side: 'game_club' | 'bar';
}

/**
 * Expenses by category for each side on its own: the game club and the bar are
 * separate businesses, so a category's share is of its own side's expenses,
 * never of both together. Game club rows come first, each side largest first.
 */
export function groupExpensesByCategoryPerSide(expenseRows: ExpenseRow[]): SideCategoryAmount[] {
  const bar = expenseRows.filter((row) => isBarPaidExpense(row));
  const gameClub = expenseRows.filter((row) => !isBarPaidExpense(row));
  return [
    ...groupExpensesByCategory(gameClub).map((row) => ({ ...row, side: 'game_club' as const })),
    ...groupExpensesByCategory(bar).map((row) => ({ ...row, side: 'bar' as const })),
  ];
}

/** Keep the largest categories and fold the rest (and any "other") into one row. */
export function foldCategories(categories: CategoryAmount[], limit = TOP_CATEGORY_COUNT): CategoryAmount[] {
  const named = categories.filter((row) => row.category !== OTHER_CATEGORY);
  const top = named.slice(0, limit);
  const rest = [...named.slice(limit), ...categories.filter((row) => row.category === OTHER_CATEGORY)];
  if (rest.length === 0) return top;
  return [
    ...top,
    {
      category: OTHER_CATEGORY,
      amount: sum(rest, (row) => row.amount),
      count: sum(rest, (row) => row.count),
      share: Math.round(sum(rest, (row) => row.share) * 10) / 10,
    },
  ];
}

export function buildCategoryComparison(current: ExpenseRow[], previous: ExpenseRow[]): CategoryComparisonRow[] {
  const currentByCategory = new Map(groupExpensesByCategory(current).map((row) => [row.category, row.amount]));
  const previousByCategory = new Map(groupExpensesByCategory(previous).map((row) => [row.category, row.amount]));
  const categories = new Set([...currentByCategory.keys(), ...previousByCategory.keys()]);
  return Array.from(categories, (category) => {
    const currentAmount = currentByCategory.get(category) ?? 0;
    const previousAmount = previousByCategory.get(category) ?? 0;
    return {
      category,
      current: currentAmount,
      previous: previousAmount,
      change: currentAmount - previousAmount,
      changePct: percentChange(currentAmount, previousAmount),
    };
  }).sort((a, b) => Math.max(b.current, b.previous) - Math.max(a.current, a.previous));
}

/** Income by source; computerIncome includes new debt principal, so it is split back out. */
export function incomeSources(totals: DashboardTotals): FinancialAnalysis['sources'] {
  return [
    { key: 'computers', amount: totals.computerIncome - totals.debtIncome },
    { key: 'playstation', amount: totals.playstationIncome },
    { key: 'bar', amount: totals.barSales },
    { key: 'debts', amount: totals.debtIncome },
  ];
}

/**
 * The bar's figures of each group of days inside `range`: `buildBarSummary`
 * once over each group's saved counts and bar-paid expenses, so a week's or a
 * month's figure is that stretch in one pass (D6), never a sum of days already
 * rounded. `keyOf` names a day's group (the day itself, its week, its month).
 * Groups without a count or a bar expense are left out.
 */
export function barSummariesBy(
  range: { from: string; to: string },
  ledgers: Pick<AnalysisLedgers, 'stockRows' | 'expenseRows' | 'shortageSalaryRows'>,
  keyOf: (date: string) => string,
): Map<string, BarSummary> {
  const stock = new Map<string, AnalysisLedgers['stockRows']>();
  const expenses = new Map<string, AnalysisLedgers['expenseRows']>();
  const repaid = new Map<string, ShortageSalaryRow[]>();
  const add = <T,>(groups: Map<string, T[]>, date: string, row: T) => {
    if (date < range.from || date > range.to) return;
    const key = keyOf(date);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  };
  for (const row of ledgers.stockRows) add(stock, row.date, row);
  for (const row of ledgers.expenseRows) if (isBarPaidExpense(row)) add(expenses, row.date, row);
  for (const row of ledgers.shortageSalaryRows ?? []) if (row.payment_source === 'bar') add(repaid, row.date, row);
  const keys = new Set([...stock.keys(), ...expenses.keys(), ...repaid.keys()]);
  return new Map([...keys].map((key) => [key, buildBarSummary({
    stockRows: stock.get(key), expenseRows: expenses.get(key), shortageSalaryRows: repaid.get(key) ?? [],
  })]));
}

export function buildDailyAnalysis(range: { from: string; to: string }, ledgers: AnalysisLedgers): DailyAnalysisRow[] {
  const rows = new Map(datesInRange(range).map((date) => [date, {
    date,
    gameClubIncome: 0,
    barSales: 0,
    barCost: 0,
    barChargedToStaff: 0,
    gameClubExpenses: 0,
    gameClubSalaryRepaidShortages: 0,
    barExpenses: 0,
    barSalaryRepaidShortages: 0,
    barProfit: 0,
  } satisfies DailyAnalysisRow]));
  const at = (date: string) => rows.get(date);

  for (const row of ledgers.cashRows) {
    const day = at(row.date);
    if (day) day.gameClubIncome += sumGameClubRows([row]).gameClubIncome;
  }
  for (const row of ledgers.debtRows) {
    const day = row.date ? at(row.date) : undefined;
    if (day) day.gameClubIncome += amountOf(row);
  }
  for (const row of ledgers.expenseRows) {
    const day = at(row.date);
    if (day && !isBarPaidExpense(row)) day.gameClubExpenses += amountOf(row);
  }
  for (const row of ledgers.shortageSalaryRows ?? []) {
    const day = at(row.date);
    if (day && row.payment_source === 'game_club') day.gameClubSalaryRepaidShortages += row.amount;
  }
  // Each day's bar figures from the one bar function, over that day's counts and bar expenses.
  for (const [date, bar] of barSummariesBy(range, ledgers, (day) => day)) {
    const day = at(date);
    if (!day) continue;
    day.barSales = bar.sales;
    day.barCost = bar.goodsCost;
    day.barChargedToStaff = bar.chargedToStaff;
    day.barExpenses = bar.expenses;
    day.barSalaryRepaidShortages = bar.salaryRepaidShortages;
    day.barProfit = bar.profit;
  }

  return Array.from(rows.values());
}

/**
 * Game Club money by payment method: collections and debt payments in,
 * game-club-paid expenses out, exchanges moved between methods. `left` equals
 * calculateGameClubMoneyLeftByPaymentMethod for the same rows.
 */
export function buildPaymentMethodFlow(ledgers: AnalysisLedgers, exchangeRows: MoneyExchangeRow[] = []): PaymentMethodFlowRow[] {
  const flow: Record<PaymentMethodFlowRow['method'], { income: number; expenses: number }> = {
    cash: { income: 0, expenses: 0 },
    terminal: { income: 0, expenses: 0 },
    card: { income: 0, expenses: 0 },
    playstation: { income: 0, expenses: 0 },
  };
  const collected = sumGameClubRows(ledgers.cashRows);
  // QR money is in the method that holds it (`QR_MONEY_METHOD`), as in `gameClubMethodSums`.
  flow.cash.income += collected.cashIncome + qrMoneyOf('cash', collected.qrIncome);
  flow.terminal.income += collected.terminalIncome + qrMoneyOf('terminal', collected.qrIncome);
  flow.card.income += collected.cardIncome + qrMoneyOf('card', collected.qrIncome);
  flow.playstation.income += collected.playstationIncome + qrMoneyOf('playstation', collected.qrIncome);
  for (const payment of ledgers.debtPaymentRows) flow[gameClubExpensePaymentBucket(payment.payment_method)].income += amountOf(payment);
  for (const expense of ledgers.expenseRows) {
    // The reserve paid its purchases, not a method (156).
    if (expense.payment_source === 'bar' || isReservePaidExpense(expense)) continue;
    flow[gameClubExpensePaymentBucket(expense.payment_method)].expenses += amountOf(expense);
  }
  const exchanges = exchangeFlowByMethod(exchangeRows);
  return (Object.keys(flow) as PaymentMethodFlowRow['method'][]).map((method) => {
    const exchangedIn = method === 'playstation' ? 0 : exchanges[method].in;
    const exchangedOut = method === 'playstation' ? 0 : exchanges[method].out;
    const exchanged = exchangedIn - exchangedOut;
    const reserved = reservedNetBy(ledgers.reserveMoves ?? [], 'game_club', method);
    return {
      method, ...flow[method], ...(method === QR_MONEY_METHOD && collected.qrIncome !== undefined ? { qr: collected.qrIncome } : {}), exchanged, exchangedIn, exchangedOut, ...(reserved === 0 ? {} : { reserved }),
      left: flow[method].income - flow[method].expenses + exchanged - reserved,
    };
  });
}

/**
 * Game club money: collections and new debts in, expenses paid from game club
 * money and shortages repaid from its salaries (no cash) out; left is its profit.
 */
export function gameClubFlow(totals: DashboardTotals): { income: number; spent: number; left: number } {
  const income = totals.gameClubIncome;
  const spent = totals.gameClubExpenses + totals.gameClubSalaryRepaidShortages;
  return { income, spent, left: income - spent };
}

/**
 * Bar money: sales in; cost of goods sold (net of what charges to staff
 * brought back), expenses paid from bar money and shortages repaid from its
 * salaries out; left is bar profit (`buildBarSummary`).
 */
export function barFlow(totals: DashboardTotals): { income: number; spent: number; left: number } {
  return { income: totals.barSales, spent: totals.barCost + totals.barExpenses + totals.barSalaryRepaidShortages, left: totals.barProfit };
}

function sourceIndicators(flow: { income: number; spent: number; left: number }, days: number): SourceIndicators {
  return {
    ...flow,
    marginPct: pct(flow.left, flow.income),
    averageDailyIncome: Math.round(flow.income / days),
  };
}

/** Day counts are per business; see getAverageIncomeDayCounts for the shared definition. */
export function buildAnalysisIndicators(
  totals: DashboardTotals,
  dayCounts: { gameClub: number; bar: number },
): AnalysisIndicators {
  return {
    gameClub: sourceIndicators(gameClubFlow(totals), Math.max(1, dayCounts.gameClub)),
    bar: sourceIndicators(barFlow(totals), Math.max(1, dayCounts.bar)),
  };
}

export function buildFinancialAnalysis(
  range: { from: string; to: string },
  ledgers: AnalysisLedgers,
  options: { largestCount?: number; exchangeRows?: MoneyExchangeRow[] } = {},
): FinancialAnalysis {
  const totals = analysisTotals(ledgers);
  const categories = groupExpensesByCategory(ledgers.expenseRows);
  const topCategories = foldCategories(categories);
  const dayCounts = getAverageIncomeDayCounts(range, ledgers);
  return {
    totals,
    // Same "average daily income" as the dashboard: each side through its latest entry.
    indicators: buildAnalysisIndicators(totals, dayCounts),
    dayCounts,
    sources: incomeSources(totals),
    categories,
    topCategories,
    largest: [...ledgers.expenseRows]
      .sort((a, b) => amountOf(b) - amountOf(a) || b.date.localeCompare(a.date))
      .slice(0, options.largestCount ?? 8),
    daily: buildDailyAnalysis(range, ledgers),
    paymentMethods: buildPaymentMethodFlow(ledgers, options.exchangeRows),
  };
}

/** The ledger rows dated inside `range` (purchases are not part of the analysis). */
export function ledgersInRange(ledgers: AnalysisLedgers, range: { from: string; to: string }): AnalysisLedgers {
  const inRange = <T extends { date?: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.date !== undefined && row.date >= range.from && row.date <= range.to);
  return {
    cashRows: inRange(ledgers.cashRows),
    stockRows: inRange(ledgers.stockRows),
    purchaseRows: [],
    expenseRows: inRange(ledgers.expenseRows),
    debtRows: inRange(ledgers.debtRows),
    debtPaymentRows: inRange(ledgers.debtPaymentRows),
    reserveMoves: inRange(ledgers.reserveMoves ?? []),
    shortageSalaryRows: inRange(ledgers.shortageSalaryRows ?? []),
  };
}

/** One side's "vs last month": its figures over each compared stretch (getSideComparisonRanges). */
export interface SideComparison {
  now: SourceIndicators;
  before: SourceIndicators;
  nowTotals: DashboardTotals;
  beforeTotals: DashboardTotals;
}

/**
 * Each side's figures over its own compared stretches, from ledgers that
 * cover both. Read only the side's own figures: the game club's from
 * `gameClub`, the bar's from `bar`.
 */
export function buildSideComparisons(
  ledgers: AnalysisLedgers,
  ranges: { gameClub: SideComparisonRanges; bar: SideComparisonRanges },
): { gameClub: SideComparison; bar: SideComparison } {
  const over = (range: { from: string; to: string }) => {
    const rows = ledgersInRange(ledgers, range);
    const totals = analysisTotals(rows);
    return { totals, indicators: buildAnalysisIndicators(totals, getAverageIncomeDayCounts(range, rows)) };
  };
  const gameClubNow = over(ranges.gameClub.current);
  const gameClubBefore = over(ranges.gameClub.previous);
  const barNow = over(ranges.bar.current);
  const barBefore = over(ranges.bar.previous);
  return {
    gameClub: {
      now: gameClubNow.indicators.gameClub,
      before: gameClubBefore.indicators.gameClub,
      nowTotals: gameClubNow.totals,
      beforeTotals: gameClubBefore.totals,
    },
    bar: {
      now: barNow.indicators.bar,
      before: barBefore.indicators.bar,
      nowTotals: barNow.totals,
      beforeTotals: barBefore.totals,
    },
  };
}

export interface PlaystationDayRow {
  date: string;
  /** PlayStation money collected that day. */
  amount: number;
  /** PlayStation money from the period's first day through this one. */
  running: number;
}

/**
 * PlayStation money day by day through `throughDate`, with its running total.
 * It is collected with each day's cash, so it reads the same cash rows as
 * Game Club income; days after `throughDate` have no data yet and are left out.
 */
export function buildPlaystationDaily(
  range: { from: string; to: string },
  cashRows: readonly DailyCashRow[],
  throughDate: string,
): PlaystationDayRow[] {
  const byDate = new Map<string, number>();
  for (const row of cashRows) byDate.set(row.date, (byDate.get(row.date) ?? 0) + Number(row.playstation_income ?? 0));
  let running = 0;
  return datesInRange(range)
    .filter((date, index) => index === 0 || date <= throughDate)
    .map((date) => {
      const amount = byDate.get(date) ?? 0;
      running += amount;
      return { date, amount, running };
    });
}

export interface MonthlyAnalysisRow {
  month: string;
  gameClubIncome: number;
  gameClubLeft: number;
  barSales: number;
  barLeft: number;
}

/** Each side's money in and money left for each of the last `count` calendar months. */
export function buildMonthlyAnalysis(
  businessToday: string,
  ledgers: Omit<AnalysisLedgers, 'purchaseRows' | 'debtPaymentRows'>,
  count = 12,
): MonthlyAnalysisRow[] {
  const [year, month] = businessToday.split('-').map(Number);
  const current = year * 12 + month - 1;
  return Array.from({ length: count }, (_, index) => {
    const absolute = current - count + 1 + index;
    const key = `${Math.floor(absolute / 12)}-${String((absolute % 12) + 1).padStart(2, '0')}`;
    const inMonth = <T extends { date?: string }>(rows: T[]) => rows.filter((row) => row.date?.startsWith(key));
    const totals = analysisTotals({
      cashRows: inMonth(ledgers.cashRows),
      stockRows: inMonth(ledgers.stockRows),
      purchaseRows: [],
      expenseRows: inMonth(ledgers.expenseRows),
      debtRows: inMonth(ledgers.debtRows),
      debtPaymentRows: [],
      shortageSalaryRows: inMonth(ledgers.shortageSalaryRows ?? []),
    });
    const gameClub = gameClubFlow(totals);
    const bar = barFlow(totals);
    return {
      month: `${key}-01`,
      gameClubIncome: gameClub.income,
      gameClubLeft: gameClub.left,
      barSales: bar.income,
      barLeft: bar.left,
    };
  });
}

/** Earliest dated row across the analysis ledgers, or null when the club has none. */
export function firstLedgerDate(ledgers: Omit<AnalysisLedgers, 'purchaseRows'>): string | null {
  let first: string | null = null;
  for (const rows of [ledgers.cashRows, ledgers.stockRows, ledgers.expenseRows, ledgers.debtRows, ledgers.debtPaymentRows]) {
    for (const row of rows as Array<{ date?: string }>) {
      if (row.date && (first === null || row.date < first)) first = row.date;
    }
  }
  return first;
}

/** Calendar months from `from` through `to`, both included (at least one). */
export function monthsSpanned(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  return Math.max(1, (toYear * 12 + toMonth) - (fromYear * 12 + fromMonth) + 1);
}

export interface OverallSideSummary {
  /** Average monthly profit over every finished month in the history, empty months included. */
  averageMonthlyProfit: number;
  best: { month: string; profit: number } | null;
  worst: { month: string; profit: number } | null;
  /** Months that ended with a loss. */
  lossMonths: number;
}

/**
 * Average, best and worst month of each side's profit; the sides are never
 * combined. `unfinishedMonth` (YYYY-MM, the business month still running) is
 * left out of all four: half a month is not a month. `months` still counts
 * every month of the history.
 */
export function buildOverallSummary(
  rows: MonthlyAnalysisRow[],
  unfinishedMonth?: string,
): { months: number; gameClub: OverallSideSummary; bar: OverallSideSummary } {
  const finished = rows.filter((row) => row.month.slice(0, 7) !== unfinishedMonth);
  const side = (profitOf: (row: MonthlyAnalysisRow) => number, incomeOf: (row: MonthlyAnalysisRow) => number): OverallSideSummary => {
    const active = finished.filter((row) => incomeOf(row) !== 0 || profitOf(row) !== 0);
    const pick = (better: (a: number, b: number) => boolean) => active.reduce<OverallSideSummary['best']>(
      (found, row) => (found === null || better(profitOf(row), found.profit) ? { month: row.month, profit: profitOf(row) } : found),
      null,
    );
    return {
      averageMonthlyProfit: finished.length ? Math.round(finished.reduce((sum, row) => sum + profitOf(row), 0) / finished.length) : 0,
      best: pick((a, b) => a > b),
      worst: pick((a, b) => a < b),
      lossMonths: active.filter((row) => profitOf(row) < 0).length,
    };
  };
  return {
    months: rows.length,
    gameClub: side((row) => row.gameClubLeft, (row) => row.gameClubIncome),
    bar: side((row) => row.barLeft, (row) => row.barSales),
  };
}

export interface CategoryDetail {
  category: string;
  /** Newest first. */
  rows: ExpenseRow[];
  total: number;
  count: number;
  average: number;
  previousTotal: number;
  changePct: number | null;
  /** Share of all expenses in the period, percent. */
  share: number | null;
  gameClubTotal: number;
  barTotal: number;
}

/**
 * Payments behind one slice of the analysis. The folded "other" slice holds
 * every category outside the named top categories, including "other" itself.
 */
export function buildCategoryDetail(
  category: string,
  current: ExpenseRow[],
  previous: ExpenseRow[],
  topCategories: CategoryAmount[],
): CategoryDetail {
  const named = new Set(topCategories.map((row) => row.category).filter((key) => key !== OTHER_CATEGORY));
  const matches = (row: ExpenseRow) => (
    category === OTHER_CATEGORY ? !named.has(row.category || OTHER_CATEGORY) : row.category === category
  );
  const rows = current
    .filter(matches)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  const total = sum(rows, amountOf);
  const previousTotal = sum(previous.filter(matches), amountOf);
  const barTotal = sum(rows.filter((row) => row.payment_source === 'bar'), amountOf);
  return {
    category,
    rows,
    total,
    count: rows.length,
    average: rows.length ? Math.round(total / rows.length) : 0,
    previousTotal,
    changePct: percentChange(total, previousTotal),
    share: pct(total, sum(current, amountOf)),
    gameClubTotal: total - barTotal,
    barTotal,
  };
}
