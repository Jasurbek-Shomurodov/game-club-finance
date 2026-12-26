import {
  calculateGameClubDayByPaymentMethod,
  calculateGameClubMoneyLeftByPaymentMethod,
  gameClubExpensePaymentBucket,
  gameClubMethodSums,
  isDollarExpense,
  isBarPaidExpense,
  isCollectedPaidExpense,
  type DailyCashRow,
  type DebtPaymentValueRow,
  type ExpenseRow,
  type MoneyLeftByPaymentMethod,
} from './dashboardMetrics';
import { dayIncomeAndReceived } from './dayIncome';
import { exchangeFlowByMethod, heldDollars, type DollarExpenseRow, type ExchangeMethod, type MoneyExchangeRow } from './moneyExchanges';
import { QR_MONEY_METHOD, qrIncomeOf, sumQrIncome } from './qrMoney';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import { roundMoney, roundMoneyFields } from './roundMoney';
import { buildBarSummary, type BarSalesRow, type StockPurchaseCostRow } from './barSummary';

export interface MoneyReportPaymentBreakdown {
  /**
   * Money carried into the period from before its first day, already in
   * `left`. Reports counts only the period's own days, so it is 0.
   */
  opening: number;
  collected: number;
  expenses: number;
  /** Net money moved in (+) or out (-) by exchanges; PlayStation is never exchanged. */
  exchanged: number;
  /** Money this method received from exchanges, as a positive amount. */
  exchangedIn: number;
  /** Money this method gave to exchanges, as a positive amount. */
  exchangedOut: number;
  /** The part of `collected` that is QR payments (`QR_MONEY_METHOD`'s breakdown only); absent when no day has the QR field. */
  qrCollected?: number;
  /** Net money put into the owner reserve from this method (156); already taken out of `left`. */
  reserved?: number;
  left: number;
}

export interface MoneyReportActivity {
  id: string | null;
  source: 'daily_cash' | 'debt_payment' | 'expense' | 'exchange';
  kind: 'income' | 'debt_payment' | 'expense' | 'exchange';
  category: string | null;
  /** Positive values are collections; negative values are deductions. */
  amount: number;
  paymentMethod: string | null;
  paymentSource?: 'game_club' | 'bar' | null;
  /** Only on an expense the owner reserve paid (`paid_from_reserve`, 136); absent otherwise. */
  paidFromReserve?: boolean;
  comment: string | null;
  createdAt: string | null;
  createdByName?: string | null;
  paymentBreakdown?: {
    cash: number;
    terminal: number;
    card: number;
    playstation: number;
    /** The day's QR payments, apart from Terminal; absent on a day without the QR field. */
    qr?: number;
  };
  /** Only on expenses paid from the club's dollars (124): dollars spent and the rate they were booked at. */
  dollars?: { amount: number; rate: number };
  /** Only on exchanges, whose `amount` is 0: they move money rather than add or remove it. */
  exchange?: {
    from: ExchangeMethod;
    to: ExchangeMethod;
    fromAmount: number;
    toAmount: number;
    rate: number | null;
  };
}

