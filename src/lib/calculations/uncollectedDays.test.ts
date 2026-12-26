import { describe, expect, it } from 'vitest';
import { listUncollectedDays } from './uncollectedDays';
import type { DailyCashRow, ExpenseRow } from './dashboardMetrics';
import type { MoneyExchangeRow } from './moneyExchanges';

const cash = (date: string, cashIncome: number, terminal = 0): DailyCashRow => ({
  date,
  cash_income: cashIncome,
  terminal_income: terminal,
  card_income: 0,
  playstation_income: 0,
});

const expense = (date: string, amount: number, extra: Partial<ExpenseRow> = {}): ExpenseRow => ({
  id: `e-${date}-${amount}`,
  date,
  amount,
  category: 'other',
  payment_method: 'cash',
  payment_source: 'game_club',
  comment: null,
  created_at: `${date}T10:00:00Z`,
  ...extra,
});

const base = {
  from: '2026-12-01',
  to: '2026-12-11',
  expenseRows: [] as ExpenseRow[],
  collectedMoves: [],
  collectedDates: [] as string[],
  tillHeld: null,
};

describe('listUncollectedDays', () => {
  it('lists closed days not ticked collected, oldest first, with what is due per method', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-09', 400_000, 100_000), cash('2026-12-10', 300_000), cash('2026-12-11', 200_000)],
      collectedDates: ['2026-12-10'],
    });
    expect(days).toEqual([
      { date: '2026-12-09', amount: 500_000, byMethod: { cash: 400_000, terminal: 100_000 } },
      { date: '2026-12-11', amount: 200_000, byMethod: { cash: 200_000 } },
    ]);
  });

  it('takes off the day\'s till-paid expenses and its collections, and pays the day itself first for its own collection', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-10', 500_000), cash('2026-12-11', 300_000)],
      expenseRows: [
        expense('2026-12-10', 100_000),
        // Paid out of collected money: never left the till.
        expense('2026-12-10', 50_000, { paid_from_collected: true }),
      ],
      collectedMoves: [
        { kind: 'collect', date: '2026-12-10', method: 'cash', amount: 150_000, ownDay: true },
        { kind: 'collect', date: '2026-12-11', method: 'cash', amount: 300_000, ownDay: true },
        // The bar's cash is not Game Club money.
        { kind: 'collect', date: '2026-12-10', method: 'bar', amount: 999_000 },
      ],
    });
    // 10 Dec keeps 250 000 after its own collect; the 11th's 300 000 is the 11th's own money.
    expect(days).toEqual([{ date: '2026-12-10', amount: 250_000, byMethod: { cash: 250_000 } }]);
  });

  it('caps the days by what the admin still holds, newest days first', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-08', 300_000), cash('2026-12-09', 300_000), cash('2026-12-10', 300_000)],
      tillHeld: { cash: 450_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(days).toEqual([
      { date: '2026-12-09', amount: 150_000, byMethod: { cash: 150_000 } },
      { date: '2026-12-10', amount: 300_000, byMethod: { cash: 300_000 } },
    ]);
  });

  it('keeps to the month and leaves out days with nothing due', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-11-30', 900_000), cash('2026-12-05', 0), cash('2026-12-06', 100_000), cash('2026-12-12', 100_000)],
      expenseRows: [expense('2026-12-06', 150_000)],
      tillHeld: { cash: -50_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(days).toEqual([]);
  });

  it('takes off the day\'s reserve deposits from the till', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-10', 500_000)],
      reserveMoves: [{ date: '2026-12-10', source: 'game_club', method: 'cash', amount: 200_000 }],
    });
    expect(days).toEqual([{ date: '2026-12-10', amount: 300_000, byMethod: { cash: 300_000 } }]);
  });

  it('follows money exchanged between methods on the day', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-10', 0, 1_000_000)],
      exchangeRows: [{ date: '2026-12-10', from_method: 'terminal', to_method: 'cash', from_amount: 1_000_000, to_amount: 1_000_000 } as MoneyExchangeRow],
      tillHeld: { cash: 1_000_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(days).toEqual([{ date: '2026-12-10', amount: 1_000_000, byMethod: { cash: 1_000_000 } }]);
  });

  const three = { ...base, to: '2026-12-12', cashRows: [cash('2026-12-10', 300_000), cash('2026-12-11', 300_000), cash('2026-12-12', 300_000)] };

  it('keeps an earlier open day listed when a later day is closed', () => {
    const days = listUncollectedDays({
      ...three,
      collectedMoves: [{ kind: 'collect', date: '2026-12-12', method: 'cash', amount: 300_000, ownDay: true }],
      collectedDates: ['2026-12-12'],
      tillHeld: { cash: 600_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(days.map(({ date, amount }) => [date, amount])).toEqual([['2026-12-10', 300_000], ['2026-12-11', 300_000]]);
  });

  it('lets a collection that swept several days cover the oldest days first', () => {
    const swept = (amount: number) => listUncollectedDays({
      ...three, collectedMoves: [{ kind: 'collect', date: '2026-12-12', method: 'cash', amount }],
      tillHeld: { cash: 900_000 - amount, terminal: 0, card: 0, playstation: 0 },
    });
    expect(swept(600_000)).toEqual([{ date: '2026-12-12', amount: 300_000, byMethod: { cash: 300_000 } }]);
    expect(swept(900_000)).toEqual([]);
  });

  it('counts a collection of a day without a cash row, which is never listed itself', () => {
    const days = listUncollectedDays({
      ...three, collectedMoves: [{ kind: 'collect', date: '2026-12-09', method: 'cash', amount: 100_000 }, { kind: 'collect', date: '2026-12-11', method: 'cash', amount: 400_000 }],
    });
    // Money taken on the 9th pays no later day; the 11th's pays the 10th first.
    expect(days.map(({ date, amount }) => [date, amount])).toEqual([['2026-12-11', 200_000], ['2026-12-12', 300_000]]);
  });

  it('names the newer day, not the older one, after older money was taken by hand on it (review case A)', () => {
    const days = listUncollectedDays({
      ...base,
      cashRows: [cash('2026-12-10', 700_000), cash('2026-12-11', 600_000)],
      collectedMoves: [{ kind: 'collect', date: '2026-12-11', method: 'cash', amount: 700_000 }],
      tillHeld: { cash: 600_000, terminal: 0, card: 0, playstation: 0 },
    });
    expect(days).toEqual([{ date: '2026-12-11', amount: 600_000, byMethod: { cash: 600_000 } }]);
  });
});
