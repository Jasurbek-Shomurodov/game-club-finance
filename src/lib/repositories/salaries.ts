import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import type { SalaryDailyIncome, SalaryEmployee, SalaryEntry, SalaryProfitMonth, SalaryRate } from '@/lib/calculations/salaries';
import type { SalaryLedger } from '@/lib/calculations/salaryOverview';

/**
 * The salary repository: the only reader of the salary tables and the salary
 * profit RPCs for the Salaries figures. The caller passes the client (browser,
 * cookie server or service role), so one function serves every surface.
 */
export type SalaryDb = Pick<SupabaseClient, 'from' | 'rpc'>;
type Db = SalaryDb;

type PaidFromMark = { id: string; salary_entry_id: string; paid_from_reserve: boolean; paid_from_collected: boolean };

/**
 * Entries with where each payment's money came from (212): the reserve and
 * collected money are marked on the linked salary expense, not on the entry.
 * The marks are best effort: a member who may not read expenses, or a failed
 * read, sees every payment as paid from its side's till, as before.
 */
async function entriesQuery(db: Db, clubId: string, throughDate: string) {
  const [entries, marks] = await Promise.all([
    fetchAllRows<SalaryEntry>(() => db.from('salary_entries').select('*').eq('club_id', clubId).lte('date', throughDate).order('id')),
    fetchAllRows<PaidFromMark>(() => db.from('expenses').select('id, salary_entry_id, paid_from_reserve, paid_from_collected')
      .eq('club_id', clubId).eq('category', 'salary').lte('date', throughDate)
      .or('paid_from_reserve.eq.true,paid_from_collected.eq.true').order('id')),
  ]);
  if (entries.error || marks.error || !marks.data?.length) return entries;
  const byEntry = new Map(marks.data.map((mark) => [mark.salary_entry_id, mark]));
  return {
    ...entries,
    data: (entries.data ?? []).map((entry) => {
      const mark = byEntry.get(entry.id);
      return mark ? { ...entry, paid_from_reserve: mark.paid_from_reserve === true, paid_from_collected: mark.paid_from_collected === true } : entry;
    }),
  };
}

/**
 * Names of the people who deleted these records, by user id. `deleted_by`
 * references auth.users, so the names come from a separate profiles read.
 */
async function loadDeleterNames(db: Db, records: { deleted_by?: string | null }[]): Promise<Record<string, string>> {
  const names = await fetchProfileNames(db, records.map((record) => record.deleted_by));
  return Object.fromEntries(Array.from(names)
    .filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    .map(([id, name]) => [id, name.trim()]));
}

/**
 * Bar sales per business date (migration 214). Since January 2027 they decide
 * how much of a month's profit KPI each day earns (`profitKpiByDay`), so a
 * failed read throws like every other payroll read. There are none, and the
 * days go by Game Club income alone, before 214 and for a member who may not
 * read bar sales (42501: no dashboard, closing stock, reports or owner profit).
 */
async function dailyBarIncomeQuery(db: Db, clubId: string, throughDate: string): Promise<SalaryDailyIncome[]> {
  const { data, error } = await db.rpc('get_salary_daily_bar_income', { p_club_id: clubId, p_through_date: throughDate });
  if (error && error.code !== '42501' && !isMissingDatabaseFunction(error, 'get_salary_daily_bar_income')) throw error;
  return !error && Array.isArray(data) ? data as SalaryDailyIncome[] : [];
}

/**
 * The whole salary ledger of a club through `throughDate`. Fails closed: a
 * failed employees, rates, entries, profit snapshot, bar sales or deleter-names
 * read throws instead of showing partial payroll.
 */
export async function fetchSalaryLedger(db: Db, clubId: string, throughDate: string): Promise<SalaryLedger> {
  const [employees, rates, entries, profit, dailyBarIncome] = await Promise.all([
    fetchAllRows<SalaryEmployee>(() => db.from('salary_employees').select('*').eq('club_id', clubId).order('id')),
    fetchAllRows<SalaryRate>(() => db.from('salary_rates').select('*').eq('club_id', clubId).order('id')),
    entriesQuery(db, clubId, throughDate),
    db.rpc('get_salary_profit_snapshot', { p_club_id: clubId, p_through_date: throughDate }),
    dailyBarIncomeQuery(db, clubId, throughDate),
  ]);
  const error = [employees.error, rates.error, entries.error, profit.error].find(Boolean);
  if (error) throw error;
  const deleterNames = await loadDeleterNames(db, [...(rates.data ?? []), ...(entries.data ?? [])]);
  return {
    employees: employees.data ?? [], rates: rates.data ?? [], entries: entries.data ?? [], deleterNames,
    monthlyProfit: (profit.data as { monthlyBalances?: SalaryProfitMonth[] } | null)?.monthlyBalances ?? [],
    // Absent before migration 134: the game_club_income KPI basis, and each day's part of the profit KPI.
    dailyIncome: (profit.data as { dailyGameClubIncome?: SalaryDailyIncome[] } | null)?.dailyGameClubIncome ?? [],
    dailyBarIncome,
  };
}