export interface MoneyReportDay {
  date: string;
  /**
   * Each method's Game Club till money left for the day: what came in less
   * what the till paid. An expense paid out of collected money (169) or the
   * reserve took nothing from the till, so it does not lower these or `total`
   * (owner's rule, 11 Dec 2026); it is still under `gameClubExpenses`.
   */
  cash: number;
  terminal: number;
  card: number;
  playstation: number;
  /** The day's QR income, already inside `received` and the method that holds it; absent without the QR field. */
  qr?: number;
  /**
   * Game-club money left for the day: income minus the expenses the Game Club
   * till paid (a purchase the reserve or collected money paid is not one), minus dollars bought, which
   * go into the reserve. Deposits and returns are made per month, so they show
   * on the period's method cards, not on a day. UZS exchanges do not change it.
   */
  total: number;
  /**
   * Money in that day: the daily cash entries' methods and PlayStation plus
   * the debt payments received (`dayIncomeAndReceived`, D8). The day's figure.
   */
  received: number;
  /** Earned that day: the takings plus the debts written that day (`dayIncomeAndReceived`, D8). */
  income: number;
  /** Principal of the debts written that day: income, not money in ("On debt"). */
  debtsWritten: number;
  /** Every expense recorded on the day, whichever money paid it. */
  expenses: number;
  /**
   * Expenses paid from game-club money (not the Bar or the reserve): the till's
   * and collected money's. Only the till's are deducted from `total`.
   */
  gameClubExpenses: number;
  /** Expenses paid from bar money; they reduce bar cash, not `total`. */
  barExpenses: number;
  /** Bar sales of the day's saved stock count; bar money, never part of `income` or `total`. */
  barSales: number;
  /** Stock bought for the bar that day at cost (`buildBarSummary`'s `purchases`); bar money, never part of `total`. */
  barPurchases: number;
  /**
   * The bar till's money left for the day: `barSales` minus `barPurchases` minus
   * the bar expenses, leaving out what the reserve paid and what collected bar
   * money paid (stock or expenses: it never left the till, owner's rule 12 Dec
   * 2026). Reserve moves are per period, not per day.
   */
  barLeft: number;
  activities: MoneyReportActivity[];
}

/** Game-club and bar money are separate businesses and are never added together. */
export interface MoneyReport {
  totalCollected: number;
  /**
   * Expenses Game Club money paid (the till and collected money); a purchase the
   * reserve paid is not one (156). Collected minus these is `gameClubLeft`.
   */
  gameClubExpenses: number;
  /**
   * Every Game Club expense, whichever money paid it: the "Game club expenses"
   * figure the Dashboard, Financial Analysis and the reports show.
   */
  gameClubAllExpenses: number;
  /** The part of `gameClubAllExpenses` the owner reserve paid, in UZS or in dollars. */
  gameClubReservePaidExpenses: number;
  /** Expenses paid from bar money. */
  barExpenses: number;
  /** Bar sales of the period's saved stock counts; never added to Game Club figures. */
  barSales: number;
  /** Stock bought for the bar in the period at cost, as bar money left deducts it. */
  barPurchases: number;
  /**
   * Game-club money collected minus the expenses it paid, minus what it put into
   * the owner reserve (156). The reserve is the owner's own money: dollars bought
   * go into it, and a purchase it paid takes nothing from Game Club. Exchanges
   * between UZS methods never change it. Matches the dashboard headline.
   */
  gameClubLeft: number;
  barLeft: number;
  paymentMethods: Record<keyof MoneyLeftByPaymentMethod, MoneyReportPaymentBreakdown>;
  /** Dollars bought minus dollars sold and spent in the period; never added to UZS figures. */
  usd: number;
  days: MoneyReportDay[];
}

export interface MoneyReportCashRow extends DailyCashRow {
  id?: string;
  comment?: string | null;
}

export interface MoneyReportDebtPaymentRow extends DebtPaymentValueRow {
  id?: string;
  comment?: string | null;
  created_at?: string;
  created_by?: string | null;
  /** The recording member's name; absent when the author was not looked up. */
  creator_name?: string | null;
}

/** A debt written in the period (`new_debts`): its principal is that day's income, not money in (D8). */
export interface MoneyReportDebtRow {
  id?: string;
  date: string;
  amount: number;
}

/** A stock purchase collected bar money paid (203): its day and cost. */
export interface CollectedPaidBarPurchase {
  date: string;
  amount: number;
}

/**
 * The stock purchases collected bar money paid, from collected money's moves:
 * its `expense` moves on the bar line that are not one of the given expenses
 * (`get_collected_money_moves` lists both kinds as `expense`, 203).
 */
