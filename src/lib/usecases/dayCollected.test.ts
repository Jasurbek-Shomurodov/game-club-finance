import { describe, expect, it } from 'vitest';
import { summarizeCollectedDay } from './dayCollected';

const DATE = '2026-12-08';

describe('summarizeCollectedDay', () => {
  it('counts each method, the bar apart from the club and the debts paid that day', () => {
    const money = summarizeCollectedDay({
      enabledPaymentMethods: ['cash', 'terminal', 'card'],
      cashRows: [{ date: DATE, cash_income: 1_200_000, terminal_income: 800_000, card_income: 0, playstation_income: 150_000 }],
      debtPaymentRows: [
        { date: DATE, amount: 100_000, payment_method: 'cash' },
        { date: DATE, amount: 50_000, payment_method: 'card' },
        { date: DATE, amount: 20_000, payment_method: 'cash' },
      ],
      stockRows: [{ date: DATE, bar_income: 300_000 }, { date: DATE, bar_income: 150_000 }],
    } as never);
    expect(money).toEqual({
      methods: [
        { method: 'cash', amount: 1_200_000 },
        { method: 'terminal', amount: 800_000 },
        { method: 'card', amount: 0 },
        { method: 'playstation', amount: 150_000 },
      ],
      gameClubTotal: 2_150_000,
      barSales: 450_000,
      debtPaymentsTotal: 170_000,
      debtPayments: [{ method: 'cash', amount: 120_000 }, { method: 'card', amount: 50_000 }],
    });
  });

  it('leaves out PlayStation without takings and a disabled method without money; an empty day is all zero', () => {
    const money = summarizeCollectedDay({ enabledPaymentMethods: ['cash', 'terminal'], cashRows: [], debtPaymentRows: [], stockRows: [] });
    expect(money).toEqual({
      methods: [{ method: 'cash', amount: 0 }, { method: 'terminal', amount: 0 }],
      gameClubTotal: 0,
      barSales: 0,
      debtPaymentsTotal: 0,
      debtPayments: [],
    });
  });
});
