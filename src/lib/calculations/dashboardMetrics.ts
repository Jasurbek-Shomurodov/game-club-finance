import { serverTodayIso } from '@/lib/utils';
import { calculateGameClubIncome } from './dailyCash';
import { qrMoneyOf, sumQrIncome, type QrIncomeRow } from './qrMoney';
import type { StockPurchaseCostRow } from './barMoney';
import type { BarSummaryShortageSalaryRow } from './barSummary';
import { buildClubMoney, isBarPaidExpense, sumDebtIncome } from './clubMoney';
import { exchangeNetByMethod, type MoneyExchangeRow } from './moneyExchanges';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import { roundMoneyFields } from './roundMoney';
import type { TerminalKindRow } from './terminalReports';

export type { StockPurchaseCostRow } from './barMoney';
export { isBarPaidExpense };

export type DashboardPeriod =
  | 'today'
  | 'yesterday'
  | 'last7Days'
  | 'week'
  | 'lastWeek'
  | 'month'
  | 'lastMonth'
  | 'custom';

export interface DailyCashRow extends QrIncomeRow, TerminalKindRow {
  date: string;
  cash_income: number;
  terminal_income: number;
  card_income: number;
  playstation_income?: number;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  creator_name?: string | null;
}

export interface StockCountRow {
  date: string;
  bar_income: number;
  bar_profit: number;
  bar_cost: number;
  /** What shortages charged to staff took off `bar_cost` (228); every reader selects it, absent on older rows. */
  charge_credit?: number | null;
  sold_quantity: number;
  updated_at?: string;
}

export interface ExpenseRow {
  id: string;
  date: string;
  amount: number;
  category: string;
  payment_method?: string | null;
  payment_source?: 'game_club' | 'bar' | null;
  /** Dollars spent, on an expense paid from the club's US dollars (124); `amount` is their value in sums. */
  usd_amount?: number | string | null;
  /** UZS per dollar the dollar expense was booked at. */
  usd_rate?: number | string | null;
  comment: string | null;
  created_at: string;
  created_by?: string | null;
  creator_name?: string | null;
  /** Paid from the owner reserve's sums (136); absent from loads that do not need it. */
  paid_from_reserve?: boolean | null;
  /**
   * Paid out of collected money, not the admin's till (169); absent from loads
   * that do not need it. A day's per-method money (the till's own) leaves it
   * out; the period's money left still counts it, as collected money is part
   * of it.
   */
  paid_from_collected?: boolean | null;
}

/** An expense collected money paid (169): it took nothing from that day's till. */
export function isCollectedPaidExpense(row: Pick<ExpenseRow, 'paid_from_collected'>): boolean {
  return row.paid_from_collected === true;
}

export interface ProductValueRow {
  current_stock: number;
  cost_price: number;
  tracks_inventory?: boolean;
}

export interface InventorySnapshotRow {
  product_id: string;
  date: string;
  closing_stock: number;
  cost_price: number;
  products?: InventorySnapshotProduct | InventorySnapshotProduct[] | null;
}

export interface InventorySnapshotProduct {
  tracks_inventory?: boolean;
  /** When the product was deleted; its stock is zero from that business date on. */
  deleted_at?: string | null;
}

export interface DebtValueRow {
  date?: string;
  amount?: number;
  remaining_amount: number;
  status: string;
}

export interface DebtPaymentValueRow {
  date: string;
  amount: number;
  payment_method: string;
}

