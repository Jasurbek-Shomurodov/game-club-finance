// The dated views of /debts: debts added in a period (`?from&to`) and debts
// open on a day (`?asOf`). Links from a dated figure (a day's new debts, a past
// month's active debts) open these, so the list behind the figure is the one shown.

import { isoDateParam } from '@/lib/utils';
import { debtsOpenAsOf, type DashboardDebtRow, type LaterDebtPaymentRow } from './debtsView';
import { calculateRemainingDebt } from './debt';

export type DebtsPeriodFilter =
  | { kind: 'added'; from: string; to: string }
  | { kind: 'openOn'; asOf: string };

/**
 * The dated view the URL asks for, or null for the plain page. A valid `asOf`
 * wins over a range; a range needs both ends and is put in order.
 */
export function debtsPeriodFilterFromParams(params: {
  from?: string | null;
  to?: string | null;
  asOf?: string | null;
}): DebtsPeriodFilter | null {
  const asOf = isoDateParam(params.asOf);
  if (asOf) return { kind: 'openOn', asOf };
  const from = isoDateParam(params.from);
  const to = isoDateParam(params.to);
  if (!from || !to) return null;
  return from <= to ? { kind: 'added', from, to } : { kind: 'added', from: to, to: from };
}

export interface DebtsPeriodRow<T> {
  debt: T;
  /** Added: what is still owed today. Open on: what was still owed at the end of that day. */
  remaining: number;
}

export interface DebtsPeriodView<T> {
  rows: DebtsPeriodRow<T>[];
  /** Added: the principal of the debts added. Open on: what was owed on that day. */
  total: number;
}

type PeriodDebt = DashboardDebtRow & { paid_amount: number | string };

/** Debts dated inside the range, paid or not, newest first, with what each still owes now. */
export function debtsAddedInRange<T extends PeriodDebt>(
  debts: readonly T[],
  range: { from: string; to: string },
): DebtsPeriodView<T> {
  const rows = debts
    .filter((debt) => debt.date >= range.from && debt.date <= range.to)
    .map((debt, index) => ({ debt, index }))
    .sort((a, b) => b.debt.date.localeCompare(a.debt.date) || a.index - b.index)
    .map(({ debt }) => ({
      debt,
      remaining: debt.status === 'paid' ? 0 : calculateRemainingDebt(Number(debt.amount) || 0, Number(debt.paid_amount) || 0),
    }));
  return { rows, total: rows.reduce((sum, row) => sum + (Number(row.debt.amount) || 0), 0) };
}

/**
 * Debts open at the end of `asOf`, by the dashboard's rule (`debtsOpenAsOf`):
 * today's balance plus the payments dated after that day. Largest first.
 */
export function debtsOpenOn<T extends PeriodDebt>(
  debts: readonly T[],
  laterPayments: readonly LaterDebtPaymentRow[],
  asOf: string,
): DebtsPeriodView<T> {
  const byId = new Map(debts.map((debt) => [debt.id, debt]));
  const rows = debtsOpenAsOf(debts, laterPayments, asOf)
    .map((open) => ({ debt: byId.get(open.id) ?? open, remaining: Number(open.remaining_amount) || 0 }))
    .sort((a, b) => b.remaining - a.remaining || b.debt.date.localeCompare(a.debt.date));
  return { rows, total: rows.reduce((sum, row) => sum + row.remaining, 0) };
}

/**
 * The dated view `filter` asks for (the Debts page's `?from&to` or `?asOf`),
 * or null for the plain page. Open on a day needs the payments dated after it.
 */
export function buildDebtsPeriodView<T extends PeriodDebt>(
  debts: readonly T[],
  laterPayments: readonly LaterDebtPaymentRow[],
  filter: DebtsPeriodFilter | null,
): DebtsPeriodView<T> | null {
  if (!filter) return null;
  return filter.kind === 'added' ? debtsAddedInRange(debts, filter) : debtsOpenOn(debts, laterPayments, filter.asOf);
}
