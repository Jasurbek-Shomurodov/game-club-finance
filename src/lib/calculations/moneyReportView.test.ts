import { describe, expect, it } from 'vitest';
import { buildMoneyReport, buildFilteredMoneyReport, collectedPaidBarPurchases } from './moneyReport';
import { buildPeriodMoneyReport, EMPTY_MONEY_REPORT_LEDGERS, EMPTY_PERIOD_MONEY_REPORT, type MoneyReportLedgers } from './moneyReportView';

const ledgers: MoneyReportLedgers = {
  cash: [{ date: '2026-11-03', cash_income: 900_000, terminal_income: 300_000, card_income: 0, playstation_income: 0 }],
  expenses: [
    { id: 'e1', date: '2026-11-04', amount: 100_000, category: 'cleaning', payment_method: 'cash', payment_source: 'game_club', comment: null, created_at: '2026-11-04T10:00:00Z' },
    { id: 'e2', date: '2026-11-11', amount: 30_000, category: 'supplies', payment_method: 'cash', payment_source: 'bar', comment: null, created_at: '2026-11-11T10:00:00Z' },
  ],
  debtPayments: [],
  debts: [],
  barSales: [{ date: '2026-11-11', bar_income: 200_000 }],
  stockPurchases: [{ date: '2026-11-11', quantity: 10, cost_price: 6_000 }],
  exchanges: [],
  reserveMoves: [{ date: '2026-11-15', source: 'game_club', method: 'cash', amount: 100_000 }],
  collectedMoves: [{ kind: 'expense', id: 'purchase-1', date: '2026-11-11', method: 'bar', amount: -60_000, comment: null, createdBy: null, createdAt: '2026-11-11T10:00:00Z' }],
};

describe('buildPeriodMoneyReport', () => {
  it('is Reports\' whole-period report: no filter, with what collected bar money paid kept in the bar till', () => {
    expect(buildPeriodMoneyReport(ledgers)).toEqual(buildFilteredMoneyReport(
      ledgers.cash, ledgers.expenses, ledgers.debtPayments, 'all', ledgers.barSales, ledgers.stockPurchases,
      ledgers.exchanges, ledgers.reserveMoves, collectedPaidBarPurchases(ledgers.collectedMoves, ledgers.expenses),
    ));
    // 200 000 sales - 60 000 stock (collected money paid it) - 30 000 bar expense.
    expect(buildPeriodMoneyReport(ledgers).days.find((day) => day.date === '2026-11-11')!.barLeft).toBe(170_000);
  });

  it('is buildMoneyReport of the same rows without collected moves', () => {
    const rows = { ...ledgers, collectedMoves: [] };
    expect(buildPeriodMoneyReport(rows)).toEqual(buildMoneyReport(
      rows.cash, rows.expenses, rows.debtPayments, rows.barSales, rows.stockPurchases, rows.exchanges, rows.reserveMoves,
    ));
  });

  it('builds an empty report from no ledgers', () => {
    expect(buildPeriodMoneyReport(EMPTY_MONEY_REPORT_LEDGERS)).toEqual(buildMoneyReport([], []));
    expect(EMPTY_PERIOD_MONEY_REPORT).toEqual(buildMoneyReport([], []));
  });
});