export interface DashboardTotals {
  cashIncome: number;
  terminalIncome: number;
  cardIncome: number;
  debtIncome: number;
  debtPaymentsCollected: number;
  playstationIncome: number;
  /** QR payments apart from Terminal; absent when no day of the period has the QR field (`qrMoney.ts`). */
  qrIncome?: number;
  /** Cash, Terminal, Card and QR: everything but PlayStation. */
  computerIncome: number;
  gameClubIncome: number;
  barSales: number;
  /** Cost of goods sold, giveaways and write-offs, less `barChargedToStaff`. */
  barCost: number;
  /** What bar shortages charged to staff took off `barCost` (the stock rows' `charge_credit`). */
  barChargedToStaff: number;
  stockPurchaseCost: number;
  /** Shortages repaid from salaries the bar pays: in `barProfit`, no cash moved. */
  barSalaryRepaidShortages: number;
  /** Shortages repaid from salaries the Game Club pays: in `gameClubProfit`, no cash moved. */
  gameClubSalaryRepaidShortages: number;
  /** Accounting profit: sales minus cost of goods sold, bar-paid expenses and shortages repaid from bar salaries. */
  barProfit: number;
  /** Cash left in the bar: sales minus inventory purchases and bar-paid expenses. */
  barIncome: number;
  /** Every expense, whichever money paid it; for category breakdowns only. */
  totalExpenses: number;
  gameClubExpenses: number;
  barExpenses: number;
  gameClubMoneyLeft: number;
  /**
   * Game club result: collections plus new debts minus game-club-paid expenses.
   * The game club and the bar are separate businesses, so there is no combined
   * income or profit; see barProfit for the bar's result.
   */
  gameClubProfit: number;
  inventoryValue: number;
  activeDebts: number;
  activeDebtCount: number;
}

/** One day of each side's money in; the game club and the bar are never added together. */
export interface TrendRow {
  date: string;
  gameClubIncome: number;
  barSales: number;
}

export interface MoneyLeftByPaymentMethod {
  cash: number;
  terminal: number;
  card: number;
  playstation: number;
}

export const emptyMoneyLeftByPaymentMethod: MoneyLeftByPaymentMethod = {
  cash: 0,
  terminal: 0,
  card: 0,
  playstation: 0,
};

export const emptyDashboardTotals: DashboardTotals = {
  cashIncome: 0,
  terminalIncome: 0,
  cardIncome: 0,
  debtIncome: 0,
  debtPaymentsCollected: 0,
  playstationIncome: 0,
  computerIncome: 0,
  gameClubIncome: 0,
  barSales: 0,
  barCost: 0,
  barChargedToStaff: 0,
  stockPurchaseCost: 0,
  barSalaryRepaidShortages: 0,
  gameClubSalaryRepaidShortages: 0,
  barProfit: 0,
  barIncome: 0,
  totalExpenses: 0,
  gameClubExpenses: 0,
  barExpenses: 0,
  gameClubMoneyLeft: 0,
  gameClubProfit: 0,
  inventoryValue: 0,
  activeDebts: 0,
  activeDebtCount: 0,
};

