import type { CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import { buildPeriodMoneyReport, EMPTY_PERIOD_MONEY_REPORT } from '@/lib/calculations/moneyReportView';
import {
  fetchMoneyReportRows,
  withMoneyReportCreatorNames,
  type MoneyReportReadOptions,
  type MoneyReportRows,
  type PeriodLedgerDb,
} from '@/lib/repositories/periodLedgers';
import { withDebtPaymentCreators } from '@/lib/supabase/debtPaymentCreators';
import { fetchCollectedMoneyMoves } from '@/lib/supabase/moneyCollections';

type Range = { from: string; to: string };

export interface MoneyReportUseCaseOptions extends Omit<MoneyReportReadOptions, 'tablesFallback'> {
  /** False once a newer request replaced this one: it stops before computing and returns an empty report. */
  isCurrent?: () => boolean;
}

export interface MoneyReportResult {
  ledgers: MoneyReportRows;
  report: MoneyReport;
}

/**
 * A club's money report for a period: the period's ledgers through the
 * period-ledger repository, computed by `buildPeriodMoneyReport`. The caller
 * passes its own client. Throws when the ledgers cannot be read. Reports then
 * names the authors with `withMoneyReportAuthors`; the assistant does not.
 */
export async function loadMoneyReport(
  db: PeriodLedgerDb,
  clubId: string,
  range: Range,
  opts: MoneyReportUseCaseOptions,
): Promise<MoneyReportResult> {
  const { isCurrent, ...options } = opts;
  const ledgers = await fetchMoneyReportRows(db, clubId, range, options);
  if (isCurrent && !isCurrent()) return { ledgers, report: EMPTY_PERIOD_MONEY_REPORT };
  return { ledgers, report: buildPeriodMoneyReport(ledgers) };
}

/**
 * The same report with every row's author named, as Reports lists them: cash,
 * expenses and exchanges in one profiles read (`withMoneyReportCreatorNames`),
 * debt payments through their own `created_by` (`withDebtPaymentCreators`,
 * which leaves them unnamed when that read fails). Names are labels on the
 * report's activities, never a figure: every amount is the one `loadMoneyReport` gave.
 */
export async function withMoneyReportAuthors(
  db: PeriodLedgerDb,
  clubId: string,
  range: Range,
  { ledgers }: Pick<MoneyReportResult, 'ledgers'>,
): Promise<MoneyReportResult> {
  const [named, debtPayments] = await Promise.all([
    withMoneyReportCreatorNames(db, ledgers),
    withDebtPaymentCreators(db, clubId, range.from, range.to, ledgers.debtPayments),
  ]);
  const authored = { ...named, debtPayments };
  return { ledgers: authored, report: buildPeriodMoneyReport(authored) };
}

/** The till's balance per method on a day, and collected money's moves behind it. */
export interface TillBalance {
  methods: MoneyReport['paymentMethods'];
  collectedMoves: CollectedMoneyMove[];
}

/**
 * The till's balance per method over `span` (from the 1st of a day's month
 * through it: both the till and collected money start each month at zero),
 * counted as Reports' method cards count them: the snapshot's own rows, with
 * no dollar amounts, collected-money marks, debts written, bar sales or stock purchases.
 * Null on a database without the snapshot (before 047), which then reads
 * nothing more.
 */
export async function loadTillBalance(db: PeriodLedgerDb, clubId: string, span: Range): Promise<TillBalance | null> {
  const [rows, collectedMoves] = await Promise.all([
    fetchMoneyReportRows(db, clubId, span, { dollarAmounts: false, collectedPaid: false, debtsWritten: false, tablesFallback: false }),
    fetchCollectedMoneyMoves(db, clubId, span.from, span.to),
  ]);
  if (!rows) return null;
  return { methods: buildPeriodMoneyReport({ ...rows, barSales: [], stockPurchases: [] }).paymentMethods, collectedMoves };
}
