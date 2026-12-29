import type { CellValue, DataTable } from '@/lib/assistant/datasets';
import { isBarPaidExpense } from '@/lib/calculations/dashboardMetrics';

/** Payroll writes one `salary` expense per payment (record_salary_entry), with the employee in its comment. */
const SALARY_CATEGORY = 'salary';
/** A cash shortage's expense starts its comment with the employee it is on, "name: note" (record_cash_shortage, 163). */
const SHORTAGE_CATEGORY = 'shortage';

/** What a side's salary rows add up to. How many there were is not said. */
export interface SalariesLeftOut {
  side: 'game_club' | 'bar';
  amount: number;
}

const isSalary = (row: Record<string, CellValue>) => row.category === SALARY_CATEGORY;

/**
 * A dataset without what the app itself writes about one employee: the
 * separate salary records (their rows, employees and comments) and the comment
 * of a cash shortage, whose row, date and amount stay. Free text staff typed
 * in other comments is sent as it is. The salary totals stay, since every expense total includes
 * salaries, as on the admin pages; so a period's salary total can always be
 * read or worked out, and for one day it can be a single payment. What is not
 * told is how many payments a total holds.
 *
 * `expenses` loses its salary rows and gives their total per side, and its
 * shortage rows have no comment;
 * `categories` keeps its salary line per side without the count; `upcoming`
 * would keep a salary plan's amount but not its name (the database takes no
 * such plan today, 091). The in-app assistant is not changed by this.
 */
export function withoutEmployeeRecords(table: DataTable): { table: DataTable; salariesLeftOut?: SalariesLeftOut[] } {
  const changeSalaries = (change: Record<string, CellValue>) => ({
    table: { ...table, rows: table.rows.map((row) => (isSalary(row) ? { ...row, ...change } : row)) },
  });
  if (table.dataset === 'categories') return changeSalaries({ count: null });
  if (table.dataset === 'upcoming') return changeSalaries({ plan: null });
  if (table.dataset !== 'expenses') return { table };
  const salaries = table.rows.filter(isSalary);
  const salariesLeftOut = (['game_club', 'bar'] as const).flatMap((side) => {
    const rows = salaries.filter((row) => isBarPaidExpense({ payment_source: row.paymentSource === 'bar' ? 'bar' : 'game_club' }) === (side === 'bar'));
    return rows.length ? [{ side, amount: rows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0) }] : [];
  });
  const rows = table.rows
    .filter((row) => !isSalary(row))
    .map((row) => (row.category === SHORTAGE_CATEGORY ? { ...row, comment: null } : row));
  return { table: { ...table, rows }, salariesLeftOut };
}