/**
 * The part of the salary ledger the month's paid salary and loans are computed
 * from: the employees (hidden ones too, so they can be left out as the page
 * leaves them out) and the entries dated through `throughDate`. No profit
 * snapshot, rates or names: `get_salary_profit_snapshot` answers only a signed-in
 * member, and paid and lent depend on none of them. Read by the Telegram report
 * under the service role (decision D1). Throws on a failed read.
 */
export async function fetchSalaryPaymentLedger(db: Db, clubId: string, throughDate: string): Promise<SalaryLedger> {
  const [employees, entries] = await Promise.all([
    fetchAllRows<SalaryEmployee>(() => db.from('salary_employees').select('*').eq('club_id', clubId).order('id')),
    entriesQuery(db, clubId, throughDate),
  ]);
  const error = [employees.error, entries.error].find(Boolean);
  if (error) throw error;
  return {
    employees: employees.data ?? [], rates: [], entries: entries.data ?? [], deleterNames: {},
    monthlyProfit: [], dailyIncome: [], dailyBarIncome: [],
  };
}

/** Entries only: after recording or deleting an entry, employees, rates and profit are unchanged. */
export async function fetchSalaryEntries(db: Db, clubId: string, throughDate: string): Promise<{ entries: SalaryEntry[]; deleterNames: Record<string, string> }> {
  const result = await entriesQuery(db, clubId, throughDate);
  if (result.error) throw result.error;
  const entries = result.data ?? [];
  return { entries, deleterNames: await loadDeleterNames(db, entries) };
}

/**
 * The salary entry and employee behind a salary payment's expense, read
 * within the club (Reports deletes a salary payment through its entry). Null
 * for an old payment without a linked entry; a failed read throws, since it
 * is not a payment without an entry.
 */
export async function fetchSalaryPaymentRecord(db: Db, clubId: string, expenseId: string): Promise<{ entryId: string; employeeId: string } | null> {
  const { data: expense, error: expenseError } = await db
    .from('expenses')
    .select('salary_entry_id')
    .eq('club_id', clubId)
    .eq('id', expenseId)
    .maybeSingle();
  if (expenseError) throw expenseError;
  const entryId = (expense as { salary_entry_id?: string | null } | null)?.salary_entry_id;
  if (!entryId) return null;
  const { data: entry, error: entryError } = await db
    .from('salary_entries')
    .select('employee_id')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
  if (entryError) throw entryError;
  const employeeId = (entry as { employee_id?: string | null } | null)?.employee_id;
  return employeeId ? { entryId, employeeId } : null;
}

/*
 * Lookups for the salary route's writes (`src/app/api/salaries/route.ts`):
 * one row of the club by id, to describe a change in its notice, to tell a
 * retry from a new record, or to find where a record was announced. Unlike a
 * `fetchX`, each returns the Supabase result (`{ data, error }`) as it is, so
 * the route keeps deciding which failure stops a write and which is ignored.
 */

/** A looked-up row: the columns asked for, typed by the caller where it reads them. */
type LookupRow = Record<string, unknown>;

/** One employee of the club (`salary_employees`), with the named columns. */
export function lookupSalaryEmployee<Row = LookupRow>(db: Db, clubId: string, employeeId: string, columns: string) {
  return db.from('salary_employees').select(columns).eq('club_id', clubId).eq('id', employeeId).maybeSingle<Row>();
}

/** One salary entry of the club, live or deleted, with the named columns. */
export function lookupSalaryEntry<Row = LookupRow>(db: Db, clubId: string, entryId: string, columns: string) {
  return db.from('salary_entries').select(columns).eq('club_id', clubId).eq('id', entryId).maybeSingle<Row>();
}

/** One salary rate of the club, live or deleted, with the named columns. */
export function lookupSalaryRate<Row = LookupRow>(db: Db, clubId: string, rateId: string, columns: string) {
  return db.from('salary_rates').select(columns).eq('club_id', clubId).eq('id', rateId).maybeSingle<Row>();
}

/** The employee's most recently saved live rate (id and saved time); the payroll RPCs return the employee id, not the rate. */
export function lookupLatestSalaryRate(db: Db, clubId: string, employeeId: string) {
  return db.from('salary_rates').select('id, created_at').eq('club_id', clubId).eq('employee_id', employeeId)
    .is('deleted_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
}

/**
 * Whether the caller may record salary entries in the club: the payroll RPCs' own check
 * (`current_user_can_access_club_feature(club, 'salaries')`, 061; owners always), read
 * before the route's balance guard so it refuses what the RPC would refuse, first.
 */
export function lookupSalaryEditAccess(db: Db, clubId: string) {
  return db.rpc('current_user_can_access_club_feature', { p_club_id: clubId, p_feature_key: 'salaries' });
}

/** The `salary` expense a payment, advance or loan wrote under this entry id (every column). */
export function lookupSalaryPaymentExpense(db: Db, clubId: string, entryId: string) {
  return db.from('expenses').select('*').eq('club_id', clubId).eq('salary_entry_id', entryId).maybeSingle();
}
