import { describe, expect, it } from 'vitest';
import type { ExpenseRow } from './dashboardMetrics';
import type { MoneyExchangeRow } from './moneyExchanges';
import { buildMoneyReport, type MoneyReportCashRow, type MoneyReportDebtPaymentRow } from './moneyReport';
import {
  activityForPaymentMethods,
  activityUsesPaymentMethod,
  paymentMethodDayFigures,
  rowsForPaymentMethods,
  type PaymentMethodRows,
  type ReportPaymentMethod,
} from './reportPaymentMethodFilter';

const date = '2026-11-20';
const expense = (id: string, amount: number, payment_method: string, extra: Partial<ExpenseRow> = {}): ExpenseRow => ({
  id, date, amount, category: 'other', payment_method, payment_source: 'game_club', comment: null, created_at: `${date}T10:00:0${id.length}Z`, ...extra,
});
const cash: MoneyReportCashRow[] = [{ id: 'income', date, cash_income: 500, terminal_income: 300, card_income: 0, playstation_income: 100 }];
const debtPayments: MoneyReportDebtPaymentRow[] = [{ id: 'debt', date, amount: 50, payment_method: 'terminal' }];
const expenses: ExpenseRow[] = [
  expense('e1', 120, 'cash'),
  expense('e22', 40, 'terminal'),
  expense('e333', 30, 'cash', { payment_source: 'bar' }),
  expense('e4444', 200, 'usd', { usd_amount: 0.02, usd_rate: 10_000 }),
];
const exchanges: MoneyExchangeRow[] = [
  { id: 'x1', date, from_method: 'cash', to_method: 'terminal', from_amount: 100, to_amount: 100, rate: null },
  { id: 'x2', date, from_method: 'cash', to_method: 'usd', from_amount: 1000, to_amount: 0.1, rate: 10_000 },
];
const rows: PaymentMethodRows = { cash, expenses, debtPayments, exchanges };
const report = buildMoneyReport(cash, expenses, debtPayments, [], [], exchanges);
const activities = report.days[0].activities;
const ids = (...methods: ReportPaymentMethod[]) => activities
  .filter((activity) => activityUsesPaymentMethod(activity, methods))
  .map((activity) => activity.id);

const narrow = (...methods: ReportPaymentMethod[]) => {
  const methodRows = rowsForPaymentMethods(rows, methods);
  return paymentMethodDayFigures(
    buildMoneyReport(methodRows.cash, methodRows.expenses, methodRows.debtPayments, [], [], methodRows.exchanges),
    methods,
  ).get(date);
};

describe('report payment method filter', () => {
  it('keeps the entries that moved money in the method', () => {
    expect(ids('cash')).toEqual(['income', 'e1', 'e333', 'x1', 'x2']);
    expect(ids('terminal')).toEqual(['income', 'debt', 'e22', 'x1']);
    expect(ids('card')).toEqual([]);
    expect(ids('playstation')).toEqual(['income']);
    expect(ids('usd')).toEqual(['e4444', 'x2']);
  });

  it('gives each day only the method’s own figures', () => {
    // Cash: 500 in, 120 club expense, 100 to terminal and 1 000 into dollars; the bar expense is the bar's.
    expect(narrow('cash')).toEqual({ total: 500 - 120 - 100 - 1000, received: 500, gameClubExpenses: 120, barExpenses: 30 });
    expect(narrow('terminal')).toEqual({ total: 300 + 50 - 40 + 100, received: 350, gameClubExpenses: 40, barExpenses: 0 });
    // Dollar expenses take no sums from a method; buying dollars took 1 000 from Game Club money.
    expect(narrow('usd')).toEqual({ total: -1000, received: 0, gameClubExpenses: 0, barExpenses: 0 });
  });

  it('keeps only the chosen column of a daily income', () => {
    expect(rowsForPaymentMethods(rows, ['playstation']).cash).toEqual([
      { ...cash[0], cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 100 },
    ]);
    expect(rowsForPaymentMethods(rows, ['card']).cash).toEqual([]);
  });

  it('keeps the entries that moved money in any of several methods', () => {
    expect(ids('cash', 'terminal')).toEqual(['income', 'debt', 'e1', 'e22', 'e333', 'x1', 'x2']);
    expect(ids('card', 'usd')).toEqual(['e4444', 'x2']);
    expect(ids('playstation', 'card')).toEqual(['income']);
  });

  it('adds the chosen methods’ day figures, so money moved between two of them nets out', () => {
    // Cash and terminal: 800 in plus the 50 debt payment, 160 club expenses, 1 000 into dollars;
    // the 100 cash to terminal leaves one and reaches the other.
    expect(narrow('cash', 'terminal')).toEqual({
      total: (500 - 120 - 100 - 1000) + (300 + 50 - 40 + 100),
      received: 850,
      gameClubExpenses: 160,
      barExpenses: 30,
    });
    // A cash-to-terminal exchange alone, between two chosen methods, changes nothing.
    const exchangeOnly = rowsForPaymentMethods({ cash: [], expenses: [], debtPayments: [], exchanges: [exchanges[0]] }, ['cash', 'terminal']);
    expect(paymentMethodDayFigures(
      buildMoneyReport([], [], [], [], [], exchangeOnly.exchanges),
      ['cash', 'terminal'],
    ).get(date)?.total).toBe(0);
    // With dollars beside a UZS method, the day counts the UZS side: buying dollars is the cash leaving.
    expect(narrow('cash', 'usd')?.total).toBe(500 - 120 - 100 - 1000);
  });

  it('shows a daily income as the chosen methods’ share, and leaves other entries alone', () => {
    const income = {
      id: 'income', source: 'daily_cash', kind: 'income', category: null, amount: 2_947_000, paymentMethod: null,
      comment: null, createdAt: null, paymentBreakdown: { cash: 1_566_000, terminal: 1_116_000, card: 265_000, playstation: 0 },
    } as const;
    expect(activityForPaymentMethods(income, ['cash'])).toMatchObject({
      amount: 1_566_000,
      paymentBreakdown: { cash: 1_566_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(activityForPaymentMethods(income, ['cash', 'card']).amount).toBe(1_831_000);
    // No method chosen, or an entry with one method of its own: unchanged.
    expect(activityForPaymentMethods(income, [])).toBe(income);
    const expense = { ...income, id: 'e1', source: 'expense', kind: 'expense', amount: -1_000_000, paymentMethod: 'cash', paymentBreakdown: undefined } as const;
    expect(activityForPaymentMethods(expense, ['cash'])).toBe(expense);
  });

  it('keeps every chosen column of a daily income and zeroes the rest', () => {
    expect(rowsForPaymentMethods(rows, ['cash', 'playstation']).cash).toEqual([
      { ...cash[0], cash_income: 500, terminal_income: 0, card_income: 0, playstation_income: 100 },
    ]);
    expect(rowsForPaymentMethods(rows, ['usd']).cash).toEqual([]);
  });
});
