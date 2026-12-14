// Every figure about debts, computed once (docs/plans/unified-repositories-use-cases.md, slice 6):
// the Debts page's totals, lists and ages, the debts still owed at the end of a day (the Dashboard
// and the Debts page's `?asOf` by `debtsOpenAsOf`, the Telegram report by
// `calculateOutstandingDebtsAsOf`; both count a debt once, decision D7), and who still owes (the Dashboard's
// debtors and the command palette). The rows come from src/lib/repositories/debts.ts through
// src/lib/usecases/debts.ts, or from the Dashboard snapshot.

import { summarizeDebtors, type DashboardDebtor } from './dashboardAttention';
import {
  debtAgeDays,
  getDebtStatus,
  isOverdueDebtAge,
  openDebtsByPerson,
  summarizeDebts,
  type DebtsSummary,
  type PersonOpenDebts,
} from './debt';

export interface DashboardDebtRow {
  id: string;
  person_name?: string;
  date: string;
  amount: number;
  remaining_amount: number;
  status: string;
}

/** A debt payment dated after a past day, for rebuilding that day's closing debt balances. */
export interface LaterDebtPaymentRow {
  debt_id: string;
  date: string;
  amount: number;
}

/**
 * Each debt once (decision D7): the first row of each id counts, a repeated
 * row is dropped. A row without an id cannot be matched and is kept.
 */
export function oncePerDebt<T extends { id?: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (row.id === undefined) return true;
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/**
 * Debts as they stood at the end of `asOf`: each debt dated on or before it,
 * with its live remaining balance plus the payments dated after it (the
 * payment ledger is append-only and the database keeps `remaining_amount` in
 * step with it), capped at the principal. Debts paid off by then are left out.
 * `debts` may repeat a debt; the first row of each id counts (`oncePerDebt`).
 */
export function debtsOpenAsOf<T extends DashboardDebtRow>(
  debts: readonly T[],
  laterPayments: readonly LaterDebtPaymentRow[],
  asOf: string,
): T[] {
  const paidLater = new Map<string, number>();
  for (const payment of laterPayments) {
    if (payment.date <= asOf) continue;
    paidLater.set(payment.debt_id, (paidLater.get(payment.debt_id) ?? 0) + Number(payment.amount ?? 0));
  }
  const open: T[] = [];
  for (const debt of oncePerDebt(debts)) {
    if (debt.date > asOf) continue;
    const amount = Number(debt.amount ?? 0);
    const liveRemaining = debt.status === 'paid' ? 0 : Number(debt.remaining_amount ?? 0);
    const remaining = Math.max(0, Math.min(amount, liveRemaining + (paidLater.get(debt.id) ?? 0)));
    if (remaining <= 0) continue;
    open.push({ ...debt, remaining_amount: remaining, status: getDebtStatus(amount, amount - remaining) });
  }
  return open;
}

/**
 * The debts the Dashboard counts as still owed: today, every debt not paid
 * off; at the end of a past day (`asOf`), `debtsOpenAsOf` over the debts and
 * the payments dated after it.
 */
export function debtsStillOwed<T extends DashboardDebtRow>(
  debts: readonly T[],
  asOf?: { day: string; laterPayments: readonly LaterDebtPaymentRow[] },
): T[] {
  return asOf ? debtsOpenAsOf(debts, asOf.laterPayments, asOf.day) : debts.filter((debt) => debt.status !== 'paid');
}

/** A debt as the Telegram report reads it. */
export interface OutstandingDebtRow {
  id?: string;
  date?: string;
  amount?: number;
  remaining_amount: number;
  status: string;
}

/**
 * Customer debt still owed at the end of `businessDate`, as the Telegram
 * report shows it. Debts recorded later are excluded, and payments recorded
 * later are added back to the live remaining balance (the payment ledger is
 * append-only and the database keeps `remaining_amount` in step with it), so
 * recovery runs for past dates show that day's balance rather than today's.
 * Like `debtsOpenAsOf` a repeated row counts once (`oncePerDebt`, decision D7).
 */
export function calculateOutstandingDebtsAsOf(
  debtRows: readonly OutstandingDebtRow[],
  laterPaymentRows: readonly LaterDebtPaymentRow[],
  businessDate: string,
): number {
  const laterPaidByDebt = laterPaymentRows.reduce((map, payment) => {
    if (payment.date > businessDate) {
      map.set(payment.debt_id, (map.get(payment.debt_id) ?? 0) + Number(payment.amount ?? 0));
    }
    return map;
  }, new Map<string, number>());

  return oncePerDebt(debtRows).reduce((sum, debt) => {
    if (debt.date && debt.date > businessDate) return sum;
    const liveRemaining = debt.status === 'paid' ? 0 : Number(debt.remaining_amount ?? 0);
    const outstanding = liveRemaining + (debt.id ? laterPaidByDebt.get(debt.id) ?? 0 : 0);
    const principal = debt.amount === undefined ? Number.POSITIVE_INFINITY : Number(debt.amount);
    return sum + Math.max(0, Math.min(outstanding, principal));
  }, 0);
}

/** A debt as the Debts page lists it. */
export interface ListedDebt {
  id: string;
  person_name: string;
  date: string;
  amount: number | string;
  paid_amount: number | string;
  status?: string | null;
}

export interface DebtsView<T> {
  /** Debts not paid off, in the order read (newest first). */
  unpaid: T[];
  /** Debts paid off, in the order read. */
  paid: T[];
  /** What is still owed, by how many people, and everything paid back (`summarizeDebts`). */
  summary: DebtsSummary;
  /** What each person still owes across their open debts, by `debtPersonKey`. */
  personTotals: Map<string, PersonOpenDebts>;
  /** The open debt with the earliest date (the first read on a tie); null when nothing is owed. */
  oldestUnpaid: T | null;
  /** Its age in days on `today`; null when nothing is owed. */
  oldestAgeDays: number | null;
  /** Open debts over `OVERDUE_DEBT_DAYS` old on `today` ("more than 30 days"). */
  overdueCount: number;
}

/**
 * The Debts page's figures over its ledger: the three headline cards, the
 * outstanding and paid lists, each person's total and the debts' ages on the
 * business `today`. The totals always describe every debt; a search narrows
 * only the lists the page shows.
 */
export function buildDebtsView<T extends ListedDebt>(debts: readonly T[], { today }: { today: string }): DebtsView<T> {
  const unpaid = debts.filter((debt) => debt.status !== 'paid');
  const paid = debts.filter((debt) => debt.status === 'paid');
  const oldestUnpaid = unpaid.reduce<T | null>((oldest, debt) => (!oldest || debt.date < oldest.date ? debt : oldest), null);
  return {
    unpaid,
    paid,
    summary: summarizeDebts(debts),
    personTotals: openDebtsByPerson(unpaid),
    oldestUnpaid,
    oldestAgeDays: oldestUnpaid ? debtAgeDays(oldestUnpaid.date, today) : null,
    overdueCount: unpaid.filter((debt) => isOverdueDebtAge(debtAgeDays(debt.date, today))).length,
  };
}

/**
 * Who still owes, one line per person with a name, largest balance first
 * (`summarizeDebtors`, the Dashboard's debtors list): the command palette's
 * debtors.
 */
export function namedDebtors(debts: Parameters<typeof summarizeDebtors>[0]): Pick<DashboardDebtor, 'name' | 'remaining'>[] {
  return summarizeDebtors(debts)
    .filter((debtor) => debtor.name)
    .map((debtor) => ({ name: debtor.name, remaining: debtor.remaining }));
}
