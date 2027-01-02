import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from './pagination';
import { isMissingDatabaseColumn, isMissingDatabaseFunction, isMissingDatabaseTable } from './errors';
import { isMonthClosedError } from './monthCloses';
import { measuredIn } from '@/lib/calculations/units';
import type { ProductUnit } from '@/types';
import { rateInForce, type SalaryEntry, type SalaryRate } from '@/lib/calculations/salaries';
import { recoveredByCharge, shortageChargesOfDay, shortageSalaryRows, type ShortageChargeBasis, type ShortageSalaryRow } from '@/lib/calculations/shortageCharges';

/**
 * Bar shortages charged to employees (migration 215,
 * docs/plans/shortage-charged-to-employee.md). Every read here is the owner's:
 * the charge tables and `get_stock_shortage_charges` refuse anyone else, except
 * `fetchShortageChargesOfDay`, which the daily report runs with the service
 * client. Each read answers "unavailable" (`supported: false`, or null) on a
 * database before 215, so the ledger then simply shows no charge status.
 */

/** One live charge's part on one stock row (`get_stock_shortage_charges`). */
export interface StockShortageChargePart {
  chargeId: string;
  batchId: string;
  salaryEntryId: string;
  employeeId: string;
  employeeName: string;
  basis: ShortageChargeBasis;
  units: number;
  /** These units at the charge's price. */
  value: number;
  /** The charge's money spread over its rows by value: this row's part. */
  amount: number;
  /** The whole charge (that person's share of the save). */
  chargeAmount: number;
  entryDate: string;
  createdAt: string;
}

/** Live charges of one stock row (a shortage on a date of a product). */
export interface StockShortageChargeRow {
  date: string;
  productId: string;
  chargedUnits: number;
  chargedValue: number;
  chargedAmount: number;
  charges: StockShortageChargePart[];
}

export interface ShortageChargeLedger {
  /** Migration 215 is applied and the caller may read charges (an owner). */
  supported: boolean;
  rows: StockShortageChargeRow[];
  /** What came back of each live charge so far, by its salary entry id (oldest debt first). */
  recovered: Record<string, number>;
}

export const EMPTY_SHORTAGE_CHARGE_LEDGER: ShortageChargeLedger = { supported: false, rows: [], recovered: {} };

/** `stock_date:product_id`, as the ledger keys a write-off (`writeOffEntryKey`). */
export const shortageChargeRowKey = (row: { date: string; productId: string }) => `${row.date}:${row.productId}`;

interface ChargeRowRecord {
  stock_date: string;
  product_id: string;
  charged_units: number | string;
  charged_value: number | string;
  charged_amount: number | string;
  charges: Array<Record<string, unknown>> | null;
}

/** Debts and repayments of employees, the rows repayments are matched against (a `SalaryEntry` without the 212 expense flags). */
export const DEBT_ENTRY_COLUMNS = 'id,employee_id,date,kind,amount,comment,payment_method,payment_source,created_at,deleted_at,is_loan,loan_repaid_from';
/** The entries that make up what an employee owes: loans (209), shortage charges (215) and repayments. */
export const DEBT_ENTRY_FILTER = 'is_loan.eq.true,kind.in.(loan_repayment,shortage_charge)';

/**
 * The period's live charges per stock row, and what came back of each charge
 * through `today` (every repayment of those employees, matched to their loans
 * and charges oldest first). Club-scoped; owner only.
 */
export async function fetchShortageChargeLedger(
  db: SupabaseClient, clubId: string, from: string, to: string, today: string,
): Promise<ShortageChargeLedger> {
  const charges = await fetchAllRows<ChargeRowRecord>(() => db.rpc('get_stock_shortage_charges', { p_club_id: clubId, p_from: from, p_to: to })
    // A stable order, so the 1 000-row pages neither skip nor repeat a row.
    .order('stock_date').order('product_id'));
  if (charges.error) {
    if (isMissingDatabaseFunction(charges.error, 'get_stock_shortage_charges')) return EMPTY_SHORTAGE_CHARGE_LEDGER;
    throw charges.error;
  }
  const rows = (charges.data ?? []).map((row): StockShortageChargeRow => ({
    date: String(row.stock_date).slice(0, 10),
    productId: row.product_id,
    chargedUnits: Number(row.charged_units) || 0,
    chargedValue: Number(row.charged_value) || 0,
    chargedAmount: Number(row.charged_amount) || 0,
    charges: (row.charges ?? []).map((part) => ({
      chargeId: String(part.charge_id),
      batchId: String(part.batch_id),
      salaryEntryId: String(part.salary_entry_id),
      employeeId: String(part.employee_id),
      employeeName: String(part.employee_name ?? ''),
      basis: part.basis === 'cost' ? 'cost' : 'sale',
      units: Number(part.units) || 0,
      value: Number(part.value) || 0,
      amount: Number(part.amount) || 0,
      chargeAmount: Number(part.charge_amount) || 0,
      entryDate: String(part.entry_date ?? '').slice(0, 10),
      createdAt: String(part.created_at ?? ''),
    })),
  }));
  const employeeIds = [...new Set(rows.flatMap((row) => row.charges.map((part) => part.employeeId)))];
  if (employeeIds.length === 0) return { supported: true, rows, recovered: {} };
  const debts = await fetchAllRows<SalaryEntry>(() => db.from('salary_entries')
    .select(DEBT_ENTRY_COLUMNS)
    .eq('club_id', clubId)
    .in('employee_id', employeeIds)
    .is('deleted_at', null)
    .lte('date', today)
    .or(DEBT_ENTRY_FILTER)
    .order('id'));
  if (debts.error) throw debts.error;
  return { supported: true, rows, recovered: recoveredByCharge(debts.data ?? [], today) };
}

