import { describe, expect, it } from 'vitest';
import { categoriesTable, expensesTable, stockTable, upcomingTable } from '@/lib/assistant/datasets';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import type { UpcomingPayments } from '@/lib/calculations/upcomingPayments';
import { withoutEmployeeRecords } from './salaries';

const expense = (values: Partial<ExpenseRow>): ExpenseRow => ({ id: 'e', date: '2026-12-01', amount: 100, category: 'rent', payment_source: 'game_club', comment: null, created_at: '', ...values });

describe('withoutEmployeeRecords', () => {
  it('drops salary rows and gives their total per side, never both sides together, without how many there were', () => {
    const { table, salariesLeftOut } = withoutEmployeeRecords(expensesTable([
      expense({}),
      expense({ category: 'salary', amount: 500, comment: 'Ali' }),
      expense({ category: 'salary', amount: 300, comment: 'Vali', payment_source: null }),
      expense({ category: 'salary', amount: 70, comment: 'Barman', payment_source: 'bar' }),
    ]));
    expect(table.rows.map((row) => row.category)).toEqual(['rent']);
    expect(salariesLeftOut).toEqual([{ side: 'game_club', amount: 800 }, { side: 'bar', amount: 70 }]);
  });

  it("keeps a cash shortage's row, date and amount without its comment, which names the employee, and every other comment", () => {
    const { table } = withoutEmployeeRecords(expensesTable([
      expense({ category: 'shortage', amount: 40, comment: 'Ali: drawer was short' }), expense({ comment: 'Paid to the landlord' }),
    ]));
    expect(table.rows).toEqual([
      expect.objectContaining({ date: '2026-12-01', category: 'shortage', amount: 40, comment: null }),
      expect.objectContaining({ category: 'rent', comment: 'Paid to the landlord' }),
    ]);
  });

  it('says so when there were none', () => {
    expect(withoutEmployeeRecords(expensesTable([expense({})])).salariesLeftOut).toEqual([]);
  });

  it('keeps the salary line of each side in categories, without its count', () => {
    const { table } = withoutEmployeeRecords(categoriesTable([
      expense({}), expense({ category: 'salary', amount: 300 }), expense({ category: 'salary', amount: 70, payment_source: 'bar' }),
    ]));
    expect(table.rows).toEqual([
      { side: 'game_club', category: 'salary', amount: 300, sharePct: 75, count: null },
      { side: 'game_club', category: 'rent', amount: 100, sharePct: 25, count: 1 },
      { side: 'bar', category: 'salary', amount: 70, sharePct: 100, count: null },
    ]);
  });

  it('hides the name of a salary plan and keeps the others', () => {
    const plan = (name: string, category: string) => ({ preset: { name, category }, remaining: 100, dueDate: '2026-12-05', usualDay: 5, overdue: false });
    const upcoming = { gameClub: { rows: [plan('Ali', 'salary'), plan('Hall', 'rent')], remaining: 200 }, bar: { rows: [], remaining: 0 } } as unknown as UpcomingPayments;
    const { table } = withoutEmployeeRecords(upcomingTable(upcoming));
    expect(table.rows.map((row) => [row.category, row.plan, row.remainingAmount])).toEqual([['salary', null, 100], ['rent', 'Hall', 100], [null, null, 200]]);
  });

  it('leaves every other dataset as it is', () => {
    const table = stockTable([]);
    expect(withoutEmployeeRecords(table)).toEqual({ table });
  });
});
