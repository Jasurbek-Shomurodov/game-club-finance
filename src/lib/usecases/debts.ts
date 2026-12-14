import { latestPaymentDateByDebt, summarizeDebts } from '@/lib/calculations/debt';
import { namedDebtors } from '@/lib/calculations/debtsView';
import type { DashboardDebtor } from '@/lib/calculations/dashboardAttention';
import {
  fetchDebtPayments,
  fetchDebtPaymentDates,
  fetchDebtPaymentsAfter,
  fetchDebtRecords,
  fetchDebts,
  fetchOpenDebtorRows,
  fetchReportDebtRows,
  type DebtRecordRow,
  type DebtRecordStatus,
  type DebtsDb,
  type LaterDebtPayment,
  type ReportDebtRow,
} from '@/lib/repositories/debts';
import type { DebtPayment, NewDebt } from '@/types';

/**
 * The debts use case (docs/plans/unified-repositories-use-cases.md, slice 6):
 * every surface that shows debts reads them here, through
 * `src/lib/repositories/debts.ts`, and computes them with
 * `src/lib/calculations/debtsView.ts` (`buildDebtsView`, `debtsOpenAsOf`,
 * `calculateOutstandingDebtsAsOf`, `namedDebtors`) and `debtPeriod.ts`
 * (`buildDebtsPeriodView`). The Debts page (`useDebts` and the loads below),
 * the Telegram report (`loadDebtsAsOf` with the service client), the
 * assistant (`loadDebtRecords`) and the command palette (`loadDebtors`).
 * The Dashboard reads its debts inside its snapshot, whose past-month extras
 * come from the same repository. Nothing here writes.
 */

/** The club's whole debt ledger, newest first (the Debts page). Throws on a failed read. */
export function loadDebts(db: DebtsDb, clubId: string): Promise<NewDebt[]> {
  return fetchDebts(db, clubId);
}

/** The payments dated after `asOf`, which rebuild the debts open at the end of that day (`?asOf`). Throws on a failed read. */
export function loadDebtPaymentsAfter(db: DebtsDb, clubId: string, asOf: string): Promise<LaterDebtPayment[]> {
  return fetchDebtPaymentsAfter(db, clubId, asOf);
}

/** The day each debt was settled: its latest payment's date, by debt id (the paid list). Throws on a failed read. */
export async function loadDebtPaidDates(db: DebtsDb, clubId: string): Promise<Record<string, string>> {
  return latestPaymentDateByDebt(await fetchDebtPaymentDates(db, clubId));
}

/** One debt's payments, newest first (its details sheet and the payment form). Throws on a failed read. */
export function loadDebtPayments(db: DebtsDb, clubId: string, debtId: string): Promise<DebtPayment[]> {
  return fetchDebtPayments(db, clubId, debtId);
}

/** What the Telegram report's debt figures are computed from. */
export interface DebtsAsOfRows {
  /** The debts dated from `addedFrom`, those still open and those paid off after `asOf`, each once. */
  debts: ReportDebtRow[];
  /** The payments dated after `asOf`. */
  laterPayments: LaterDebtPayment[];
}

/**
 * The Telegram report's debts at the end of `asOf` (TG-R22 new debts, TG-R26
 * active debts by `calculateOutstandingDebtsAsOf`): the payments dated after
 * it first, then the debts they and the window need. Never throws: a failed
 * read gives its error as it came (the report then fails before dispatch).
 */
export async function loadDebtsAsOf(
  db: DebtsDb,
  clubId: string,
  { asOf, addedFrom }: { asOf: string; addedFrom: string },
): Promise<{ data: DebtsAsOfRows | null; error: unknown }> {
  let laterPayments: LaterDebtPayment[];
  try {
    laterPayments = await fetchDebtPaymentsAfter(db, clubId, asOf);
  } catch (error) {
    return { data: null, error };
  }
  const debts = await fetchReportDebtRows(db, clubId, {
    through: asOf,
    addedFrom,
    laterPaidIds: Array.from(new Set(laterPayments.map((payment) => payment.debt_id))),
  });
  if (debts.error) return { data: null, error: debts.error };
  return { data: { debts: debts.data ?? [], laterPayments }, error: null };
}

/** The assistant's debts table: open, paid or all debts, oldest first. Throws an `Error` with the read's message. */
export async function loadDebtRecords(db: DebtsDb, clubId: string, status: DebtRecordStatus): Promise<DebtRecordRow[]> {
  const result = await fetchDebtRecords(db, clubId, status);
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

/**
 * What customers still owe the club: the Debts page's outstanding total
 * (`summarizeDebts`, over the debts not paid off), for Financial Analysis'
 * "Money at a glance" (FA-R40). Throws an `Error` with the read's message.
 */
export async function loadOpenDebtsTotal(db: DebtsDb, clubId: string): Promise<number> {
  const open = await loadDebtRecords(db, clubId, 'open');
  return summarizeDebts(open.map((debt) => ({
    amount: debt.amount ?? 0,
    paid_amount: debt.paid_amount ?? 0,
    person_name: debt.person_name,
    status: debt.status,
  }))).outstandingTotal;
}

/** Who still owes, largest balance first, people without a name left out; null when the read failed. */
export async function loadDebtors(db: DebtsDb, clubId: string): Promise<Pick<DashboardDebtor, 'name' | 'remaining'>[] | null> {
  const result = await fetchOpenDebtorRows(db, clubId);
  if (result.error) return null;
  return namedDebtors(result.data ?? []);
}
