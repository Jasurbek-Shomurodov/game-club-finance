import type { MonthReserve } from './ownerReserve';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  type OwnerProfitCarryover,
  type OwnerWithdrawal,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '../../types';
import {
  sumAvailableMoneyResults,
  type AvailableSourceBalance,
  type AvailableMoneyByMonth,
  type AvailableMoneyResult,
} from './availableMoney';
import {
  calculateGameClubMoneyLeftByPaymentMethod,
  emptyMoneyLeftByPaymentMethod,
  type DailyCashRow,
  type DebtPaymentValueRow,
  type ExpenseRow,
  type MoneyLeftByPaymentMethod,
} from './dashboardMetrics';

export interface OwnerProfitMonthlyBalanceRow {
  period_month: string;
  game_club_earned: number;
  bar_earned: number;
  game_club_withdrawn: number;
  bar_withdrawn: number;
}

export interface OwnerProfitSnapshotPayload {
  monthlyBalances: OwnerProfitMonthlyBalanceRow[];
  withdrawalRows: OwnerWithdrawal[];
  paymentMethodBalancesByMonth?: Record<string, Partial<MoneyLeftByPaymentMethod>>;
  paymentMethodBalances?: Partial<MoneyLeftByPaymentMethod>;
}

function sourceBalance(earned: number, withdrawn: number) {
  const available = earned - withdrawn;

  return {
    earned,
    withdrawn,
    available,
    overdrawnBy: Math.max(0, -available),
  };
}

export function buildOwnerProfitSnapshot(payload: OwnerProfitSnapshotPayload): {
  byMonth: AvailableMoneyByMonth;
  total: AvailableMoneyResult;
  withdrawals: OwnerWithdrawal[];
  paymentMethodBalancesByMonth: Record<string, MoneyLeftByPaymentMethod>;
  paymentMethodBalances: MoneyLeftByPaymentMethod;
} {
  const byMonth = payload.monthlyBalances.reduce<AvailableMoneyByMonth>((result, row) => {
    const month = row.period_month.slice(0, 7);
    const gameClub = sourceBalance(
      Number(row.game_club_earned ?? 0),
      Number(row.game_club_withdrawn ?? 0),
    );
    const bar = sourceBalance(
      Number(row.bar_earned ?? 0),
      Number(row.bar_withdrawn ?? 0),
    );

    result[month] = {
      gameClub,
      bar,
      hasOverWithdrawal: gameClub.overdrawnBy > 0 || bar.overdrawnBy > 0,
      invalidWithdrawals: [],
    };
    return result;
  }, {});

  return {
    byMonth,
    total: sumAvailableMoneyResults(Object.values(byMonth)),
    withdrawals: payload.withdrawalRows,
    paymentMethodBalancesByMonth: Object.fromEntries(
      Object.entries(payload.paymentMethodBalancesByMonth ?? {}).map(([month, balances]) => [month, {
        ...emptyMoneyLeftByPaymentMethod,
        ...Object.fromEntries(Object.entries(balances).map(([method, amount]) => [method, Number(amount ?? 0)])),
      }]),
    ),
    paymentMethodBalances: {
      ...emptyMoneyLeftByPaymentMethod,
      ...Object.fromEntries(Object.entries(payload.paymentMethodBalances ?? {}).map(
        ([method, amount]) => [method, Number(amount ?? 0)],
      )),
    },
  };
}

export interface PaymentMethodWithdrawalBalance {
  method: OwnerWithdrawalPaymentMethod;
  /** Game Club money left in this method after operating expenses, before withdrawals. */
  earned: number;
  /** Net money carried into this month (positive) or on to the next month (negative). */
  carried: number;
  withdrawn: number;
  /** Net money put into the owner reserve this month (deposits minus returns, 136). */
  reserved: number;
  available: number;
}

export interface GameClubWithdrawalsByMethod {
  methods: PaymentMethodWithdrawalBalance[];
  /** Game Club withdrawals recorded without a payment method (older rows, or All). */
  unassignedWithdrawn: number;
}

/**
 * Splits one month's Game Club withdrawals by payment method. Unassigned
 * withdrawals are reported separately and never guessed into a method.
 */
