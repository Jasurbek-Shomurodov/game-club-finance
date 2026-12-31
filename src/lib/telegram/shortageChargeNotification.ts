import { formatCurrency } from '../formatters';
import type { ShortageChargeBasis } from '../calculations/shortageCharges';
import type { MeasuredAmount } from '../calculations/units';
import { authorLine, details, lines, noticeDate, unitTotals } from './messageParts';

/**
 * The staff group's notice for a bar shortage charged to an employee
 * (migration 215, docs/plans/shortage-charged-to-employee.md): Russian, one
 * emoji at the start of every line, amounts in UZS. One notice per person.
 */
export interface ShortageChargeNoticeInput {
  employee: string;
  /** The branch, when the notice goes to a staff group several branches share. */
  branch?: string | null;
  amount: number;
  basis: ShortageChargeBasis;
  /** What this person's charge covers, line by line. */
  units: readonly MeasuredAmount[];
  products: number;
  /** First and last write-off day the charge covers. */
  from: string;
  to: string;
  /**
   * What the employee owes for bar shortages after this charge. Never their
   * loans: the staff group reads this notice.
   */
  owesForShortages: number;
  by: string;
  comment?: string | null;
}

const BASIS = { sale: 'по цене продажи', cost: 'по себестоимости' } as const;

export const uzs = (value: number) => `${formatCurrency(value)} UZS`;

/** "1 товар", "3 товара", "8 товаров". */
export function productsLabel(count: number): string {
  const tens = count % 100;
  const ones = count % 10;
  const word = tens >= 11 && tens <= 14 ? 'товаров' : ones === 1 ? 'товар' : ones >= 2 && ones <= 4 ? 'товара' : 'товаров';
  return `${count} ${word}`;
}

const period = (from: string, to: string) => (from === to ? noticeDate(from) : `${noticeDate(from)} – ${noticeDate(to)}`);

export function buildShortageChargeNotice(input: ShortageChargeNoticeInput): string {
  const title = input.branch ? `Недостача бара на сотрудника · ${input.branch}` : 'Недостача бара на сотрудника';
  return lines(
    `📦 ${title}: ${input.employee}`,
    `💰 Сумма: ${uzs(input.amount)} (${BASIS[input.basis]})`,
    `🧾 ${details(unitTotals(input.units), productsLabel(input.products), period(input.from, input.to))}`,
    `📉 Должен за недостачи: ${uzs(input.owesForShortages)}`,
    `✍️ ${authorLine(input.by, input.comment)}`,
  );
}