/** A salary entry as `shortageSalaryRows` reads it: debts, repayments and the salary payments that name the side. */
const SHORTAGE_SALARY_COLUMNS = 'id,employee_id,date,kind,amount,comment,payment_method,payment_source,created_at,deleted_at,is_loan,loan_repaid_from';

/**
 * The shortages repaid from salary in `from`..`to` (`shortageSalaryRows`,
 * docs/plans/shortage-charge-bar-cost-credit.md): a salary expense of
 * accounting profit with no cash moving, on the side that pays the employee.
 * Reads the live debts, repayments and salary payments through `to` of the
 * employees who repaid from salary through `to` (a repayment made before the
 * period may pay a charge inside it). Club-scoped; every member who reads
 * salaries may read it, and the cron's service client too. `[]` on a database
 * before 209/215 (no repayments or charges to read).
 */
export async function fetchShortageSalaryRows(db: SupabaseClient, clubId: string, from: string, to: string): Promise<ShortageSalaryRow[]> {
  if (from > to) return [];
  const repayments = await fetchAllRows<{ employee_id: string }>(() => db.from('salary_entries')
    .select('employee_id')
    .eq('club_id', clubId)
    .eq('kind', 'loan_repayment')
    .eq('loan_repaid_from', 'salary')
    .is('deleted_at', null)
    .lte('date', to)
    .order('id'));
  if (repayments.error) {
    if (isMissingDatabaseColumn(repayments.error, 'loan_repaid_from')) return [];
    throw repayments.error;
  }
  const employeeIds = [...new Set((repayments.data ?? []).map((row) => row.employee_id).filter(Boolean))];
  if (employeeIds.length === 0) return [];
  const entries = await fetchAllRows<SalaryEntry>(() => db.from('salary_entries')
    .select(SHORTAGE_SALARY_COLUMNS)
    .eq('club_id', clubId)
    .in('employee_id', employeeIds)
    .is('deleted_at', null)
    .lte('date', to)
    .or(`${DEBT_ENTRY_FILTER},kind.eq.payment`)
    .order('id'));
  if (entries.error) throw entries.error;
  return shortageSalaryRows(entries.data ?? [], from, to);
}

/**
 * What live charges put on one day's shortages, for the daily Telegram report
 * and the names under Closing Stock's Bar profit (`shortageChargesOfDay`, CLS-R57):
 * read straight from the charge tables, because the
 * cron runs with the service client and `get_stock_shortage_charges` answers
 * only a signed-in owner. Every read names `clubId`. Null when nothing of that
 * day is charged, or on a database before 215; any other failure throws and
 * the report leaves the line out.
 */