export function gameClubWithdrawalsByMethod(
  balances: MoneyLeftByPaymentMethod,
  withdrawals: readonly OwnerWithdrawal[],
  month: string,
  carryovers: readonly OwnerProfitCarryover[] = [],
  reserve?: MonthReserve,
): GameClubWithdrawalsByMethod {
  const { byMethod } = carryoversForMonth(carryovers, month);
  const withdrawn = Object.fromEntries(
    OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [method, 0]),
  ) as Record<OwnerWithdrawalPaymentMethod, number>;
  let unassignedWithdrawn = 0;

  for (const row of withdrawals) {
    if (row.source !== 'game_club' || row.period_month.slice(0, 7) !== month) continue;
    const amount = Number(row.amount ?? 0);
    if (row.payment_method && row.payment_method in withdrawn) withdrawn[row.payment_method] += amount;
    else unassignedWithdrawn += amount;
  }

  return {
    methods: OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => {
      const flow = reserve?.byMethod[method];
      // The reserve paid for its purchases, so they are not this month's cost (136).
      const earned = Number(balances[method] ?? 0) + (flow?.spent ?? 0);
      const carried = byMethod[method];
      const reserved = flow ? flow.deposited - flow.returned : 0;
      return { method, earned, carried, withdrawn: withdrawn[method], reserved, available: earned + carried - withdrawn[method] - reserved };
    }),
    unassignedWithdrawn,
  };
}

/**
 * Money withdrawn in one calendar month (`YYYY-MM`), per source. The game club
 * and the bar are separate businesses, so the two totals are never added.
 */
export function withdrawnBySourceForMonth(
  withdrawals: readonly OwnerWithdrawal[],
  month: string,
): Record<'game_club' | 'bar', number> {
  const totals = { game_club: 0, bar: 0 };
  for (const row of withdrawals) {
    if (row.period_month.slice(0, 7) !== month) continue;
    totals[row.source === 'bar' ? 'bar' : 'game_club'] += Number(row.amount ?? 0);
  }
  return totals;
}

/**
 * Money carried out of one calendar month (`YYYY-MM`) into the next, per
 * source: the carryovers whose `from_month` is that month. Money carried into
 * the month is not counted here. The two sides are never added.
 */
export function carriedOutBySourceForMonth(
  carryovers: readonly OwnerProfitCarryover[],
  month: string,
): Record<OwnerWithdrawalSource, number> {
  const totals: Record<OwnerWithdrawalSource, number> = { game_club: 0, bar: 0 };
  for (const row of carryovers) {
    if (row.from_month.slice(0, 7) !== month) continue;
    totals[row.source === 'bar' ? 'bar' : 'game_club'] += Number(row.amount ?? 0);
  }
  return totals;
}

/** One `investments` expense: money the owner put back into the game club or the bar. */
export interface InvestmentRow {
  date: string;
  amount: number | string;
  payment_source: 'game_club' | 'bar' | null;
}

/** Money invested in one calendar month (`YYYY-MM`), per source, from `investments` expenses. */
export function investedBySourceForMonth(
  investments: readonly InvestmentRow[],
  month: string,
): Record<'game_club' | 'bar', number> {
  const totals = { game_club: 0, bar: 0 };
  for (const row of investments) {
    if (row.date.slice(0, 7) !== month) continue;
    totals[row.payment_source === 'bar' ? 'bar' : 'game_club'] += Number(row.amount ?? 0);
  }
  return totals;
}

/** What can still be taken from one method: never more than the Game Club month balance. */
export function availableForPaymentMethod(methodAvailable: number, gameClubAvailable: number): number {
  return Math.max(0, Math.min(methodAvailable, gameClubAvailable));
}

/**
 * The "All" withdrawal limit when Game Club money is taken method by method
 * (142): what the methods hold, never more than the Game Club month balance,
 * plus the bar. Profit held in dollars is in neither, so it stays out.
 */
export function allSourcesWithdrawable(
  methodAvailable: readonly number[],
  gameClubAvailable: number,
  barAvailable: number,
): number {
  const methods = methodAvailable.reduce((sum, amount) => sum + Math.max(0, amount), 0);
  return Math.max(0, Math.min(methods, gameClubAvailable)) + Math.max(0, barAvailable);
}

/**
 * What the owner can still take from the two businesses together, and each
 * side's share of it, the same as the "All" withdrawal allows
 * (`allSourcesWithdrawable`). Each side counts from zero: a bar that is short
 * this month does not take money away from the Game Club. When Game Club money
 * is taken method by method (142), its part is what the methods hold, never
 * more than its month balance, so profit held in dollars stays out. A negative
 * side keeps its own figure on its card.
 */
export function ownerLeftToTake(input: {
  gameClub: number;
  bar: number;
  /** What each Game Club payment method can give; null or absent before migration 142. */
  gameClubMethods?: readonly number[] | null;
}): { total: number; shares: [gameClub: number, bar: number] } {
  const gameClub = input.gameClubMethods
    ? allSourcesWithdrawable(input.gameClubMethods, input.gameClub, 0)
    : Math.max(0, input.gameClub);
  const bar = Math.max(0, input.bar);
  const total = gameClub + bar;
  return { total, shares: total > 0 ? [gameClub / total, bar / total] : [0, 0] };
}

