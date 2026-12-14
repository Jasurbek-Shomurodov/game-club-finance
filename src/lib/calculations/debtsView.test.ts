import { describe, expect, it } from 'vitest';
import { buildDebtsView, calculateOutstandingDebtsAsOf, debtsOpenAsOf, debtsStillOwed, namedDebtors, oncePerDebt } from './debtsView';

const debt = (id: string, person_name: string, date: string, amount: number, paid_amount: number, status = paid_amount >= amount ? 'paid' : paid_amount > 0 ? 'partial' : 'unpaid') => ({
  id, person_name, date, amount, paid_amount, remaining_amount: amount - paid_amount, status,
});

describe('buildDebtsView', () => {
  const debts = [
    debt('d4', 'Bek', '2026-12-10', 100_000, 0),
    debt('d3', ' ali ', '2026-11-30', 50_000, 20_000),
    debt('d2', 'Ali', '2026-11-01', 300_000, 300_000),
    debt('d1', 'ALI', '2026-11-01', 80_000, 0),
    debt('d0', 'Bek', '2026-11-10', 10_000, 0),
  ];

  it('gives the cards, both lists in the order read, person totals and ages on the business today', () => {
    const view = buildDebtsView(debts, { today: '2026-12-13' });
    expect(view.unpaid.map((row) => row.id)).toEqual(['d4', 'd3', 'd1', 'd0']);
    expect(view.paid.map((row) => row.id)).toEqual(['d2']);
    expect(view.summary).toEqual({ outstandingTotal: 220_000, debtorCount: 2, paidTotal: 320_000 });
    expect(view.personTotals.get('ali')).toEqual({ remaining: 110_000, count: 2 });
    expect(view.personTotals.get('bek')).toEqual({ remaining: 110_000, count: 2 });
    // The earliest open date (d1, 1 November: 42 days); the paid d2 of the same day does not count.
    expect(view.oldestUnpaid?.id).toBe('d1');
    expect(view.oldestAgeDays).toBe(42);
    // Over 30 days: d1 (42) and d0 (33); d3 is 13 days old.
    expect(view.overdueCount).toBe(2);
  });

  it('counts a debt exactly 30 days old as not yet overdue', () => {
    expect(buildDebtsView([debt('d', 'A', '2026-11-13', 1, 0)], { today: '2026-12-13' }).overdueCount).toBe(0);
    expect(buildDebtsView([debt('d', 'A', '2026-11-12', 1, 0)], { today: '2026-12-13' }).overdueCount).toBe(1);
  });

  it('keeps the first of two open debts on the same earliest day', () => {
    const view = buildDebtsView([debt('b', 'B', '2026-11-01', 1, 0), debt('a', 'A', '2026-11-01', 1, 0)], { today: '2026-11-02' });
    expect(view.oldestUnpaid?.id).toBe('b');
  });

  it('has no oldest debt and no age when nothing is owed', () => {
    expect(buildDebtsView([debt('d', 'A', '2026-11-01', 5, 5)], { today: '2026-12-13' })).toMatchObject({
      unpaid: [], oldestUnpaid: null, oldestAgeDays: null, overdueCount: 0, summary: { outstandingTotal: 0, debtorCount: 0, paidTotal: 5 },
    });
  });
});

describe('debtsStillOwed', () => {
  const rows = [
    debt('a', 'A', '2026-10-05', 300, 100),
    debt('b', 'B', '2026-10-20', 200, 200),
    debt('c', 'C', '2026-11-02', 50, 0),
  ];

  it('today: every debt not paid off, as read', () => {
    expect(debtsStillOwed(rows).map((row) => row.id)).toEqual(['a', 'c']);
  });

  it('at the end of a past day: debtsOpenAsOf over the payments after it', () => {
    const laterPayments = [{ debt_id: 'b', date: '2026-11-03', amount: 200 }, { debt_id: 'a', date: '2026-11-04', amount: 100 }];
    const asOf = { day: '2026-10-31', laterPayments };
    expect(debtsStillOwed(rows, asOf)).toEqual(debtsOpenAsOf(rows, laterPayments, '2026-10-31'));
    expect(debtsStillOwed(rows, asOf).map((row) => [row.id, row.remaining_amount, row.status])).toEqual([['a', 300, 'unpaid'], ['b', 200, 'unpaid']]);
  });
});

describe('the debts still owed at the end of a day: debtsOpenAsOf and Telegram', () => {
  const rows = [debt('a', 'A', '2026-10-05', 300, 100), debt('c', 'C', '2026-11-02', 50, 0)];
  const later = [{ debt_id: 'a', date: '2026-11-04', amount: 100 }];

  it('agree on rows read once', () => {
    const sum = debtsOpenAsOf(rows, later, '2026-11-03').reduce((total, row) => total + row.remaining_amount, 0);
    expect(calculateOutstandingDebtsAsOf(rows, later, '2026-11-03')).toBe(sum);
    expect(sum).toBe(350);
  });

  it('D7: a repeated row counts once in both (oncePerDebt)', () => {
    const repeated = [rows[0], rows[0]];
    expect(debtsOpenAsOf(repeated, [], '2026-11-03')).toHaveLength(1);
    expect(calculateOutstandingDebtsAsOf(repeated, [], '2026-11-03')).toBe(200);
    expect(calculateOutstandingDebtsAsOf(repeated, later, '2026-11-03')).toBe(300);
  });

  it('oncePerDebt keeps the first row of each id, and every row without an id', () => {
    type Row = { id?: string; remaining_amount: number };
    const first: Row = { id: 'a', remaining_amount: 1 };
    const second: Row = { id: 'a', remaining_amount: 2 };
    const noId: Row = { remaining_amount: 3 };
    const other: Row = { id: 'b', remaining_amount: 4 };
    expect(oncePerDebt([first, noId, second, noId, other])).toEqual([first, noId, noId, other]);
  });

  it('Telegram: a row without an amount is not capped and a row without an id gets no later payments', () => {
    expect(calculateOutstandingDebtsAsOf([{ remaining_amount: 70, status: 'unpaid' }], later, '2026-11-03')).toBe(70);
  });
});

describe('namedDebtors', () => {
  it('lists who still owes by person, largest first, leaving out debts without a name', () => {
    expect(namedDebtors([
      { person_name: 'Ali', date: '2026-11-01', remaining_amount: 100, status: 'unpaid' },
      { person_name: ' ali ', date: '2026-11-03', remaining_amount: 50, status: 'partial' },
      { person_name: 'Bek', date: '2026-11-02', remaining_amount: 400, status: 'unpaid' },
      { person_name: null, date: '2026-11-02', remaining_amount: 10, status: 'unpaid' },
    ])).toEqual([{ name: 'Bek', remaining: 400 }, { name: 'Ali', remaining: 150 }]);
  });
});
