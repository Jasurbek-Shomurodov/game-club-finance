import type { SalaryEntry } from '@/lib/calculations/salaries';
import {
  buildSalaryOverview,
  EMPTY_SALARY_LEDGER,
  type SalaryOverview,
  type SalaryOverviewParams,
} from '@/lib/calculations/salaryOverview';
import { fetchSalaryEntries, fetchSalaryLedger, type SalaryDb } from '@/lib/repositories/salaries';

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
 * The entries re-read after one was recorded or deleted, for
 * `withSalaryEntries`: employees, rates and profit are unchanged by an entry.
 */
export async function loadSalaryEntryChanges(db: SalaryDb, clubId: string, throughDate: string): Promise<{ entries: SalaryEntry[]; deleterNames: Record<string, string> }> {
  return fetchSalaryEntries(db, clubId, throughDate);
}
