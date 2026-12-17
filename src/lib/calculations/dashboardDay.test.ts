import { describe, expect, it } from 'vitest';
import { buildDashboardDaySummary } from './dashboardDay';
import { buildPeriodTrend, type DailyCashRow, type DebtPaymentValueRow, type DebtValueRow, type ExpenseRow, type StockCountRow } from './dashboardMetrics';

const cash = (date: string, cash_income: number, terminal_income = 0, card_income = 0, playstation_income = 0): DailyCashRow => ({
  date, cash_income, terminal_income, card_income, playstation_income,
});
const stock = (date: string, bar_income: number, bar_cost: number): StockCountRow => ({
  date, bar_income, bar_cost, bar_profit: bar_income - bar_cost, sold_quantity: 1,
});
const expense = (date: string, amount: number, payment_source: ExpenseRow['payment_source'], extra: Partial<ExpenseRow> = {}): ExpenseRow => ({
  id: `${date}-${amount}-${payment_source}`, date, amount, category: 'other', payment_source, comment: null, created_at: `${date}T10:00:00Z`, ...extra,
});
const debt = (date: string, amount: number): DebtValueRow => ({ date, amount, remaining_amount: amount, status: 'unpaid' });
const debtPayment = (date: string, amount: number): DebtPaymentValueRow => ({ date, amount, payment_method: 'cash' });

const ledgers = {
  cashRows: [
    cash('2026-11-02', 500_000, 300_000, 150_000, 50_000),
    // A second entry of the same day is added to the first.
    cash('2026-11-02', 100_000),
    cash('2026-11-03', 700_000, 0, 0, 20_000),
    cash('2026-11-05', 900_000),
  ],
  stockRows: [
    stock('2026-11-02', 400_000, 250_000),
    stock('2026-11-02', 100_000, 60_000),
    stock('2026-11-05', 800_000, 500_000),
  ],
  expenseRows: [
    expense('2026-11-02', 120_000, 'game_club'),
    // No source is game-club money, as on the dashboard cards.
    expense('2026-11-02', 30_000, null),
    expense('2026-11-02', 40_000, 'bar'),
    // A purchase the reserve paid stays in its side's expenses and profit.
    expense('2026-11-02', 10_000, 'bar', { paid_from_reserve: true }),
    expense('2026-11-04', 75_000, 'game_club'),
    expense('2026-11-04', 25_000, 'bar'),
    expense('2026-11-05', 999_000, 'game_club'),
  ],
  debtRows: [debt('2026-11-02', 80_000), debt('2026-11-04', 60_000), debt('2026-11-05', 1_000)],
  // Paid back on the 2nd (with that day's takings) and on the 6th, a day with nothing else.
  debtPaymentRows: [debtPayment('2026-11-02', 40_000), debtPayment('2026-11-06', 25_000)],
};

