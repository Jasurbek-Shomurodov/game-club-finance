import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows, type PagedQueryResult } from '@/lib/supabase/pagination';
import type { DashboardDebtRow, LaterDebtPaymentRow } from '@/lib/calculations/debtsView';
import type { DebtPayment, NewDebt } from '@/types';

/**
 * The debts repository (docs/plans/unified-repositories-use-cases.md, slice 6):
 * the only reader of the debt ledgers (`new_debts` and `debt_payments`) for a
 * figure about debts still owed, a person's debts or a debt's payments. Each
 * function sends the query its surface sent before the move (13 December 2026,
 * HEAD 64e4a2d), unchanged: the same columns, `club_id` filter, bounds, order
 * and paging. The period ledgers that carry a period's new debts and debt
 * payments among the other ledgers (the snapshot RPCs and their table
 * fallbacks) stay in their own repositories.
 *
 * Both ledgers are append-only (invariant 5): nothing here writes, and the
 * write paths (the Debts page's inserts, the payment trigger that keeps
 * `paid_amount`, `remaining_amount` and `status` in step) are unchanged.
 * The caller passes the client (browser, cookie server or service role).
 */
export type DebtsDb = SupabaseClient;

/** A debt as the Debts page lists it. */
export const DEBT_COLUMNS: string = 'id,club_id,person_name,date,amount,paid_amount,remaining_amount,category,comment,status,created_by,created_at,updated_at';
/** A payment as a debt's details list it. */
export const DEBT_PAYMENT_COLUMNS: string = 'id,club_id,debt_id,date,amount,payment_method,comment,created_at';

/** Ids per `in` filter, so a long list never outgrows the request URL. */
const DEBT_ID_CHUNK = 100;

function chunked<T>(items: readonly T[], size = DEBT_ID_CHUNK): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

/** A debt payment dated after a day, with its id (the reads below page on it). */
export type LaterDebtPayment = LaterDebtPaymentRow & { id: string };

/**
 * Every debt of the club, paid ones too, newest first: the Debts page's
 * ledger (every debt counts toward its totals, so read past the 1,000-row
 * cap). Throws on a failed read.
 */
export async function fetchDebts(db: DebtsDb, clubId: string): Promise<NewDebt[]> {
  const { data, error } = await fetchAllRows<NewDebt>(() => db
    .from('new_debts')
    .select(DEBT_COLUMNS)
    .eq('club_id', clubId)
    .order('date', { ascending: false })
    .order('id')
    .returns<NewDebt[]>());
  if (error) throw error;
  return data ?? [];
}

/**
 * The club's debt payments dated after `after`, oldest first: added back to
 * today's balances they give the debts still owed at the end of that day (the
 * Debts page's `?asOf`, a past month on the Dashboard, the Telegram report of
 * an earlier day). Throws on a failed read.
 */
export async function fetchDebtPaymentsAfter(db: DebtsDb, clubId: string, after: string): Promise<LaterDebtPayment[]> {
  const { data, error } = await fetchAllRows<LaterDebtPayment>(() => db
    .from('debt_payments')
    .select('id,debt_id,date,amount')
    .eq('club_id', clubId)
    .gt('date', after)
    .order('date', { ascending: true })
    .order('id', { ascending: true }));
  if (error) throw error;
  return data ?? [];
}

/** Each payment's debt and date, newest first: the paid list's "paid on" dates. Throws on a failed read. */
export async function fetchDebtPaymentDates(db: DebtsDb, clubId: string): Promise<Pick<DebtPayment, 'debt_id' | 'date'>[]> {
  const { data, error } = await fetchAllRows<Pick<DebtPayment, 'debt_id' | 'date'>>(() => db
    .from('debt_payments')
    .select('debt_id,date')
    .eq('club_id', clubId)
    .order('date', { ascending: false })
    .order('id'));
  if (error) throw error;
  return data ?? [];
}