export function collectedPaidBarPurchases(
  collectedMoves: readonly { kind: string; id: string; date: string; method: string; amount: number }[],
  expenseRows: readonly Pick<ExpenseRow, 'id'>[],
): CollectedPaidBarPurchase[] {
  const expenseIds = new Set(expenseRows.map((row) => row.id));
  return collectedMoves
    .filter((move) => move.kind === 'expense' && move.method === 'bar' && !expenseIds.has(move.id))
    .map((move) => ({ date: move.date, amount: Math.abs(Number(move.amount ?? 0)) }));
}

export interface MoneyReportBarSalesRow extends BarSalesRow {
  date: string;
}

export type MoneyReportCategoryFilter =
  | 'all'
  /** Everything the game club took in: daily income and debt payments (the "total collected" figure). */
  | 'money_in'
  | 'income'
  | 'debt_payment'
  | 'expense'
  | 'exchange'
  | `expense:${string}`;

/** Every figure of a method's breakdown, each rounded to the tiyin (D6). */
const BREAKDOWN_FIELDS = [
  'opening', 'collected', 'qrCollected', 'expenses', 'exchanged', 'exchangedIn', 'exchangedOut', 'reserved', 'left',
] as const satisfies readonly (keyof MoneyReportPaymentBreakdown)[];

/** Every money figure of a day, each rounded to the tiyin (D6). */
const DAY_FIELDS = [
  'cash', 'terminal', 'card', 'playstation', 'qr', 'total', 'received', 'income', 'debtsWritten', 'expenses', 'gameClubExpenses', 'barExpenses',
  'barSales', 'barPurchases', 'barLeft',
] as const satisfies readonly (keyof MoneyReportDay)[];

function buildPaymentMethods(
  cashRows: DailyCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: DebtPaymentValueRow[],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
): MoneyReport['paymentMethods'] {
  // The same per-method sums the money left is built from; collected counts the debt payments received.
  const { income, debtPayments, expenses, qrIncome } = gameClubMethodSums(cashRows, expenseRows, debtPaymentRows);
  const collected: MoneyLeftByPaymentMethod = {
    cash: income.cash + debtPayments.cash,
    terminal: income.terminal + debtPayments.terminal,
    card: income.card + debtPayments.card,
    playstation: income.playstation + debtPayments.playstation,
  };

  const left = calculateGameClubMoneyLeftByPaymentMethod(cashRows, expenseRows, debtPaymentRows, exchangeRows, reserveMoves);
  // Only set when money moved, so methods without reserve activity read as before.
  const reservedField = (key: keyof MoneyLeftByPaymentMethod) => {
    const reserved = reservedNetBy(reserveMoves, 'game_club', key);
    return reserved === 0 ? {} : { reserved };
  };
  // Named on its own inside the method that holds it, so nobody looks for it in the slip.
  const qrField = (key: keyof MoneyLeftByPaymentMethod) => (
    qrIncome === undefined || key !== QR_MONEY_METHOD ? {} : { qrCollected: qrIncome }
  );
  const flow = exchangeFlowByMethod(exchangeRows);
  const method = (key: 'cash' | 'terminal' | 'card'): MoneyReportPaymentBreakdown => roundMoneyFields({
    opening: 0,
    collected: collected[key],
    ...qrField(key),
    expenses: expenses[key],
    exchanged: flow[key].in - flow[key].out,
    exchangedIn: flow[key].in,
    exchangedOut: flow[key].out,
    ...reservedField(key),
    left: left[key],
  }, BREAKDOWN_FIELDS);

  return {
    cash: method('cash'),
    terminal: method('terminal'),
    card: method('card'),
    playstation: roundMoneyFields({
      opening: 0,
      collected: collected.playstation,
      ...qrField('playstation'),
      expenses: expenses.playstation,
      exchanged: 0,
      exchangedIn: 0,
      exchangedOut: 0,
      ...reservedField('playstation'),
      left: left.playstation,
    }, BREAKDOWN_FIELDS),
  };
}