export interface MonthCarryovers {
  /** Net carried per source: money in from the previous month minus money on to the next. */
  bySource: Record<OwnerWithdrawalSource, number>;
  /** Net carried per Game Club payment method. */
  byMethod: Record<OwnerWithdrawalPaymentMethod, number>;
}

/** Net carryovers touching one YYYY-MM month: incoming adds, outgoing subtracts. */
export function carryoversForMonth(
  carryovers: readonly OwnerProfitCarryover[],
  month: string,
): MonthCarryovers {
  const bySource: Record<OwnerWithdrawalSource, number> = { game_club: 0, bar: 0 };
  const byMethod = Object.fromEntries(
    OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [method, 0]),
  ) as Record<OwnerWithdrawalPaymentMethod, number>;

  for (const row of carryovers) {
    const sign = row.to_month.slice(0, 7) === month ? 1 : row.from_month.slice(0, 7) === month ? -1 : 0;
    if (sign === 0) continue;
    const amount = sign * Number(row.amount ?? 0);
    bySource[row.source] += amount;
    if (row.source === 'game_club' && row.payment_method && row.payment_method in byMethod) {
      byMethod[row.payment_method] += amount;
    }
  }

  return { bySource, byMethod };
}

function withCarried(balance: AvailableSourceBalance, carried: number): AvailableSourceBalance {
  const available = balance.available + carried;
  return { ...balance, available, overdrawnBy: Math.max(0, -available) };
}

/**
 * Applies carryovers to independent month balances. Earnings and withdrawals
 * stay as recorded; only what is left to take moves between months. Months
 * after `throughMonth` (YYYY-MM) are left out, like future withdrawals.
 */
export function applyOwnerProfitCarryovers(
  byMonth: AvailableMoneyByMonth,
  carryovers: readonly OwnerProfitCarryover[],
  throughMonth?: string,
): AvailableMoneyByMonth {
  const months = new Set(Object.keys(byMonth));
  for (const row of carryovers) {
    months.add(row.from_month.slice(0, 7));
    months.add(row.to_month.slice(0, 7));
  }

  const result: AvailableMoneyByMonth = {};
  for (const month of [...months].sort()) {
    if (throughMonth !== undefined && month > throughMonth) continue;
    const base = byMonth[month] ?? sumAvailableMoneyResults([]);
    const { bySource } = carryoversForMonth(carryovers, month);
    const gameClub = withCarried(base.gameClub, bySource.game_club);
    const bar = withCarried(base.bar, bySource.bar);
    result[month] = {
      ...base,
      gameClub,
      bar,
      hasOverWithdrawal: gameClub.overdrawnBy > 0 || bar.overdrawnBy > 0 || base.invalidWithdrawals.length > 0,
    };
  }
  return result;
}

/**
 * All-time owner totals across month balances. A carryover out of the current
 * month lands in a month `byMonth` leaves out until it arrives, so that money
 * is counted here: it is still left to take, and nothing can have drawn on it.
 */
export function sumOwnerBalances(
  byMonth: AvailableMoneyByMonth,
  carryovers: readonly OwnerProfitCarryover[],
  throughMonth: string,
): AvailableMoneyResult {
  const total = sumAvailableMoneyResults(Object.values(byMonth));
  for (const row of carryovers) {
    if (row.to_month.slice(0, 7) <= throughMonth) continue;
    total[row.source === 'bar' ? 'bar' : 'gameClub'].available += Number(row.amount ?? 0);
  }
  return total;
}

/**
 * Game Club money left per payment method for every month with activity,
 * keyed `YYYY-MM`. Groups the ledgers by month once, then applies the canonical
 * per-method calculation to each month.
 */
export function gameClubMoneyLeftByPaymentMethodByMonth(
  cashRows: readonly DailyCashRow[],
  expenseRows: readonly ExpenseRow[],
  debtPaymentRows: readonly DebtPaymentValueRow[],
): Record<string, MoneyLeftByPaymentMethod> {
  const months = new Map<string, { cash: DailyCashRow[]; expenses: ExpenseRow[]; debtPayments: DebtPaymentValueRow[] }>();
  const bucket = (date: string) => {
    const month = date.slice(0, 7);
    let rows = months.get(month);
    if (!rows) {
      rows = { cash: [], expenses: [], debtPayments: [] };
      months.set(month, rows);
    }
    return rows;
  };
  for (const row of cashRows) bucket(row.date).cash.push(row);
  for (const row of expenseRows) bucket(row.date).expenses.push(row);
  for (const row of debtPaymentRows) bucket(row.date).debtPayments.push(row);

  return Object.fromEntries([...months].map(([month, rows]) => [
    month,
    calculateGameClubMoneyLeftByPaymentMethod(rows.cash, rows.expenses, rows.debtPayments),
  ]));
}