export async function fetchShortageChargesOfDay(
  db: SupabaseClient, clubId: string, date: string,
): Promise<{ amount: number; names: string[] } | null> {
  const dayLines = await fetchAllRows<{ charge_id: string }>(() => db.from('stock_shortage_charge_lines')
    .select('charge_id').eq('club_id', clubId).eq('stock_date', date).order('id'));
  if (dayLines.error) {
    if (isMissingDatabaseTable(dayLines.error, 'stock_shortage_charge_lines')) return null;
    throw dayLines.error;
  }
  const chargeIds = [...new Set((dayLines.data ?? []).map((line) => line.charge_id))];
  if (chargeIds.length === 0) return null;
  // A charge's money is spread over all its lines, so its other days are read too.
  const [charges, lines] = await Promise.all([
    fetchAllRows<{ id: string; employee_id: string; salary_entry_id: string; amount: number | string }>(() => db.from('stock_shortage_charges')
      .select('id,employee_id,salary_entry_id,amount').eq('club_id', clubId).in('id', chargeIds).order('id')),
    fetchAllRows<{ charge_id: string; stock_date: string; amount: number | string }>(() => db.from('stock_shortage_charge_lines')
      .select('charge_id,stock_date,amount').eq('club_id', clubId).in('charge_id', chargeIds).order('id')),
  ]);
  if (charges.error) throw charges.error;
  if (lines.error) throw lines.error;
  const chargeRows = charges.data ?? [];
  if (chargeRows.length === 0) return null;
  // A charge is live while its salary entry is not deleted (215).
  const [entries, employees] = await Promise.all([
    fetchAllRows<{ id: string }>(() => db.from('salary_entries')
      .select('id').eq('club_id', clubId).in('id', chargeRows.map((charge) => charge.salary_entry_id)).is('deleted_at', null).order('id')),
    fetchAllRows<{ id: string; name: string }>(() => db.from('salary_employees')
      .select('id,name').eq('club_id', clubId).in('id', [...new Set(chargeRows.map((charge) => charge.employee_id))]).order('id')),
  ]);
  if (entries.error) throw entries.error;
  if (employees.error) throw employees.error;
  const live = new Set((entries.data ?? []).map((entry) => entry.id));
  const names = new Map((employees.data ?? []).map((employee) => [employee.id, employee.name]));
  return shortageChargesOfDay(
    date,
    chargeRows.filter((charge) => live.has(charge.salary_entry_id)).map((charge) => ({
      id: charge.id,
      employeeName: names.get(charge.employee_id) ?? '',
      amount: Number(charge.amount) || 0,
    })),
    (lines.data ?? []).map((line) => ({ chargeId: line.charge_id, stockDate: String(line.stock_date).slice(0, 10), amount: Number(line.amount) || 0 })),
  );
}

/** A person the charge sheet offers: active today, joined by today. */
export interface ShortageChargePerson {
  id: string;
  name: string;
  joinedOn: string;
  /** Days of the charged write-offs this person was marked "did not come" on. */
  absentDates: string[];
}

/**
 * Who can be charged: the club's visible employees whose rate in force today
 * is active and who joined by today (as `charge_stock_shortage` requires),
 * with the "did not come" days among `dates`. Readable by every member.
 * Those who came on every one of those days are listed first, then the rest,
 * each group by name.
 */
export async function fetchShortageChargePeople(
  db: SupabaseClient, clubId: string, dates: readonly string[], today: string,
): Promise<ShortageChargePerson[]> {
  const days = [...new Set(dates)].sort();
  const [employees, rates, absences] = await Promise.all([
    fetchAllRows<{ id: string; name: string; joined_on: string; deleted_at: string | null }>(() => db.from('salary_employees')
      .select('id,name,joined_on,deleted_at').eq('club_id', clubId).is('deleted_at', null).order('id')),
    fetchAllRows<SalaryRate>(() => db.from('salary_rates').select('*').eq('club_id', clubId).is('deleted_at', null).order('id')),
    days.length === 0
      ? Promise.resolve({ data: [] as { employee_id: string; date: string }[], error: null })
      : fetchAllRows<{ employee_id: string; date: string }>(() => db.from('salary_entries')
        .select('employee_id,date').eq('club_id', clubId).eq('kind', 'absence').is('deleted_at', null)
        .gte('date', days[0]).lte('date', days[days.length - 1]).order('id')),
  ]);
  const error = employees.error ?? rates.error ?? absences.error;
  if (error) throw error;
  const wanted = new Set(days);
  return (employees.data ?? [])
    .filter((employee) => employee.joined_on <= today && rateInForce(rates.data ?? [], employee.id, today)?.active === true)
    .map((employee) => ({
      id: employee.id,
      name: employee.name,
      joinedOn: employee.joined_on,
      absentDates: (absences.data ?? []).filter((row) => row.employee_id === employee.id && wanted.has(row.date)).map((row) => row.date),
    }))
    .sort((a, b) => Number(a.absentDates.length > 0) - Number(b.absentDates.length > 0) || a.name.localeCompare(b.name));
}

/** What one charge (one person's share of a save) covers, for the salary entry's details sheet. */
export interface ShortageChargeOfEntry {
  basis: ShortageChargeBasis;
  amount: number;
  /** `unit`: what an ingredient's units are counted in (263); absent means pieces. */
  lines: { date: string; productId: string; productName: string; unit?: ProductUnit; units: number; unitPrice: number; amount: number }[];
}

/**
 * The charge behind a `shortage_charge` salary entry, with its products, or
 * null when there is none to read (before 215, or not an owner).
 */