/** One debt's payments, newest first: its details sheet and the payment form. Throws on a failed read. */
export async function fetchDebtPayments(db: DebtsDb, clubId: string, debtId: string): Promise<DebtPayment[]> {
  const { data, error } = await fetchAllRows<DebtPayment>(() => db
    .from('debt_payments')
    .select(DEBT_PAYMENT_COLUMNS)
    .eq('club_id', clubId)
    .eq('debt_id', debtId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id')
    .returns<DebtPayment[]>());
  if (error) throw error;
  return data ?? [];
}

/**
 * The debts among `ids` paid off by now and dated on or before `through`:
 * a past month's open debts that the Dashboard snapshot (which holds every
 * debt still open) leaves out. Read 100 ids at a time; throws on a failed read.
 */
export async function fetchPaidDebtsByIds(db: DebtsDb, clubId: string, ids: readonly string[], through: string): Promise<DashboardDebtRow[]> {
  const results = await Promise.all(chunked(ids).map((chunk) => fetchAllRows<DashboardDebtRow>(() => db
    .from('new_debts')
    .select('id,person_name,date,amount,remaining_amount,status')
    .eq('club_id', clubId)
    .eq('status', 'paid')
    .lte('date', through)
    .in('id', chunk)
    .order('id', { ascending: true }))));
  const failed = results.find((result) => result.error);
  if (failed?.error) throw failed.error;
  return results.flatMap((result) => result.data ?? []);
}

/**
 * Every debt's balance, oldest first: the Dashboard's table fallback on a
 * database without `get_dashboard_snapshot` (unpaid debts feed its active
 * debts whatever their date). Gives the read's `{ data, error }` as it came.
 */
export function fetchDebtBalanceRows(db: DebtsDb, clubId: string): Promise<PagedQueryResult<DashboardDebtRow>> {
  return fetchAllRows<DashboardDebtRow>(() => db
    .from('new_debts')
    .select('id,date,amount,remaining_amount,status')
    .eq('club_id', clubId)
    .order('date', { ascending: true })
    .order('id', { ascending: true }));
}

/**
 * The amounts of the debts written on `date`: the day's debt income on Daily
 * Cash when the finance report snapshot cannot be read (before 049, or a
 * member it refuses). Gives `{ data, error }`.
 */
export function fetchDebtAmountsOn(db: DebtsDb, clubId: string, date: string): Promise<PagedQueryResult<{ amount: number }>> {
  return fetchAllRows<{ amount: number }>(() => db
    .from('new_debts')
    .select('amount')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('id'));
}

/** A debt as the Telegram report reads it. */
export interface ReportDebtRow {
  id?: string;
  date?: string;
  amount?: number;
  remaining_amount: number;
  status: string;
}

/**
 * The debts the Telegram report of `through` can need, each once: those
 * dated from `addedFrom` (its debt income), those still open, and the paid
 * ones in `laterPaidIds` (paid off by payments after the report date, so an
 * earlier day shows that day's balance), all dated on or before `through`.
 * The whole ledger is never read; it only grows. Gives `{ data, error }`.
 */
export async function fetchReportDebtRows(
  db: DebtsDb,
  clubId: string,
  { through, addedFrom, laterPaidIds }: { through: string; addedFrom: string; laterPaidIds: readonly string[] },
): Promise<{ data: ReportDebtRow[] | null; error: unknown }> {
  const debts = () => db
    .from('new_debts')
    .select('id,date,amount,remaining_amount,status')
    .eq('club_id', clubId)
    .lte('date', through);
  const paged = (query: ReturnType<typeof debts>) =>
    fetchAllRows<ReportDebtRow>(() => query.order('id', { ascending: true }) as never);
  const results = await Promise.all([
    paged(debts().gte('date', addedFrom)),
    paged(debts().neq('status', 'paid')),
    ...(laterPaidIds.length > 0 ? [paged(debts().in('id', [...laterPaidIds]))] : []),
  ]);
  const error = results.find((result) => result.error)?.error ?? null;
  if (error) return { data: null, error };
  const byId = new Map<string, ReportDebtRow>();
  for (const result of results) {
    for (const row of result.data ?? []) if (row.id) byId.set(row.id, row);
  }
  return { data: Array.from(byId.values()), error: null };
}

/** An open debt as the command palette's debtor list needs it. */
export interface OpenDebtorRow {
  person_name: string | null;
  date: string;
  remaining_amount: number;
  status: string;
}

/** Every debt not paid off, by id: who still owes, for the command palette. Gives `{ data, error }`. */
export function fetchOpenDebtorRows(db: DebtsDb, clubId: string): Promise<PagedQueryResult<OpenDebtorRow>> {
  return fetchAllRows<OpenDebtorRow>(() => db
    .from('new_debts')
    .select('person_name,date,remaining_amount,status')
    .eq('club_id', clubId)
    .neq('status', 'paid')
    .order('id'));
}

/** A debt as the assistant's debts table lists it. */
export interface DebtRecordRow {
  person_name: string;
  date: string;
  amount: number | null;
  paid_amount: number | null;
  status: string | null;
  comment: string | null;
}

export type DebtRecordStatus = 'open' | 'paid' | 'all';

/** The club's debts, open ones (not paid off), paid ones or all, oldest first. Gives `{ data, error }`. */
export function fetchDebtRecords(db: DebtsDb, clubId: string, status: DebtRecordStatus): Promise<PagedQueryResult<DebtRecordRow>> {
  return fetchAllRows<DebtRecordRow>(() => {
    let request = db
      .from('new_debts')
      .select('person_name,date,amount,paid_amount,status,comment')
      .eq('club_id', clubId);
    if (status === 'open') request = request.neq('status', 'paid');
    if (status === 'paid') request = request.eq('status', 'paid');
    return request.order('date', { ascending: true }).order('id', { ascending: true });
  });
}
