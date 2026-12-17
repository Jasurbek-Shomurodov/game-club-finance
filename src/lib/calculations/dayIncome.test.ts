import { describe, expect, it } from 'vitest';
import { calculateFinancialReportTotals } from './dailyReport';
import { dayIncomeAndReceived } from './dayIncome';
import type { DailyCashRow } from './dashboardMetrics';

const cash = (cash_income: number, terminal_income = 0, card_income = 0, playstation_income = 0): DailyCashRow => ({
  date: '2026-11-10', cash_income, terminal_income, card_income, playstation_income,
});

describe('dayIncomeAndReceived (D8)', () => {
  it('counts a debt written that day as income and a debt paid back as money received', () => {
    expect(dayIncomeAndReceived({
      cashRows: [cash(500_000, 300_000, 150_000, 50_000), cash(100_000)],
      debtRows: [{ amount: 80_000 }, { amount: 20_000 }],
      debtPaymentRows: [{ amount: 60_000 }],
    })).toEqual({ takings: 1_100_000, debtsWritten: 100_000, debtsPaidBack: 60_000, income: 1_200_000, received: 1_160_000 });
  });

  it('gives a day with only a debt written income and no money received', () => {
    expect(dayIncomeAndReceived({ cashRows: [], debtRows: [{ amount: 300_000 }], debtPaymentRows: [] }))
      .toEqual({ takings: 0, debtsWritten: 300_000, debtsPaidBack: 0, income: 300_000, received: 0 });
  });

  it('gives a day with only a debt payment money received and no income', () => {
    expect(dayIncomeAndReceived({ cashRows: [], debtRows: [], debtPaymentRows: [{ amount: 100_000 }] }))
      .toEqual({ takings: 0, debtsWritten: 0, debtsPaidBack: 100_000, income: 0, received: 100_000 });
  });

  it('reads a missing or text amount as a number and an empty day as zeros', () => {
    expect(dayIncomeAndReceived({ cashRows: [], debtRows: [{ amount: '1500.5' }, { amount: null }], debtPaymentRows: [{}] }))
      .toEqual({ takings: 0, debtsWritten: 1_500.5, debtsPaidBack: 0, income: 1_500.5, received: 0 });
    expect(dayIncomeAndReceived({ cashRows: [], debtRows: [], debtPaymentRows: [] }))
      .toEqual({ takings: 0, debtsWritten: 0, debtsPaidBack: 0, income: 0, received: 0 });
  });

  it("rounds each figure to the tiyin once, and its income is the day's report income to the last bit", () => {
    const rows = { cashRows: [cash(0.1, 0.2)], debtRows: [{ amount: 0.1 }], debtPaymentRows: [{ amount: 0.7 }] };
    const day = dayIncomeAndReceived(rows);
    expect(day).toEqual({ takings: 0.3, debtsWritten: 0.1, debtsPaidBack: 0.7, income: 0.4, received: 1 });
    const totals = calculateFinancialReportTotals({ manualIncome: 0.1 + 0.2, debtIncome: 0.1, stockRows: [], purchaseRows: [], expenseRows: [], shortageSalaryRows: [] });
    expect(day.income).toBe(totals.gameClubIncome);
  });
});