export async function fetchShortageChargeOfEntry(db: SupabaseClient, clubId: string, salaryEntryId: string): Promise<ShortageChargeOfEntry | null> {
  const { data: charge, error } = await db.from('stock_shortage_charges')
    .select('id,basis,amount').eq('club_id', clubId).eq('salary_entry_id', salaryEntryId).maybeSingle();
  if (error) {
    if (isMissingDatabaseTable(error, 'stock_shortage_charges')) return null;
    throw error;
  }
  if (!charge) return null;
  const lines = await fetchAllRows<{ stock_date: string; product_id: string; units: number | string; unit_price: number | string; amount: number | string }>(
    () => db.from('stock_shortage_charge_lines').select('stock_date,product_id,units,unit_price,amount')
      .eq('club_id', clubId).eq('charge_id', charge.id).order('stock_date').order('product_id'),
  );
  if (lines.error) throw lines.error;
  const productIds = [...new Set((lines.data ?? []).map((line) => line.product_id))];
  type ChargedProduct = { id: string; name: string; unit?: string | null };
  const readProducts = async (columns: string) => (
    await db.from('products').select(columns).eq('club_id', clubId).in('id', productIds)
  ) as unknown as { data: ChargedProduct[] | null; error: { code?: string; message?: string } | null };
  let products = productIds.length === 0 ? { data: [], error: null } : await readProducts('id,name,unit');
  // Before 263 every product is in pieces.
  if (isMissingDatabaseColumn(products.error, 'unit')) products = await readProducts('id,name');
  if (products.error) throw products.error;
  const byId = new Map((products.data ?? []).map((product) => [product.id, product]));
  return {
    basis: charge.basis === 'cost' ? 'cost' : 'sale',
    amount: Number(charge.amount) || 0,
    lines: (lines.data ?? []).map((line) => ({
      date: String(line.stock_date).slice(0, 10),
      productId: line.product_id,
      productName: byId.get(line.product_id)?.name ?? '',
      ...measuredIn(byId.get(line.product_id)?.unit),
      units: Number(line.units) || 0,
      unitPrice: Number(line.unit_price) || 0,
      amount: Number(line.amount) || 0,
    })),
  };
}

/** What the charge route answers, and what the sheet tells the owner. */
export type ShortageChargeErrorCode =
  | 'not_a_shortage'
  /** A row's stock is of a closed month, or the debt would be (278). */
  | 'month_closed'
  | 'overcharged'
  | 'shares_too_large'
  | 'share_too_small'
  | 'employee_not_active'
  | 'employee_not_found'
  | 'request_conflict'
  | 'migration_required'
  | 'forbidden'
  | 'invalid'
  | 'failed';

/** Maps a `charge_stock_shortage` error (migration 215) to a stable code; database text is never shown. */
export function shortageChargeErrorCode(error: { code?: string | null; message?: string | null; hint?: string | null }): ShortageChargeErrorCode {
  if (isMissingDatabaseFunction(error as { code?: string; message?: string }, 'charge_stock_shortage')) return 'migration_required';
  if (isMonthClosedError(error)) return 'month_closed';
  if (error.hint === 'not_a_shortage') return 'not_a_shortage';
  if (error.hint === 'shortage_overcharged') return 'overcharged';
  if (error.hint === 'shortage_shares_too_large') return 'shares_too_large';
  if (error.hint === 'shortage_share_too_small') return 'share_too_small';
  if (error.hint === 'employee_not_active') return 'employee_not_active';
  if (error.code === '42501') return 'forbidden';
  const message = error.message ?? '';
  if (/already been used for a different entry/i.test(message)) return 'request_conflict';
  if (/does not belong to this club/i.test(message)) return 'employee_not_found';
  if (/^invalid /i.test(message)) return 'invalid';
  return 'failed';
}

/**
 * What a new charge's staff notice tells (`/api/stock-shortage-charges`, slice 9
 * of docs/plans/unified-repositories-use-cases.md): the employee's name, the
 * charge's stock lines and the employee's debts and repayments, read together
 * with the owner's client. Each result is returned as read; the notice leaves
 * out what it cannot read. Moved from the route without a change.
 */
export function fetchShortageChargeNoticeRows(supabase: SupabaseClient, clubId: string, chargeId: string, employeeId: string) {
  return Promise.all([
    supabase.from('salary_employees').select('name').eq('club_id', clubId).eq('id', employeeId).maybeSingle(),
    fetchAllRows<{ stock_date: string; product_id: string; units: number | string }>(() => supabase
      .from('stock_shortage_charge_lines').select('stock_date,product_id,units')
      .eq('club_id', clubId).eq('charge_id', chargeId).order('stock_date').order('product_id')),
    fetchAllRows<SalaryEntry>(() => supabase
      .from('salary_entries').select(DEBT_ENTRY_COLUMNS)
      .eq('club_id', clubId).eq('employee_id', employeeId).is('deleted_at', null)
      .or(DEBT_ENTRY_FILTER).order('id')),
  ]);
}
