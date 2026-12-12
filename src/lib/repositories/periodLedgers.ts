import type { SupabaseClient } from '@supabase/supabase-js';
import type { StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import {
  withCollectedPaidExpenses,
  type MoneyReportBarSalesRow,
  type MoneyReportCashRow,
  type MoneyReportDebtPaymentRow,
} from '@/lib/calculations/moneyReport';
import type { MoneyReportLedgers } from '@/lib/calculations/moneyReportView';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { fetchCollectedMoneyMoves } from '@/lib/supabase/moneyCollections';
import { fetchDollarExpenses, fetchMoneyExchanges, withDollarAmounts } from '@/lib/supabase/moneyExchanges';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';

/**
 * The period-ledger repository: the only reader of `get_money_report_snapshot`
 * (047, 156) and of its table fallback. The caller passes the client (browser,
 * cookie server or service role), so Reports and the assistant read one way.
 */
export type PeriodLedgerDb = SupabaseClient;

export interface MoneyReportReadOptions {
  /** Give each dollar expense its dollars and rate (124), which the snapshot predates. */
  dollarAmounts: boolean;
  /**
   * Read collected money's moves (169) from the 1st of the range's first month
   * (collected money starts each month at zero) and mark the expenses it paid,
   * which the snapshot has no column for.
   */
  collectedPaid: boolean;
  /**
   * Read the tables when the database has no snapshot (before 047); the
   * default. False answers null there instead, reading nothing more.
   */
  tablesFallback?: boolean;
}

export interface MoneyReportRows extends MoneyReportLedgers {
  /** The snapshot RPC answered, or (a database before 047) the tables were read instead. */
  source: 'snapshot' | 'tables';
}

type SnapshotRows = Pick<MoneyReportLedgers, 'cash' | 'expenses' | 'debtPayments' | 'barSales' | 'stockPurchases'>;

const EXPENSE_COLUMNS = 'id,date,amount,category,payment_method,payment_source,comment,created_by,created_at';

/** The snapshot's rows; a part it leaves out is empty. */
function snapshotRows(data: unknown): SnapshotRows {
  const payload = (data ?? {}) as Partial<SnapshotRows>;
  return {
    cash: payload.cash ?? [],
    expenses: payload.expenses ?? [],
    debtPayments: payload.debtPayments ?? [],
    barSales: payload.barSales ?? [],
    stockPurchases: payload.stockPurchases ?? [],
  };
}

/**
 * The same ledgers read from their tables, for a database without the
 * snapshot (before 047). A purchase the reserve paid (136) takes nothing from
 * a method, as on the snapshot path; a database without that column has none.
 * Bar sales arrive per product, not per day: only their sum by date is used.
 */
async function tableRows(db: PeriodLedgerDb, clubId: string, range: { from: string; to: string }): Promise<SnapshotRows> {
  const inRange = (table: string, columns: string) => db
    .from(table)
    .select(columns)
    .eq('club_id', clubId)
    .gte('date', range.from)
    .lte('date', range.to)
    .order('date', { ascending: true });
  const readExpenses = (columns: string) => fetchAllRows<ExpenseRow>(() => inRange('expenses', columns)
    .order('id', { ascending: true }) as never);
  const [cash, expenses, debtPayments, barSales, stockPurchases] = await Promise.all([
    fetchAllRows<MoneyReportCashRow>(() => inRange('daily_cash_entries', 'id,date,cash_income,terminal_income,card_income,playstation_income,comment,created_by,created_at')
      .order('created_at', { ascending: true }) as never),
    readExpenses(`${EXPENSE_COLUMNS},paid_from_reserve`)
      .then((result) => (result.error && isMissingDatabaseColumn(result.error, 'paid_from_reserve') ? readExpenses(EXPENSE_COLUMNS) : result)),
    fetchAllRows<MoneyReportDebtPaymentRow>(() => inRange('debt_payments', 'id,date,amount,payment_method,comment,created_at')
      .order('id', { ascending: true }) as never),
    fetchAllRows<MoneyReportBarSalesRow>(() => inRange('daily_stock_counts', 'date,bar_income')
      .order('product_id', { ascending: true }) as never),
    fetchAllRows<StockPurchaseCostRow>(() => inRange('stock_purchases', 'date,quantity,cost_price')
      .order('id', { ascending: true }) as never),
  ]);
  const error = [cash.error, expenses.error, debtPayments.error, barSales.error, stockPurchases.error].find(Boolean);
  if (error) throw error;
  return {
    cash: cash.data ?? [],
    expenses: expenses.data ?? [],
    debtPayments: debtPayments.data ?? [],
    barSales: barSales.data ?? [],
    stockPurchases: stockPurchases.data ?? [],
  };
}

/**
 * Every ledger of a club's money report between two dates: the snapshot RPC
 * (047) with exchanges (092) and reserve moves (156) read beside it, or the
 * same tables on a database without the snapshot. `options` add what the
 * snapshot omits (decision D4 of docs/plans/unified-repositories-use-cases.md:
 * Reports asks for both, the assistant for neither). Throws a failed read; a
 * member without the reports feature gets the snapshot's refusal. With
 * `tablesFallback: false` a database without the snapshot gives null.
 */
export async function fetchMoneyReportRows(
  db: PeriodLedgerDb,
  clubId: string,
  range: { from: string; to: string },
  options: MoneyReportReadOptions & { tablesFallback: false },
): Promise<MoneyReportRows | null>;
export async function fetchMoneyReportRows(
  db: PeriodLedgerDb,
  clubId: string,
  range: { from: string; to: string },
  options: MoneyReportReadOptions & { tablesFallback?: true },
): Promise<MoneyReportRows>;
export async function fetchMoneyReportRows(
  db: PeriodLedgerDb,
  clubId: string,
  range: { from: string; to: string },
  options: MoneyReportReadOptions,
): Promise<MoneyReportRows | null> {
  const [snapshot, exchanges, reserveMoves, dollarExpenses, collectedMoves] = await Promise.all([
    db.rpc('get_money_report_snapshot', { p_club_id: clubId, p_range_from: range.from, p_range_to: range.to }),
    fetchMoneyExchanges(db, clubId, range.from, range.to),
    fetchReserveMoves(db, clubId, range.from, range.to),
    options.dollarAmounts ? fetchDollarExpenses(db, clubId, range.from, range.to) : Promise.resolve([]),
    options.collectedPaid ? fetchCollectedMoneyMoves(db, clubId, `${range.from.slice(0, 7)}-01`, range.to) : Promise.resolve([]),
  ]);
  if (snapshot.error && !isMissingDatabaseFunction(snapshot.error, 'get_money_report_snapshot')) throw snapshot.error;
  if (snapshot.error && options.tablesFallback === false) return null;
  const source = snapshot.error ? 'tables' : 'snapshot';
  const rows = snapshot.error ? await tableRows(db, clubId, range) : snapshotRows(snapshot.data);
  const expenses = withDollarAmounts(rows.expenses, dollarExpenses);
  return {
    ...rows,
    expenses: options.collectedPaid ? withCollectedPaidExpenses(expenses, collectedMoves) : expenses,
    exchanges,
    reserveMoves,
    collectedMoves,
    source,
  };
}

type Authored = { created_by?: string | null; creator_name?: string | null };

/**
 * Names the authors of the rows not named yet, in one profiles read: the
 * snapshot names its own cash and expense rows, so there only exchanges are
 * looked up; after the table fallback every row is.
 */
export async function withMoneyReportCreatorNames<T extends Pick<MoneyReportLedgers, 'cash' | 'expenses' | 'exchanges'>>(
  db: PeriodLedgerDb,
  rows: T,
): Promise<T> {
  const unnamed = (list: readonly Authored[]) => list.filter((row) => row.creator_name === undefined).map((row) => row.created_by);
  const names = await fetchProfileNames(db, [...unnamed(rows.cash), ...unnamed(rows.expenses), ...unnamed(rows.exchanges)]);
  const named = <R extends Authored>(list: R[]): R[] => list.map((row) => (row.creator_name === undefined
    ? { ...row, creator_name: row.created_by ? names.get(row.created_by) ?? null : null }
    : row));
  return { ...rows, cash: named(rows.cash), expenses: named(rows.expenses), exchanges: named(rows.exchanges) };
}