describe('buildDashboardDaySummary', () => {
  it('breaks a day with both sides into each side\'s own figures', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-02');
    expect(day.date).toBe('2026-11-02');
    expect(day.gameClub).toEqual({
      recorded: true,
      cash: 600_000,
      terminal: 300_000,
      card: 150_000,
      playstation: 50_000,
      debtIncome: 80_000,
      income: 1_180_000,
      // The takings and the 40 000 paid back that day (D8).
      received: 1_140_000,
      debtsPaidBack: 40_000,
      expenses: 150_000,
      salaryRepaidShortages: 0,
      profit: 1_030_000,
    });
    expect(day.bar).toEqual({
      recorded: true,
      sales: 500_000,
      cost: 310_000,
      chargedToStaff: 0,
      expenses: 50_000,
      salaryRepaidShortages: 0,
      profit: 140_000,
    });
  });

  it('shows the day\'s charge credit and takes shortages repaid from salary off each side\'s profit (228)', () => {
    const withCharges = {
      ...ledgers,
      stockRows: [{ ...stock('2026-11-02', 400_000, 250_000), charge_credit: 20_000 }, ...ledgers.stockRows.slice(1)],
      shortageSalaryRows: [
        { date: '2026-11-02', amount: 9_000, payment_source: 'bar' as const },
        { date: '2026-11-02', amount: 5_000, payment_source: 'game_club' as const },
        // Another day's stays there.
        { date: '2026-11-03', amount: 7_000, payment_source: 'game_club' as const },
      ],
    };
    const day = buildDashboardDaySummary(withCharges, '2026-11-02');
    expect(day.bar).toMatchObject({ cost: 310_000, chargedToStaff: 20_000, salaryRepaidShortages: 9_000, expenses: 50_000, profit: 131_000 });
    expect(day.gameClub).toMatchObject({ expenses: 150_000, salaryRepaidShortages: 5_000, profit: 1_025_000, received: 1_140_000 });
  });

  it('keeps the methods, PlayStation and new debts adding up to the game club\'s income', () => {
    const { gameClub } = buildDashboardDaySummary(ledgers, '2026-11-02');
    expect(gameClub.cash + gameClub.terminal + gameClub.card + gameClub.playstation + gameClub.debtIncome).toBe(gameClub.income);
    expect(gameClub.income - gameClub.expenses).toBe(gameClub.profit);
  });

  it('marks the bar as not recorded on a day with only the game club', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-03');
    expect(day.gameClub.recorded).toBe(true);
    expect(day.gameClub.income).toBe(720_000);
    expect(day.gameClub.playstation).toBe(20_000);
    expect(day.gameClub.expenses).toBe(0);
    expect(day.gameClub.profit).toBe(720_000);
    expect(day.bar).toEqual({ recorded: false, sales: 0, cost: 0, chargedToStaff: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0 });
  });

  it('counts a new debt as a recorded game club day without a cash entry', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-04');
    expect(day.gameClub.recorded).toBe(true);
    expect(day.gameClub.cash).toBe(0);
    expect(day.gameClub.debtIncome).toBe(60_000);
    expect(day.gameClub.income).toBe(60_000);
    expect(day.gameClub.expenses).toBe(75_000);
    expect(day.gameClub.profit).toBe(-15_000);
  });

  it('splits the day\'s expenses by who paid, on a side with no entry too', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-04');
    expect(day.bar.recorded).toBe(false);
    expect(day.bar.expenses).toBe(25_000);
    expect(day.bar.profit).toBe(-25_000);
    expect(day.gameClub.expenses).toBe(75_000);
  });

  it('equals the day\'s point on the trend charts for every day', () => {
    const range = { from: '2026-11-01', to: '2026-11-06' };
    const trend = buildPeriodTrend(range, ledgers.cashRows, ledgers.stockRows, ledgers.debtRows);
    expect(trend).toHaveLength(6);
    for (const row of trend) {
      const day = buildDashboardDaySummary(ledgers, row.date);
      expect(day.gameClub.income).toBe(row.gameClubIncome);
      expect(day.bar.sales).toBe(row.barSales);
    }
  });

  it('ignores every other day\'s rows, and a day with nothing is not recorded', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-01');
    expect(day.gameClub).toEqual({
      recorded: false, cash: 0, terminal: 0, card: 0, playstation: 0, debtIncome: 0, income: 0, received: 0, debtsPaidBack: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0,
    });
    expect(day.bar).toEqual({ recorded: false, sales: 0, cost: 0, chargedToStaff: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0 });
    // The 5th's large expense and sales stay on the 5th.
    const fifth = buildDashboardDaySummary(ledgers, '2026-11-05');
    expect(fifth.gameClub.expenses).toBe(999_000);
    expect(fifth.gameClub.income).toBe(901_000);
    expect(fifth.bar.sales).toBe(800_000);
  });

  it('reads income and money received from the one day function Reports reads (D8)', () => {
    // A debt written: income, no money in. Takings with a debt paid back: money in above income.
    const fourth = buildDashboardDaySummary(ledgers, '2026-11-04');
    expect([fourth.gameClub.income, fourth.gameClub.received, fourth.gameClub.debtsPaidBack]).toEqual([60_000, 0, 0]);
    const second = buildDashboardDaySummary(ledgers, '2026-11-02');
    expect(second.gameClub.received - second.gameClub.debtsPaidBack + second.gameClub.debtIncome).toBe(second.gameClub.income);
    // A debt payment alone: money in, no income, and the day still has no income entry of its own.
    const sixth = buildDashboardDaySummary(ledgers, '2026-11-06');
    expect(sixth.gameClub).toMatchObject({ recorded: false, income: 0, received: 25_000, debtsPaidBack: 25_000 });
  });

  it('never adds the game club and the bar together', () => {
    const day = buildDashboardDaySummary(ledgers, '2026-11-02');
    expect(Object.keys(day)).toEqual(['date', 'gameClub', 'bar']);
    expect(Object.values(day.gameClub)).not.toContain(day.gameClub.income + day.bar.sales);
    expect(Object.values(day.bar)).not.toContain(day.gameClub.income + day.bar.sales);
  });
});
