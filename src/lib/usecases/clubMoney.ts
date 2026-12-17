import type { SupabaseClient } from '@supabase/supabase-js';
import { buildDailyReport, type DailyReport } from '@/lib/calculations/dailyReportView';
import { buildMonthlyReport, EMPTY_MONTHLY_REPORT, type MonthlyReport } from '@/lib/calculations/monthlyReport';
import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import type { ShortageSalaryRow } from '@/lib/calculations/shortageCharges';
import { loadFinanceReportRows, type FinanceReportDetail, type FinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchShortageSalaryRows } from '@/lib/supabase/shortageCharges';

/**
 * A club's money for the day and month report pages
 * (docs/plans/unified-repositories-use-cases.md, slice 3b): the period's
 * report rows (`loadFinanceReportRows`, the snapshot RPC or its table
 * fallback), its owner reserve moves (`fetchReserveMoves`) and the shortages
 * repaid from salary (`fetchShortageSalaryRows`), read together,
 * then computed by `buildDailyReport` or `buildMonthlyReport` over
 * `calculateFinancialReportTotals`. The caller passes its own client (the
 * browser's on the pages, the cookie server client on the test checklist).
 */

export type ClubMoneyDb = SupabaseClient;

export interface ClubMoneyUseCaseOptions {
  /** False once a newer request replaced this one: it stops before computing and returns an empty report. */
  isCurrent?: () => boolean;
}

/** The Daily Report of the page: the snapshot's full rows (products named, expenses whole). */
export type ClubDailyReport = DailyReport<FinanceReportRows>;

const NO_ROWS: FinanceReportRows = { cashRows: [], stockTotalRows: [], stockCountRows: [], purchaseRows: [], expenseRows: [], debtRows: [] };

/** The day of no rows: what the page shows before its first load, after a failed one, or with no club. */
export const EMPTY_DAILY_REPORT: ClubDailyReport = buildDailyReport(NO_ROWS, [], []);

export { EMPTY_MONTHLY_REPORT };

/** Both reads at once; throws when the report rows cannot be read (a missing reserve function reads as no moves). */
async function loadReportRows(
  db: ClubMoneyDb,
  clubId: string,
  from: string,
  to: string,
  detail: FinanceReportDetail,
): Promise<{ rows: FinanceReportRows; reserveMoves: ReserveMove[]; shortageSalaryRows: ShortageSalaryRow[] }> {
  const [result, reserveMoves, shortageSalaryRows] = await Promise.all([
    loadFinanceReportRows(db, clubId, from, to, detail),
    fetchReserveMoves(db, clubId, from, to),
    fetchShortageSalaryRows(db, clubId, from, to),
  ]);
  if (!result.data) throw new Error(result.error?.message);
  return { rows: result.data, reserveMoves, shortageSalaryRows };
}

/** One business day's report: its records (per-product stock counts) and every card (DR-R06 to R10, R17). */
export async function loadDailyReport(
  db: ClubMoneyDb,
  clubId: string,
  date: string,
  { isCurrent }: ClubMoneyUseCaseOptions = {},
): Promise<ClubDailyReport> {
  const { rows, reserveMoves, shortageSalaryRows } = await loadReportRows(db, clubId, date, date, 'day');
  if (isCurrent && !isCurrent()) return EMPTY_DAILY_REPORT;
  return buildDailyReport(rows, reserveMoves, shortageSalaryRows);
}

/** A period's day rows and totals, as the Monthly Report shows them for its month (MR-R04 to R07, R14). */
export async function loadMonthlyReport(
  db: ClubMoneyDb,
  clubId: string,
  range: { from: string; to: string },
  { isCurrent }: ClubMoneyUseCaseOptions = {},
): Promise<MonthlyReport> {
  const { rows, reserveMoves, shortageSalaryRows } = await loadReportRows(db, clubId, range.from, range.to, 'range');
  if (isCurrent && !isCurrent()) return EMPTY_MONTHLY_REPORT;
  return buildMonthlyReport(rows, reserveMoves, shortageSalaryRows);
}
