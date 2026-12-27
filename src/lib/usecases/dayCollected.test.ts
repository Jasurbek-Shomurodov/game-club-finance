import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_MONEY_REPORT_LEDGERS, type MoneyReportLedgers } from '@/lib/calculations/moneyReportView';

const mocks = vi.hoisted(() => ({ fetchMoneyReportRows: vi.fn() }));
vi.mock('@/lib/repositories/periodLedgers', () => ({ fetchMoneyReportRows: mocks.fetchMoneyReportRows }));

import { loadCollectedDayMoney, summarizeCollectedDay } from './dayCollected';

const CLUB = 'club-1';
const DATE = '2026-12-18';

function ledgers(parts: Partial<MoneyReportLedgers>) {
  return { ...EMPTY_MONEY_REPORT_LEDGERS, ...parts, source: 'tables' as const };
}

describe('loadCollectedDayMoney', () => {
  beforeEach(() => mocks.fetchMoneyReportRows.mockReset());

  it('gives the figures Reports shows on the day: cash left after a cash salary, not the cash that came in (REP-R90)', async () => {
    // Square, 18 Dec 2026: 1 314 000 cash, 2 867 000 terminal, 80 000 PlayStation; an 80 000 cash cleaning salary.
    mocks.fetchMoneyReportRows.mockResolvedValue(ledgers({
      cash: [{ id: 'c1', date: DATE, cash_income: 1_314_000, terminal_income: 2_867_000, card_income: 0, playstation_income: 80_000 }] as never,
      expenses: [{ id: 'e1', date: DATE, amount: 80_000, category: 'salary', payment_method: 'cash', payment_source: 'game_club', comment: 'Uborka' }] as never,
      barSales: [{ date: DATE, bar_income: 525_000 }] as never,
    }));
    const money = await loadCollectedDayMoney({} as never, CLUB, DATE);
    expect(mocks.fetchMoneyReportRows).toHaveBeenCalledWith({}, CLUB, { from: DATE, to: DATE }, {
      dollarAmounts: true, collectedPaid: true, debtsWritten: true, snapshot: false,
    });
    expect(money).toMatchObject({
      received: 4_261_000,
      gameClubExpenses: 80_000,
      total: 4_181_000,
      methods: [
        { method: 'cash', amount: 1_234_000 },
        { method: 'terminal', amount: 2_867_000 },
        { method: 'playstation', amount: 80_000 },
      ],
      barSales: 525_000,
      barLeft: 525_000,
      debtPaymentsTotal: 0,
    });
  });

  it('has the QR payments apart from the method that holds them, as Reports\' day header (243)', async () => {
    const row = { id: 'c1', date: DATE, cash_income: 10_000, terminal_income: 50_000, card_income: 0, playstation_income: 0 };
    mocks.fetchMoneyReportRows.mockResolvedValue(ledgers({ cash: [{ ...row, qr_income: 616_000, qr_kind: 'auto' }] as never }));
    expect(await loadCollectedDayMoney({} as never, CLUB, DATE)).toMatchObject({ received: 676_000, methods: [{ method: 'cash', amount: 10_000 }, { method: 'terminal', amount: 50_000 }, { method: 'qr', amount: 616_000 }] });
    // Spent more by Terminal than it took in: below 0, although the two together are not.
    const paid = { id: 'e1', date: DATE, amount: 80_000, category: 'supplies', payment_method: 'terminal', payment_source: 'game_club' };
    mocks.fetchMoneyReportRows.mockResolvedValue(ledgers({ cash: [{ ...row, qr_income: 80_000, qr_kind: 'auto', terminal_income: 0 }] as never, expenses: [paid] as never }));
    expect((await loadCollectedDayMoney({} as never, CLUB, DATE)).methods).toEqual([{ method: 'cash', amount: 10_000 }, { method: 'terminal', amount: -80_000 }, { method: 'qr', amount: 80_000 }]);
    mocks.fetchMoneyReportRows.mockResolvedValue(ledgers({ cash: [row] as never }));
    expect(await loadCollectedDayMoney({} as never, CLUB, DATE)).toMatchObject({ methods: [{ method: 'cash', amount: 10_000 }, { method: 'terminal', amount: 50_000 }] });
  });

  it('counts the debts paid that day by method inside what came in', async () => {
    mocks.fetchMoneyReportRows.mockResolvedValue(ledgers({
      debtPayments: [
        { id: 'p1', date: DATE, amount: 100_000, payment_method: 'cash' },
        { id: 'p2', date: DATE, amount: 50_000, payment_method: 'card' },
      ] as never,
    }));
    const money = await loadCollectedDayMoney({} as never, CLUB, DATE);
    expect(money.received).toBe(150_000);
    expect(money.debtPaymentsTotal).toBe(150_000);
    expect(money.debtPayments).toEqual([{ method: 'cash', amount: 100_000 }, { method: 'card', amount: 50_000 }]);
  });

  it('is all zero for a day with nothing in it', () => {
    expect(summarizeCollectedDay(undefined, [])).toEqual({
      received: 0, gameClubExpenses: 0, debtsWritten: 0, total: 0, methods: [],
      barSales: 0, barPurchases: 0, barExpenses: 0, barLeft: 0, debtPaymentsTotal: 0, debtPayments: [],
    });
  });
});