/**
 * Expenses Game Club money paid: neither the Bar nor the owner reserve (156).
 * It is what the method cards deduct, so collected minus it is `gameClubLeft`
 * when nothing went into the reserve.
 */
function sumGameClubPaidExpenses(rows: readonly ExpenseRow[]): number {
  return rows.reduce(
    (sum, row) => (row.payment_source === 'bar' || isReservePaidExpense(row) ? sum : sum + Number(row.amount ?? 0)),
    0,
  );
}

/** Game Club expenses the owner reserve paid (UZS or dollars): booked as expenses, but no Game Club money left (156). */
function sumGameClubReservePaidExpenses(rows: readonly ExpenseRow[]): number {
  return rows.reduce(
    (sum, row) => (row.payment_source !== 'bar' && isReservePaidExpense(row) ? sum + Number(row.amount ?? 0) : sum),
    0,
  );
}

/**
 * Sum of the methods' money left. UZS moved between methods nets to zero;
 * UZS sent into dollars went into the owner reserve (143, 156), so it left
 * Game Club money, and dollars sold come back into it.
 */
function gameClubLeftOf(methods: MoneyReport['paymentMethods']): number {
  return roundMoney(Object.values(methods).reduce((sum, method) => sum + method.left, 0));
}

function buildDailyActivities(
  cashRows: MoneyReportCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: MoneyReportDebtPaymentRow[],
  exchangeRows: MoneyExchangeRow[] = [],
): MoneyReportActivity[] {
  const activities: MoneyReportActivity[] = [];

  cashRows.forEach((row) => {
    const qr = qrIncomeOf(row);
    const paymentBreakdown = {
      cash: Number(row.cash_income ?? 0),
      terminal: Number(row.terminal_income ?? 0),
      card: Number(row.card_income ?? 0),
      playstation: Number(row.playstation_income ?? 0),
      ...(qr === null ? {} : { qr }),
    };
    activities.push({
      id: row.id ?? null,
      source: 'daily_cash',
      kind: 'income',
      category: null,
      amount: Object.values(paymentBreakdown).reduce((sum, amount) => sum + amount, 0),
      paymentMethod: null,
      comment: row.comment ?? null,
      createdAt: row.created_at ?? null,
      ...(row.creator_name !== undefined ? { createdByName: row.creator_name } : {}),
      paymentBreakdown,
    });
  });

  debtPaymentRows.forEach((row) => {
    activities.push({
      id: row.id ?? null,
      source: 'debt_payment',
      kind: 'debt_payment',
      category: null,
      amount: Number(row.amount ?? 0),
      paymentMethod: row.payment_method,
      comment: row.comment ?? null,
      createdAt: row.created_at ?? null,
      ...(row.creator_name !== undefined ? { createdByName: row.creator_name } : {}),
    });
  });

  expenseRows
    .sort((rowA, rowB) => rowA.created_at.localeCompare(rowB.created_at))
    .forEach((row) => {
      activities.push({
        id: row.id,
        source: 'expense',
        kind: 'expense',
        category: row.category || 'other',
        amount: -Number(row.amount ?? 0),
        paymentMethod: row.payment_method ?? null,
        paymentSource: row.payment_source ?? null,
        ...(row.paid_from_reserve === true ? { paidFromReserve: true } : {}),
        ...(isDollarExpense(row) && row.usd_amount != null && row.usd_rate != null
          ? { dollars: { amount: Number(row.usd_amount), rate: Number(row.usd_rate) } }
          : {}),
        comment: row.comment,
        createdAt: row.created_at,
        ...(row.creator_name !== undefined ? { createdByName: row.creator_name } : {}),
      });
    });

  [...exchangeRows]
    .sort((rowA, rowB) => (rowA.created_at ?? '').localeCompare(rowB.created_at ?? ''))
    .forEach((row) => {
      activities.push({
        id: row.id,
        source: 'exchange',
        kind: 'exchange',
        category: null,
        amount: 0,
        paymentMethod: null,
        comment: row.comment || null,
        createdAt: row.created_at ?? null,
        ...(row.creator_name !== undefined ? { createdByName: row.creator_name } : {}),
        exchange: {
          from: row.from_method,
          to: row.to_method,
          fromAmount: Number(row.from_amount),
          toAmount: Number(row.to_amount),
          rate: row.rate === null ? null : Number(row.rate),
        },
      });
    });

  return activities;
}