export function localIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseLocalIsoDate(date: string): Date {
  return new Date(`${date}T00:00:00`);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function getDashboardRange(
  period: DashboardPeriod,
  selectedDate: string,
  customRange?: { from: string; to: string },
): { from: string; to: string } {
  const base = parseLocalIsoDate(selectedDate);

  if (period === 'today') {
    return { from: selectedDate, to: selectedDate };
  }

  if (period === 'yesterday') {
    const yesterday = localIsoDate(addDays(base, -1));
    return { from: yesterday, to: yesterday };
  }

  if (period === 'last7Days') {
    return { from: localIsoDate(addDays(base, -6)), to: selectedDate };
  }

  if (period === 'week') {
    const day = base.getDay() || 7;
    const monday = addDays(base, 1 - day);
    const sunday = addDays(monday, 6);
    return { from: localIsoDate(monday), to: localIsoDate(sunday) };
  }

  if (period === 'lastWeek') {
    const day = base.getDay() || 7;
    const thisMonday = addDays(base, 1 - day);
    const lastMonday = addDays(thisMonday, -7);
    const lastSunday = addDays(lastMonday, 6);
    return { from: localIsoDate(lastMonday), to: localIsoDate(lastSunday) };
  }

  if (period === 'lastMonth') {
    const monthStart = new Date(base.getFullYear(), base.getMonth() - 1, 1);
    const monthEnd = new Date(base.getFullYear(), base.getMonth(), 0);
    return { from: localIsoDate(monthStart), to: localIsoDate(monthEnd) };
  }

  if (period === 'custom' && customRange?.from && customRange?.to) {
    return customRange.from <= customRange.to
      ? customRange
      : { from: customRange.to, to: customRange.from };
  }

  const monthStart = new Date(base.getFullYear(), base.getMonth(), 1);
  const monthEnd = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  return { from: localIsoDate(monthStart), to: localIsoDate(monthEnd) };
}

export function getPreviousDashboardRange(range: {
  from: string;
  to: string;
}): { from: string; to: string } {
  const from = parseLocalIsoDate(range.from);
  const to = parseLocalIsoDate(range.to);
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(previousTo, 1 - days);
  return { from: localIsoDate(previousFrom), to: localIsoDate(previousTo) };
}

/**
 * The period a range is compared against. A range that is still in progress
 * (it contains the business today but ends later) is compared with the same
 * number of elapsed days, so month-to-date is not measured against a whole
 * month: 1–14 October compares with 1–14 September. The previous month's end
 * clamps the day, so 31 March compares with 1–28/29 February. Completed
 * ranges, such as last month, compare in full.
 */
export function getDashboardComparisonRange(
  period: DashboardPeriod,
  range: { from: string; to: string },
  businessToday: string,
): { from: string; to: string } {
  const inProgressTo = businessToday >= range.from && businessToday < range.to ? businessToday : null;

  if (period === 'month' || period === 'lastMonth') {
    const currentMonthStart = parseLocalIsoDate(range.from);
    const previousMonthStart = new Date(
      currentMonthStart.getFullYear(),
      currentMonthStart.getMonth() - 1,
      1,
    );
    const previousMonthEnd = new Date(
      currentMonthStart.getFullYear(),
      currentMonthStart.getMonth(),
      0,
    );
    const previousTo = period === 'month' && inProgressTo
      ? new Date(
          previousMonthStart.getFullYear(),
          previousMonthStart.getMonth(),
          Math.min(parseLocalIsoDate(inProgressTo).getDate(), previousMonthEnd.getDate()),
        )
      : previousMonthEnd;
    return { from: localIsoDate(previousMonthStart), to: localIsoDate(previousTo) };
  }

  const previous = getPreviousDashboardRange(range);
  if (!inProgressTo) return previous;

  const elapsedDays = countDashboardRangeDays({ from: range.from, to: inProgressTo });
  return {
    from: previous.from,
    to: localIsoDate(addDays(parseLocalIsoDate(previous.from), elapsedDays - 1)),
  };
}

/** One side's "vs last month": the stretch of the current period it compares, and the stretch it compares with. */
export interface SideComparisonRanges {
  current: { from: string; to: string };
  previous: { from: string; to: string };
}

/**
 * The periods behind each side's "vs last month". While the range is in
 * progress (through its last day), each side compares from the range start through its own latest
 * entered day (game club: daily cash or new debt; bar: stock count; the same
 * rule as getAverageIncomeDayCounts), and the previous period ends on the
 * same day of it, so a day not entered yet is never measured against a full
 * day. Without entries a side compares through the business today. A finished
 * range compares in full, as getDashboardComparisonRange does.
 */
export function getSideComparisonRanges(
  period: DashboardPeriod,
  range: { from: string; to: string },
  businessToday: string,
  rows: {
    cashRows: readonly { date: string }[];
    debtRows?: readonly { date?: string }[];
    stockRows: readonly { date: string }[];
  },
): { gameClub: SideComparisonRanges; bar: SideComparisonRanges } {
  // The last day counts as in progress too: a side that has not entered it yet compares one day less.
  const inProgress = businessToday >= range.from && businessToday <= range.to;
  if (!inProgress) {
    const whole = { current: range, previous: getDashboardComparisonRange(period, range, businessToday) };
    return { gameClub: whole, bar: whole };
  }
  const soFar = { from: range.from, to: businessToday };
  const debtDates = (rows.debtRows ?? []).flatMap((row) => (row.date ? [{ date: row.date }] : []));
  const side = (latest: string | null): SideComparisonRanges => {
    const through = latest ?? businessToday;
    return {
      current: { from: range.from, to: through },
      previous: getDashboardComparisonRange(period, range, through),
    };
  };
  return {
    gameClub: side(getLatestRowDateInRange([...rows.cashRows, ...debtDates], soFar)),
    bar: side(getLatestRowDateInRange([...rows.stockRows], soFar)),
  };
}

export function countDashboardRangeDays(range: { from: string; to: string }): number {
  const from = parseLocalIsoDate(range.from);
  const to = parseLocalIsoDate(range.to);
  return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
}

export function getLatestRowDateInRange<T extends { date: string }>(
  rows: T[],
  range: { from: string; to: string },
): string | null {
  return rows.reduce<string | null>((latest, row) => {
    if (row.date < range.from || row.date > range.to) return latest;
    return latest === null || row.date > latest ? row.date : latest;
  }, null);
}

export function countDashboardRangeDaysThroughDate(
  range: { from: string; to: string },
  throughDate: string | null | undefined,
): number {
  if (!throughDate || throughDate < range.from) return countDashboardRangeDays(range);
  const cappedTo = throughDate > range.to ? range.to : throughDate;
  return countDashboardRangeDays({ from: range.from, to: cappedTo });
}

/**
 * Day counts behind "average daily income", one per business. Each side divides
 * by the days from the range start through its own latest entry in the range:
 * game club through the latest daily cash entry or new debt, bar through the
 * latest stock count. A range without entries uses its full length. The
 * dashboard and financial analysis share this definition.
 */
export function getAverageIncomeDayCounts(
  range: { from: string; to: string },
  rows: {
    cashRows: readonly { date: string }[];
    debtRows?: readonly { date?: string }[];
    stockRows: readonly { date: string }[];
  },
): { gameClub: number; bar: number } {
  const debtDates = (rows.debtRows ?? []).flatMap((row) => (row.date ? [{ date: row.date }] : []));
  return {
    gameClub: countDashboardRangeDaysThroughDate(
      range,
      getLatestRowDateInRange([...rows.cashRows, ...debtDates], range),
    ),
    bar: countDashboardRangeDaysThroughDate(range, getLatestRowDateInRange([...rows.stockRows], range)),
  };
}

export function calculateAverageDailyIncome(total: number, days: number): number {
  return Math.round(total / Math.max(1, days));
}

/** A week's worth of the average daily income: the same day count, times seven. */
export function calculateAverageWeeklyIncome(total: number, days: number): number {
  return Math.round((total * 7) / Math.max(1, days));
}

/** Fewer entered days than this say too little about the month to project it. */
export const MIN_PROJECTION_DAYS = 3;

/**
 * What a month in progress adds up to if the rest of it earns like the days
 * entered so far: the average of the `elapsedDays` (range start through the
 * latest entry) times the range's length. Null when there is nothing to
 * project: too few days, no income, or the range is already complete.
 */
export function projectRangeIncome(total: number, elapsedDays: number, rangeDays: number): number | null {
  if (!(total > 0) || elapsedDays < MIN_PROJECTION_DAYS || elapsedDays >= rangeDays) return null;
  return Math.round((total / elapsedDays) * rangeDays);
}

/**
 * Adds each side's running average daily income to a per-day trend: the side's
 * income from the first row through that day, divided by the days so far. Days
 * after a side's latest entry are null, so the line ends where the
 * "average daily income" figure is measured and its last point equals it.
 */
export function withRunningDailyAverages<T extends { date: string; gameClubIncome: number; barSales: number }>(
  rows: readonly T[],
  latestEntry: { gameClub?: string | null; bar?: string | null },
): Array<T & { gameClubAverage: number | null; barAverage: number | null }> {
  let gameClubTotal = 0;
  let barTotal = 0;
  return rows.map((row, index) => {
    gameClubTotal += row.gameClubIncome;
    barTotal += row.barSales;
    const days = index + 1;
    const through = (latest: string | null | undefined) => !latest || row.date <= latest;
    return {
      ...row,
      gameClubAverage: through(latestEntry.gameClub) ? calculateAverageDailyIncome(gameClubTotal, days) : null,
      barAverage: through(latestEntry.bar) ? calculateAverageDailyIncome(barTotal, days) : null,
    };
  });
}

export interface DailySalesLineRow {
  date: string;
  /** Game Club income that day, PlayStation included, as the headline figure counts it. */
  gameClub: number | null;
  /** PlayStation money alone, collected with the day's cash. */
  playstation: number | null;
  bar: number | null;
}

/**
 * Each day's sales as three lines: Game Club, PlayStation and the bar. The
 * game club and PlayStation lines end at the latest daily cash entry and the
 * bar line at the latest bar entry, so unrecorded days do not dip to zero.
 */
export function buildDailySalesLines(
  rows: readonly TrendRow[],
  cashRows: readonly Pick<DailyCashRow, 'date' | 'playstation_income'>[],
  latestEntry: { gameClub?: string | null; bar?: string | null },
): DailySalesLineRow[] {
  const playstationByDate = new Map<string, number>();
  for (const row of cashRows) {
    playstationByDate.set(row.date, (playstationByDate.get(row.date) ?? 0) + Number(row.playstation_income ?? 0));
  }
  const through = (date: string, latest: string | null | undefined) => !latest || date <= latest;
  return rows.map((row) => {
    const gameClubRecorded = through(row.date, latestEntry.gameClub);
    return {
      date: row.date,
      gameClub: gameClubRecorded ? row.gameClubIncome : null,
      playstation: gameClubRecorded ? playstationByDate.get(row.date) ?? 0 : null,
      bar: through(row.date, latestEntry.bar) ? row.barSales : null,
    };
  });
}

export function sumGameClubRows(rows: readonly DailyCashRow[]): Pick<
  DashboardTotals,
  | 'cashIncome'
  | 'terminalIncome'
  | 'cardIncome'
  | 'playstationIncome'
  | 'qrIncome'
  | 'computerIncome'
  | 'gameClubIncome'
> {
  const cashIncome = rows.reduce((sum, row) => sum + Number(row.cash_income ?? 0), 0);
  const terminalIncome = rows.reduce((sum, row) => sum + Number(row.terminal_income ?? 0), 0);
  const cardIncome = rows.reduce((sum, row) => sum + Number(row.card_income ?? 0), 0);
  const playstationIncome = rows.reduce((sum, row) => sum + Number(row.playstation_income ?? 0), 0);
  const qrIncome = sumQrIncome(rows);
  const computerIncome = cashIncome + terminalIncome + cardIncome + (qrIncome ?? 0);
  return {
    cashIncome,
    terminalIncome,
    cardIncome,
    playstationIncome,
    ...(qrIncome === null ? {} : { qrIncome }),
    computerIncome,
    gameClubIncome: calculateGameClubIncome({ cashIncome, terminalIncome, cardIncome, playstationIncome, qrIncome }),
  };
}

/** An expense paid from the club's US dollars (124): it leaves every UZS payment method alone. */
export function isDollarExpense(row: Pick<ExpenseRow, 'payment_method'>): boolean {
  return row.payment_method === 'usd';
}

export function gameClubExpensePaymentBucket(method: string | null | undefined): keyof MoneyLeftByPaymentMethod {
  if (method === 'cash') return 'cash';
  if (method === 'terminal') return 'terminal';
  if (method === 'playstation') return 'playstation';
  return 'card';
}

/** One period's Game Club money per payment method, before exchanges and the reserve. */
export interface GameClubMethodSums {
  /** Daily cash entries' takings; QR money is in the method that holds it (`QR_MONEY_METHOD`). */
  income: MoneyLeftByPaymentMethod;
  /** The QR payments among them, as one figure; absent when no entry has the QR field. */
  qrIncome?: number;
  /** Debt payments received, by the method they came in. */
  debtPayments: MoneyLeftByPaymentMethod;
  /** Expenses a Game Club method paid: not the Bar's, not the owner reserve's (156). */
  expenses: MoneyLeftByPaymentMethod;
}

/**
 * The per-method sums the method cards are built from: the money left per
 * method (`calculateGameClubMoneyLeftByPaymentMethod`) and the Reports method
 * breakdown (`buildMoneyReport`) both read them from here.
 */
export function gameClubMethodSums(
  cashRows: readonly DailyCashRow[],
  expenseRows: readonly ExpenseRow[],
  debtPaymentRows: readonly DebtPaymentValueRow[] = [],
): GameClubMethodSums {
  const gameClub = sumGameClubRows(cashRows);
  const expenses = expenseRows.reduce(
    (acc, row) => {
      if (isBarPaidExpense(row) || isReservePaidExpense(row)) return acc;

      const bucket = gameClubExpensePaymentBucket(row.payment_method);
      acc[bucket] += Number(row.amount ?? 0);
      return acc;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );
  const debtPayments = debtPaymentRows.reduce(
    (acc, row) => {
      acc[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
      return acc;
    },
    { cash: 0, terminal: 0, card: 0, playstation: 0 },
  );
  return {
    income: {
      cash: gameClub.cashIncome + qrMoneyOf('cash', gameClub.qrIncome),
      terminal: gameClub.terminalIncome + qrMoneyOf('terminal', gameClub.qrIncome),
      card: gameClub.cardIncome + qrMoneyOf('card', gameClub.qrIncome),
      playstation: gameClub.playstationIncome + qrMoneyOf('playstation', gameClub.qrIncome),
    },
    ...(gameClub.qrIncome === undefined ? {} : { qrIncome: gameClub.qrIncome }),
    debtPayments,
    expenses,
  };
}

export function calculateGameClubMoneyLeftByPaymentMethod(
  cashRows: DailyCashRow[],
  expenseRows: ExpenseRow[],
  debtPaymentRows: DebtPaymentValueRow[] = [],
  exchangeRows: MoneyExchangeRow[] = [],
  reserveMoves: readonly ReserveMove[] = [],
): MoneyLeftByPaymentMethod {
  const { income, debtPayments, expenses } = gameClubMethodSums(cashRows, expenseRows, debtPaymentRows);
  // Exchanges move money between methods (dollars are the reserve's, see moneyExchanges.ts).
  const exchanged = exchangeNetByMethod(exchangeRows);
  // Money put into the reserve left its method; a purchase the reserve paid never took any (156).
  const reserved = (method: string) => reservedNetBy(reserveMoves, 'game_club', method);

  return {
    cash: income.cash + debtPayments.cash - expenses.cash + exchanged.cash - reserved('cash'),
    terminal: income.terminal + debtPayments.terminal - expenses.terminal + exchanged.terminal - reserved('terminal'),
    card: income.card + debtPayments.card - expenses.card + exchanged.card - reserved('card'),
    // A debt payment named PlayStation is not added here (Reports' collected column counts it): kept as it was.
    playstation: income.playstation - expenses.playstation - reserved('playstation'),
  };
}

/**
 * One payment method's Game Club money on one day: what came in, what left,
 * what exchanges moved, and what that leaves (`moneyIn - moneyOut + exchanged`).
 */
export interface PaymentMethodDayFlow {
  moneyIn: number;
  moneyOut: number;
  /**
   * Money exchanges moved into (+) or out of (-) the method that day: sums sent
   * into dollars went into the reserve (D2). Absent or 0: no exchange.
   */
  exchanged?: number;
  net: number;
}

export type GameClubDayByPaymentMethod = Record<keyof MoneyLeftByPaymentMethod, PaymentMethodDayFlow>;

/**
 * Game Club money of one business day per payment method, as Reports counts a
 * day (decision D2, 14 Dec 2026, docs/plans/close-known-differences.md): the
 * one function behind Reports' day rows (`buildMoneyReport`), the Telegram
 * report's "Оплаты за день" and the owner money bot's day message. In: the
 * day's cash-entry takings plus debt payments received that day. Out: the
 * day's Game Club expenses; bar-paid and reserve-paid ones take nothing from a
 * method, and neither does one collected money paid: the day shows what is
 * left of the Game Club till's own money (owner's rule, 11 Dec 2026).
 * Exchanged: the day's exchanges, so cash sent into dollars that day is not in
 * the till. Net: `calculateGameClubMoneyLeftByPaymentMethod` over the day's
 * rows. Deposits into the reserve and returns from it are left out: they show
 * on the period's method cards, not on a day. Each figure rounded to the tiyin.
 */
export function calculateGameClubDayByPaymentMethod(
  date: string,
  cashRows: readonly DailyCashRow[],
  expenseRows: readonly ExpenseRow[],
  debtPaymentRows: readonly DebtPaymentValueRow[] = [],
  exchangeRows: readonly MoneyExchangeRow[] = [],
): GameClubDayByPaymentMethod {
  const onDay = <T extends { date: string }>(rows: readonly T[]) => rows.filter((row) => row.date === date);
  const dayCashRows = onDay(cashRows);
  // The till's own money that day: what collected money paid never left it.
  const dayExpenseRows = onDay(expenseRows).filter((row) => !isCollectedPaidExpense(row));
  const dayDebtPaymentRows = onDay(debtPaymentRows);
  const dayExchangeRows = onDay(exchangeRows);
  const { income, debtPayments, expenses } = gameClubMethodSums(dayCashRows, dayExpenseRows, dayDebtPaymentRows);
  const exchanged = exchangeNetByMethod(dayExchangeRows);
  const left = calculateGameClubMoneyLeftByPaymentMethod(dayCashRows, dayExpenseRows, dayDebtPaymentRows, dayExchangeRows);

  const flow = (method: keyof MoneyLeftByPaymentMethod): PaymentMethodDayFlow => roundMoneyFields({
    moneyIn: income[method] + debtPayments[method],
    moneyOut: expenses[method],
    exchanged: method === 'playstation' ? 0 : exchanged[method],
    net: left[method],
  }, ['moneyIn', 'moneyOut', 'exchanged', 'net']);
  return { cash: flow('cash'), terminal: flow('terminal'), card: flow('card'), playstation: flow('playstation') };
}

/** Every money figure of `DashboardTotals`: all but the count of open debts. */
const DASHBOARD_MONEY_FIELDS = [
  'cashIncome', 'terminalIncome', 'cardIncome', 'debtIncome', 'debtPaymentsCollected', 'playstationIncome', 'qrIncome',
  'computerIncome', 'gameClubIncome', 'barSales', 'barCost', 'barChargedToStaff', 'stockPurchaseCost',
  'barSalaryRepaidShortages', 'gameClubSalaryRepaidShortages', 'barProfit', 'barIncome',
  'totalExpenses', 'gameClubExpenses', 'barExpenses', 'gameClubMoneyLeft', 'gameClubProfit', 'inventoryValue',
  'activeDebts',
] as const satisfies readonly (keyof DashboardTotals)[];

/**
 * The Dashboard's totals (Financial Analysis and Telegram use them too): each
 * side's money from `buildClubMoney`, the formula the daily and monthly
 * reports use, plus the Game Club income per method, inventory value and the
 * debts still open. Each money figure is rounded to the tiyin at its end
 * (`roundMoney`, D6).
 */
export function calculateDashboardTotals(
  cashRows: DailyCashRow[],
  stockRows: StockCountRow[],
  purchaseRows: StockPurchaseCostRow[],
  expenseRows: ExpenseRow[],
  products: ProductValueRow[],
  debts: DebtValueRow[],
  debtPaymentRows: DebtPaymentValueRow[] = [],
  activeDebtSnapshot: DebtValueRow[] = debts,
  reserveMoves: readonly ReserveMove[] = [],
  /** Shortages repaid from salary in the period (`fetchShortageSalaryRows`); every page and report passes them. */
  shortageSalaryRows: readonly BarSummaryShortageSalaryRow[] = [],
): DashboardTotals {
  const collectedGameClub = sumGameClubRows(cashRows);
  const debtIncome = sumDebtIncome(debts);
  const debtPaymentsCollected = debtPaymentRows.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0);
  const money = buildClubMoney({
    collected: collectedGameClub.gameClubIncome,
    debtIncome,
    debtPaymentsCollected,
    stockRows,
    purchaseRows,
    expenseRows,
    reserveMoves,
    shortageSalaryRows,
  });
  const activeDebtRows = activeDebtSnapshot.filter((debt) => debt.status !== 'paid');
  const activeDebts = activeDebtRows.reduce(
    (sum, debt) => sum + Number(debt.remaining_amount ?? 0),
    0,
  );

  return roundMoneyFields({
    ...collectedGameClub,
    computerIncome: collectedGameClub.computerIncome + debtIncome,
    gameClubIncome: money.gameClubIncome,
    debtIncome,
    debtPaymentsCollected,
    barSales: money.barSales,
    barCost: money.barCost,
    barChargedToStaff: money.barChargedToStaff,
    stockPurchaseCost: money.stockPurchaseCost,
    barSalaryRepaidShortages: money.barSalaryRepaidShortages,
    gameClubSalaryRepaidShortages: money.gameClubSalaryRepaidShortages,
    barProfit: money.barProfit,
    barIncome: money.barMoneyLeft,
    totalExpenses: money.totalExpenses,
    gameClubExpenses: money.gameClubExpenses,
    barExpenses: money.barExpenses,
    gameClubMoneyLeft: money.gameClubMoneyLeft,
    gameClubProfit: money.gameClubProfit,
    inventoryValue: calculateInventoryValue(products),
    activeDebts,
    activeDebtCount: activeDebtRows.length,
  }, DASHBOARD_MONEY_FIELDS);
}

/**
 * Game Club income's two parts: the daily cash entries (Reports' income list)
 * and the new debt principal (the debts added in the period). The card that
 * opens the first names both, so the list's total can be found on it.
 */
export function gameClubIncomeParts(totals: Pick<DashboardTotals, 'gameClubIncome' | 'debtIncome'>): { dailyCash: number; newDebts: number } {
  return { dailyCash: totals.gameClubIncome - totals.debtIncome, newDebts: totals.debtIncome };
}

export function calculateInventoryValue(products: ProductValueRow[]): number {
  return products.reduce(
    (sum, product) => product.tracks_inventory === false
      ? sum
      : sum + Number(product.current_stock ?? 0) * Number(product.cost_price ?? 0),
    0,
  );
}

/**
 * Business date a product was deleted on, or null while it is not deleted.
 * A deletion before the club's business-day start hour belongs to the day before.
 */
function deletedOnBusinessDate(
  product: InventorySnapshotProduct | null | undefined,
  businessDayStartHour: number,
): string | null {
  if (!product?.deleted_at) return null;
  const deletedAt = new Date(product.deleted_at);
  return Number.isNaN(deletedAt.getTime()) ? null : serverTodayIso(deletedAt, businessDayStartHour);
}

/**
 * Stock value at cost as of `asOf`, from each product's latest saved count.
 * Deleting a product zeroes its stock without a new count, so a product
 * deleted on or before `asOf` (in the club's business days, which start at
 * `businessDayStartHour`) is worth nothing; before that date its counts
 * still stand.
 */
export function calculateInventoryValueFromLatestStockCounts(
  rows: InventorySnapshotRow[],
  asOf: string,
  businessDayStartHour = 0,
): number {
  const latestByProduct = rows.reduce((map, row) => {
    const existing = map.get(row.product_id);

    if (!existing || row.date > existing.date) {
      map.set(row.product_id, row);
    }

    return map;
  }, new Map<string, InventorySnapshotRow>());

  return Array.from(latestByProduct.values()).reduce(
    (sum, row) => {
      const product = Array.isArray(row.products) ? row.products[0] : row.products;
      if (product?.tracks_inventory === false) return sum;
      const deletedOn = deletedOnBusinessDate(product, businessDayStartHour);
      if (deletedOn !== null && deletedOn <= asOf) return sum;
      return sum + Number(row.closing_stock ?? 0) * Number(row.cost_price ?? 0);
    },
    0,
  );
}

export function percentChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

export function buildPeriodTrend(
  range: { from: string; to: string },
  cashRows: DailyCashRow[],
  stockRows: StockCountRow[],
  debtRows: DebtValueRow[] = [],
): TrendRow[] {
  const from = parseLocalIsoDate(range.from);
  const to = parseLocalIsoDate(range.to);
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
  const trendDates = Array.from({ length: days }, (_, index) => localIsoDate(addDays(from, index)));

  return trendDates.map((date) => {
    const dayCash = cashRows.filter((row) => row.date === date);
    const dayStock = stockRows.filter((row) => row.date === date);
    const dayDebtIncome = debtRows
      .filter((row) => row.date === date)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
    const dayGame = sumGameClubRows(dayCash).gameClubIncome;
    const dayBarSales = dayStock.reduce((sum, row) => sum + Number(row.bar_income ?? 0), 0);

    return { date, gameClubIncome: dayGame + dayDebtIncome, barSales: dayBarSales };
  });
}
