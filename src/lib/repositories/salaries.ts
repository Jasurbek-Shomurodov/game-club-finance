import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/pagination';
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
 * Bar sales per business date (migration 214). They only weight how a month's
 * profit KPI is split over its days, so the read is best effort: before 214, or
 * on a failed read, there are none and the KPI is split evenly, as before.
 */
async function dailyBarIncomeQuery(db: Db, clubId: string, throughDate: string): Promise<SalaryDailyIncome[]> {
  try {
    const { data, error } = await db.rpc('get_salary_daily_bar_income', { p_club_id: clubId, p_through_date: throughDate });
    return !error && Array.isArray(data) ? data as SalaryDailyIncome[] : [];
  } catch {
    return [];
  }
}

/**
 * The whole salary ledger of a club through `throughDate`. Fails closed: a
 * failed employees, rates, entries, profit snapshot or deleter-names read
 * throws instead of showing partial payroll.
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
    // Absent before migration 134: the game_club_income KPI basis, and the day split of profit KPI.
    dailyIncome: (profit.data as { dailyGameClubIncome?: SalaryDailyIncome[] } | null)?.dailyGameClubIncome ?? [],
    dailyBarIncome,
  };
}

/** Entries only: after recording or deleting an entry, employees, rates and profit are unchanged. */
export async function fetchSalaryEntries(db: Db, clubId: string, throughDate: string): Promise<{ entries: SalaryEntry[]; deleterNames: Record<string, string> }> {
  const result = await entriesQuery(db, clubId, throughDate);
  if (result.error) throw result.error;
  const entries = result.data ?? [];
  return { entries, deleterNames: await loadDeleterNames(db, entries) };
}