/** Rows by their date, in their order. */
function groupRowsByDate<T extends { date: string }>(rows: readonly T[]): Map<string, T[]> {
  const byDate = new Map<string, T[]>();
  for (const row of rows) {
    const group = byDate.get(row.date);
    if (group) group.push(row);
    else byDate.set(row.date, [row]);
  }
  return byDate;
}

export function buildMoneyReport(
  cashRows: MoneyReportCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: MoneyReportDebtPaymentRow[] = [],
  barSalesRows: MoneyReportBarSalesRow[] = [],
  stockPurchaseRows: StockPurchaseCostRow[] = [],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
  collectedPaidBarPurchases: readonly CollectedPaidBarPurchase[] = [],
  debtRows: readonly MoneyReportDebtRow[] = [],
): MoneyReport {
  const paymentMethods = buildPaymentMethods(cashRows, expenseRows, debtPaymentRows, exchangeRows, reserveMoves);
  const usd = heldDollars(exchangeRows, expenseRows);
  const totalCollected = Object.values(paymentMethods)
    .reduce((sum, method) => sum + method.collected, 0);
  const gameClubLeft = gameClubLeftOf(paymentMethods);
  const gameClubExpenses = sumGameClubPaidExpenses(expenseRows);
  const gameClubReservePaidExpenses = sumGameClubReservePaidExpenses(expenseRows);
  // The period's bar figures from the one bar function: bar purchases the reserve paid take
  // nothing from the Bar, money it put in left it (156).
  // Money only: the report shows no bar profit, so shortages repaid from salary (no cash) do not enter.
  const bar = buildBarSummary({ stockRows: barSalesRows, purchaseRows: stockPurchaseRows, expenseRows, reserveMoves, shortageSalaryRows: [] });
  const barSalesByDate = groupRowsByDate(barSalesRows);
  const barPurchasesByDate = groupRowsByDate(stockPurchaseRows);
  const collectedPaidPurchasesByDate = groupRowsByDate(collectedPaidBarPurchases);
  const dates = Array.from(new Set([
    ...cashRows.map((row) => row.date),
    ...expenseRows.map((row) => row.date),
    ...debtPaymentRows.map((row) => row.date),
    ...exchangeRows.map((row) => row.date),
    // A day a debt was written is a day of the report, even with no entry: its income is the debt (D8).
    ...debtRows.map((row) => row.date),
  ])).sort((a, b) => b.localeCompare(a));

  const cashByDate = new Map<string, MoneyReportCashRow[]>();
  const expensesByDate = new Map<string, ExpenseRow[]>();
  const debtPaymentsByDate = new Map<string, MoneyReportDebtPaymentRow[]>();
  const exchangesByDate = new Map<string, MoneyExchangeRow[]>();
  const debtsByDate = new Map<string, MoneyReportDebtRow[]>();
  for (const row of debtRows) {
    const rows = debtsByDate.get(row.date) ?? [];
    rows.push(row);
    debtsByDate.set(row.date, rows);
  }
  for (const row of exchangeRows) {
    const rows = exchangesByDate.get(row.date) ?? [];
    rows.push(row);
    exchangesByDate.set(row.date, rows);
  }
  for (const row of cashRows) {
    const rows = cashByDate.get(row.date) ?? [];
    rows.push(row);
    cashByDate.set(row.date, rows);
  }
  for (const row of expenseRows) {
    const rows = expensesByDate.get(row.date) ?? [];
    rows.push(row);
    expensesByDate.set(row.date, rows);
  }
  for (const row of debtPaymentRows) {
    const rows = debtPaymentsByDate.get(row.date) ?? [];
    rows.push(row);
    debtPaymentsByDate.set(row.date, rows);
  }

  const days = dates.map((date) => {
    const dayCashRows = cashByDate.get(date) ?? [];
    const dayExpenseRows = expensesByDate.get(date) ?? [];
    const dayDebtPaymentRows = debtPaymentsByDate.get(date) ?? [];
    const dayExchangeRows = exchangesByDate.get(date) ?? [];
    // Money in and income that day: the one day function the Dashboard's day sheet reads too (D8).
    const money = dayIncomeAndReceived({ cashRows: dayCashRows, debtRows: debtsByDate.get(date) ?? [], debtPaymentRows: dayDebtPaymentRows });
    // The till's own money that day per method: the one day function the Telegram report and the
    // owner bot's day message call too (D2), exchanges counted, what collected money paid left out.
    const dayMethods = calculateGameClubDayByPaymentMethod(date, dayCashRows, dayExpenseRows, dayDebtPaymentRows, dayExchangeRows);
    const activities = buildDailyActivities(
      dayCashRows,
      dayExpenseRows,
      dayDebtPaymentRows,
      dayExchangeRows,
    );
    // The bar till's own money that day, by the till rule (REP-R89): what collected bar money paid
    // (201, 203) never left the till; a bar purchase the reserve paid took nothing from the bar (156).
    // Reserve moves are per period, not per day.
    const barDay = buildBarSummary({
      stockRows: barSalesByDate.get(date) ?? [],
      purchaseRows: barPurchasesByDate.get(date) ?? [],
      expenseRows: dayExpenseRows,
      collectedPaidPurchases: collectedPaidPurchasesByDate.get(date) ?? [],
      shortageSalaryRows: [],
    }, { tillOnly: true });
    const qr = sumQrIncome(dayCashRows);
    const day = {
      date,
      cash: dayMethods.cash.net,
      terminal: dayMethods.terminal.net,
      card: dayMethods.card.net,
      playstation: dayMethods.playstation.net,
      ...(qr === null ? {} : { qr }),
      // The day's total in one pass over its rows, rounded once (D6), not its rounded methods added up.
      total: roundMoney(Object.values(calculateGameClubMoneyLeftByPaymentMethod(
        dayCashRows,
        dayExpenseRows.filter((row) => !isCollectedPaidExpense(row)),
        dayDebtPaymentRows,
        dayExchangeRows,
      )).reduce((sum, left) => sum + left, 0)),
      received: money.received,
      income: money.income,
      debtsWritten: money.debtsWritten,
      expenses: activities
        .filter((activity) => activity.kind === 'expense')
        .reduce((sum, activity) => sum + Math.abs(activity.amount), 0),
      gameClubExpenses: sumGameClubPaidExpenses(dayExpenseRows),
      barExpenses: barDay.expenses,
      barSales: barDay.sales,
      barPurchases: barDay.purchases,
      barLeft: barDay.moneyLeft,
      activities,
    };

    return roundMoneyFields(day, DAY_FIELDS);
  });

  // Each figure rounded to the tiyin at its end (D6), over the period's rows in one pass (not its rounded days added up).
  return {
    totalCollected: roundMoney(totalCollected),
    gameClubExpenses: roundMoney(gameClubExpenses),
    gameClubAllExpenses: roundMoney(gameClubExpenses + gameClubReservePaidExpenses),
    gameClubReservePaidExpenses: roundMoney(gameClubReservePaidExpenses),
    barExpenses: bar.expenses,
    barSales: bar.sales,
    barPurchases: bar.purchases,
    gameClubLeft,
    barLeft: bar.moneyLeft,
    paymentMethods,
    usd: roundMoney(usd),
    days,
  };
}

