import type { SalaryEntry } from '@/lib/calculations/salaries';
import {
  buildSalaryOverview,
  EMPTY_SALARY_LEDGER,
  type SalaryEmployeeFigures,
  type SalaryMonthMoney,
  type SalaryOverview,
  type SalaryOverviewParams,
} from '@/lib/calculations/salaryOverview';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { fetchSalaryEntries, fetchSalaryLedger, fetchSalaryPaymentLedger, type SalaryDb } from '@/lib/repositories/salaries';
import { serverTodayIso } from '@/lib/utils';

export interface SalaryUseCaseOptions {
  /** False once a newer request replaced this one: it stops before computing and returns an empty overview. */
  isCurrent?: () => boolean;
}

/**
 * Every salary figure of a club through `params.throughDate`: the salary
 * ledger through the repository, computed by `buildSalaryOverview`. The
 * caller passes its own client (browser, cookie server or service role).
 * Throws when the ledger cannot be read, never a partial payroll.
 */
export async function loadSalaryOverview(db: SalaryDb, clubId: string, params: SalaryOverviewParams, opts: SalaryUseCaseOptions = {}): Promise<SalaryOverview> {
  const ledger = await fetchSalaryLedger(db, clubId, params.throughDate);
  if (opts.isCurrent && !opts.isCurrent()) return buildSalaryOverview(EMPTY_SALARY_LEDGER, params);
  return buildSalaryOverview(ledger, params);
}

/**
 * The month's salaries as the Salaries page counts them (decision D1): `paid`
 * (payments and advances, no loans, plus debt repaid from salary) and `loans`
 * (lent in the month), of the shown employees, from `buildSalaryOverview`'s
 * `club.monthSalary` over the payment ledger (`fetchSalaryPaymentLedger`), so
 * the service role can read it: the Telegram report's "Зарплаты за месяц" and
 * its loans line. Neither figure depends on the profit snapshot the page reads
 * too. Throws when the ledger cannot be read.
 */
export async function loadSalaryMonthPayments(
  db: SalaryDb,
  clubId: string,
  params: Pick<SalaryOverviewParams, 'throughDate' | 'month'>,
): Promise<Pick<SalaryMonthMoney, 'paid' | 'loans'>> {
  const ledger = await fetchSalaryPaymentLedger(db, clubId, params.throughDate);
  const { paid, loans } = buildSalaryOverview(ledger, params).club.monthSalary;
  return { paid, loans };
}

/**
 * The entries re-read after one was recorded or deleted, for
 * `withSalaryEntries`: employees, rates and profit are unchanged by an entry.
 */
export async function loadSalaryEntryChanges(db: SalaryDb, clubId: string, throughDate: string): Promise<{ entries: SalaryEntry[]; deleterNames: Record<string, string> }> {
  return fetchSalaryEntries(db, clubId, throughDate);
}

/**
 * One employee's salary figures as the Salaries page shows them on the
 * club's business today (its balance, `maxPayment`, what they owe), for the
 * payment guard of /api/salaries (SAL-R39): the club's business day start
 * through the clubs repository, then `loadSalaryOverview` with the caller's
 * own client, so RLS and the profit snapshot's access rules are the page's.
 * Null for an employee the club does not have. Throws a failed read.
 */
export async function loadSalaryEmployeeFiguresToday(
  db: SalaryDb,
  clubId: string,
  employeeId: string,
  { now = new Date() }: { now?: Date } = {},
): Promise<SalaryEmployeeFigures | null> {
  const throughDate = serverTodayIso(now, await fetchClubBusinessDayStartHour(db, clubId));
  const overview = await loadSalaryOverview(db, clubId, { throughDate });
  return overview.byEmployee[employeeId] ?? null;
}