/**
 * Marks the expenses collected money paid (169), named by collected money's
 * `expense` moves (the money report snapshot has no such column), so a day's
 * per-method money leaves them out.
 */
export function withCollectedPaidExpenses<T extends ExpenseRow>(
  rows: readonly T[],
  collectedMoves: readonly { kind: string; id: string }[],
): T[] {
  const paid = new Set(collectedMoves.filter((move) => move.kind === 'expense').map((move) => move.id));
  if (paid.size === 0) return [...rows];
  return rows.map((row) => (paid.has(row.id) ? { ...row, paid_from_collected: true } : row));
}

/**
 * Game Club expenses collected money paid, per method: in the period's money
 * left, but not in any day's per-method figure (the till's own), so a method's
 * days add up to its money left once these come off.
 */
export function collectedPaidExpensesByMethod(rows: readonly ExpenseRow[]): MoneyLeftByPaymentMethod {
  const sums: MoneyLeftByPaymentMethod = { cash: 0, terminal: 0, card: 0, playstation: 0 };
  rows.forEach((row) => {
    if (!isCollectedPaidExpense(row) || isBarPaidExpense(row) || isReservePaidExpense(row)) return;
    sums[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
  });
  return sums;
}

/** Expenses paid from one side's money (no `source`: every expense). Unmarked rows are game club money. */
export function expensesFromSource<T extends Pick<ExpenseRow, 'payment_source'>>(
  rows: T[],
  source?: 'game_club' | 'bar' | null,
): T[] {
  if (!source) return rows;
  return rows.filter((row) => isBarPaidExpense(row) === (source === 'bar'));
}

/**
 * The report of the rows a set of category filters chooses, as one union:
 * daily income for `income` or `money_in`, debt payments for `debt_payment`
 * or `money_in`, exchanges for `exchange`, and expenses for `expense` or their
 * own `expense:<category>`. No filters (or `all` among them) is the whole
 * picture, with the bar's sales and purchases and the reserve moves.
 */
export function buildMultiFilteredMoneyReport(
  cashRows: MoneyReportCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: MoneyReportDebtPaymentRow[] = [],
  categoryFilters: readonly MoneyReportCategoryFilter[] = [],
  barSalesRows: MoneyReportBarSalesRow[] = [],
  stockPurchaseRows: StockPurchaseCostRow[] = [],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
  collectedPaidBarPurchases: readonly CollectedPaidBarPurchase[] = [],
): MoneyReport {
  const filters = new Set(categoryFilters);
  if (filters.size === 0 || filters.has('all')) {
    // Reserve moves only belong to the whole picture; a filtered view shows its own rows.
    return buildMoneyReport(cashRows, expenseRows, debtPaymentRows, barSalesRows, stockPurchaseRows, exchangeRows, reserveMoves, collectedPaidBarPurchases);
  }
  const categories = new Set(
    categoryFilters.flatMap((filter) => (filter.startsWith('expense:') ? [filter.slice('expense:'.length)] : [])),
  );
  return buildMoneyReport(
    filters.has('income') || filters.has('money_in') ? cashRows : [],
    filters.has('expense') ? expenseRows : expenseRows.filter((row) => categories.has(row.category)),
    filters.has('debt_payment') || filters.has('money_in') ? debtPaymentRows : [],
    [],
    [],
    filters.has('exchange') ? exchangeRows : [],
  );
}

export function buildFilteredMoneyReport(
  cashRows: MoneyReportCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: MoneyReportDebtPaymentRow[] = [],
  categoryFilter: MoneyReportCategoryFilter = 'all',
  barSalesRows: MoneyReportBarSalesRow[] = [],
  stockPurchaseRows: StockPurchaseCostRow[] = [],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
  collectedPaidBarPurchases: readonly CollectedPaidBarPurchase[] = [],
): MoneyReport {
  return buildMultiFilteredMoneyReport(
    cashRows,
    expenseRows,
    debtPaymentRows,
    [categoryFilter],
    barSalesRows,
    stockPurchaseRows,
    exchangeRows,
    reserveMoves,
    collectedPaidBarPurchases,
  );
}

/**
 * The picker's own choices a set of filters stands for: `money_in` is daily
 * income and debt payments, `expense` every listed category. `all` is none.
 */
export function expandCategoryFilters(
  filters: readonly MoneyReportCategoryFilter[],
  expenseCategories: readonly string[],
): MoneyReportCategoryFilter[] {
  const leaves = filters.flatMap((filter): MoneyReportCategoryFilter[] => {
    if (filter === 'all') return [];
    if (filter === 'money_in') return ['income', 'debt_payment'];
    if (filter === 'expense') return expenseCategories.map((category) => `expense:${category}` as const);
    return [filter];
  });
  return Array.from(new Set(leaves));
}

/**
 * The filters a set of picker choices means, in the picker's order: daily
 * income with debt payments is `money_in`, every listed category is `expense`
 * (so an expense under an old category still shows), and everything is none.
 */
export function collapseCategoryFilters(
  choices: readonly MoneyReportCategoryFilter[],
  expenseCategories: readonly string[],
): MoneyReportCategoryFilter[] {
  const chosen = new Set(expandCategoryFilters(choices, expenseCategories));
  const moneyIn = chosen.has('income') && chosen.has('debt_payment');
  const everyExpense = expenseCategories.length > 0
    && expenseCategories.every((category) => chosen.has(`expense:${category}`));
  if (moneyIn && everyExpense && chosen.has('exchange')) return [];
  const result: MoneyReportCategoryFilter[] = [];
  if (moneyIn) result.push('money_in');
  else {
    if (chosen.has('income')) result.push('income');
    if (chosen.has('debt_payment')) result.push('debt_payment');
  }
  if (chosen.has('exchange')) result.push('exchange');
  if (everyExpense) result.push('expense');
  else {
    expenseCategories.forEach((category) => {
      if (chosen.has(`expense:${category}`)) result.push(`expense:${category}`);
    });
  }
  return result;
}

/**
 * A method's own net flow over the period's days, without any money carried
 * in (`opening`): the method breakdown's share bar.
 */
export function periodOwnLeft(method: MoneyReportPaymentBreakdown): number {
  return method.left - method.opening;
}

/** Each payment method's money left, as `moneyStillHeldByMethod` and `buildMoneyWhereabouts` take it. */
export function moneyLeftByMethod(methods: MoneyReport['paymentMethods']): Record<keyof MoneyReport['paymentMethods'], number> {
  return {
    cash: methods.cash.left,
    terminal: methods.terminal.left,
    card: methods.card.left,
    playstation: methods.playstation.left,
  };
}

/** The first day any ledger may hold, as Owner Profit reads every exchange since. */
export const LEDGER_START_DATE = '2000-01-01';

/**
 * Every day before a period starts, from `LEDGER_START_DATE`: the exchanges and
 * dollar expenses that decide the dollars held when it begins. Null when
 * nothing comes before it.
 */
export function earlierDaysRange(from: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
  if (!match || from <= LEDGER_START_DATE) return null;
  const previous = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1));
  return { from: LEDGER_START_DATE, to: previous.toISOString().slice(0, 10) };
}

/**
 * Dollars held at a period's last day: what every earlier exchange and dollar
 * expense left (`earlierDaysRange`), plus the period's own movement
 * (`MoneyReport.usd`). Never added to a UZS figure.
 */
export function dollarsHeldAtPeriodEnd(
  earlierExchanges: MoneyExchangeRow[],
  earlierDollarExpenses: readonly DollarExpenseRow[],
  periodMovement: number,
): number {
  return Math.round((heldDollars(earlierExchanges, earlierDollarExpenses) + periodMovement) * 100) / 100;
}
