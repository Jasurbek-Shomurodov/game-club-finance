import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarSalesRow, StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import type {
  DailyCashRow,
  DebtPaymentValueRow,
  ExpenseRow,
  InventorySnapshotRow,
  StockCountRow,
} from '@/lib/calculations/dashboardMetrics';
import {
  withCollectedPaidExpenses,
  type MoneyReportBarSalesRow,
  type MoneyReportCashRow,
  type MoneyReportDebtPaymentRow,
  type MoneyReportDebtRow,
} from '@/lib/calculations/moneyReport';
import type { MoneyReportLedgers } from '@/lib/calculations/moneyReportView';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { fetchCollectedMoneyMoves } from '@/lib/supabase/moneyCollections';
import { fetchDollarExpenses, fetchMoneyExchanges, withDollarAmounts } from '@/lib/supabase/moneyExchanges';
import { fetchAllRows, type PagedQueryResult } from '@/lib/supabase/pagination';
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
   * Read the debts written in the range (`new_debts`), which the snapshot
   * leaves out: each day's income and "On debt" (decision D8). Reports and the
   * assistant ask for them; the till's balance does not.
   */
  debtsWritten: boolean;
  /**
   * Read the tables when the database has no snapshot (before 047); the
   * default. False answers null there instead, reading nothing more.
   */
  tablesFallback?: boolean;
  /**
   * False reads the tables without asking for the snapshot: the service role
   * (the day-closed notice) cannot use it, since it needs `auth.uid()` (156).
   */
  snapshot?: boolean;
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
    fetchAllRows<MoneyReportCashRow>(() => inRange('daily_cash_entries', 'id,date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,comment,created_by,created_at')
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
 * The debts written between two dates, oldest first, every page: their dates
 * and principal (the report's day income, D8). Throws on a failed read.
 */
async function fetchDebtsWritten(db: PeriodLedgerDb, clubId: string, range: { from: string; to: string }): Promise<MoneyReportDebtRow[]> {
  const { data, error } = await fetchAllRows<MoneyReportDebtRow>(() => db
    .from('new_debts')
    .select('id,date,amount')
    .eq('club_id', clubId)
    .gte('date', range.from)
    .lte('date', range.to)
    .order('date', { ascending: true })
    .order('id', { ascending: true }));
  if (error) throw error;
  return data ?? [];
}

/**
 * Every ledger of a club's money report between two dates: the snapshot RPC
 * (047) with exchanges (092), reserve moves (156) and the debts written read beside it, or the
 * same tables on a database without the snapshot. `options` add what the
 * snapshot omits (Reports and the assistant ask for both, decision D4 of
 * docs/plans/unified-repositories-use-cases.md). Throws a failed read; a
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
  const [snapshot, exchanges, reserveMoves, dollarExpenses, collectedMoves, debts] = await Promise.all([
    options.snapshot === false
      ? Promise.resolve(null)
      : db.rpc('get_money_report_snapshot', { p_club_id: clubId, p_range_from: range.from, p_range_to: range.to }),
    fetchMoneyExchanges(db, clubId, range.from, range.to),
    fetchReserveMoves(db, clubId, range.from, range.to),
    options.dollarAmounts ? fetchDollarExpenses(db, clubId, range.from, range.to) : Promise.resolve([]),
    options.collectedPaid ? fetchCollectedMoneyMoves(db, clubId, `${range.from.slice(0, 7)}-01`, range.to) : Promise.resolve([]),
    options.debtsWritten ? fetchDebtsWritten(db, clubId, range) : Promise.resolve([]),
  ]);
  if (snapshot?.error && !isMissingDatabaseFunction(snapshot.error, 'get_money_report_snapshot')) throw snapshot.error;
  if (snapshot?.error && options.tablesFallback === false) return null;
  const source = snapshot && !snapshot.error ? 'snapshot' : 'tables';
  const rows = snapshot && !snapshot.error ? snapshotRows(snapshot.data) : await tableRows(db, clubId, range);
  const expenses = withDollarAmounts(rows.expenses, dollarExpenses);
  return {
    ...rows,
    expenses: options.collectedPaid ? withCollectedPaidExpenses(expenses, collectedMoves) : expenses,
    exchanges,
    reserveMoves,
    collectedMoves,
    debts,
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

// ---- The Telegram report's window (service role) ------------------------------------------------

/**
 * The cron reads under the service role, which `get_money_report_snapshot`
 * refuses (it needs `auth.uid()`, 156), so the Telegram report reads the
 * tables (docs/plans/unified-repositories-use-cases.md, slice 8a). Its columns
 * differ from the snapshot's (expenses carry `paid_from_reserve` and
 * `paid_from_collected`, stock counts their closing stock and product), so
 * these are its own reads, sent as before the move (HEAD af742e9c).
 */
export interface ReportWindowLedgerResults {
  /** Daily cash from `incomeFrom` (the money checks' weeks reach back further than the window). */
  cash: PagedQueryResult<DailyCashRow>;
  /** Stock counts from `incomeFrom`, with both the sales and the inventory columns. */
  stock: PagedQueryResult<StockCountRow & InventorySnapshotRow>;
  purchases: PagedQueryResult<StockPurchaseCostRow>;
  expenses: PagedQueryResult<ExpenseRow>;
  debtPayments: PagedQueryResult<DebtPaymentValueRow>;
}

const STOCK_WINDOW_COLUMNS = 'product_id,date,bar_income,bar_profit,bar_cost,sold_quantity,closing_stock,cost_price,products(tracks_inventory,deleted_at)';

/**
 * The report's five ledgers, each read once (every page of it) through `to`:
 * daily cash and stock counts from `incomeFrom`, stock purchases, expenses and
 * debt payments from `from`; each ordered by date (then a unique key), so
 * paging is stable. The reads start together, in this order. Each read's
 * result is given as it came, error included: the report fails on the first
 * of them in this order, after its other reads.
 */
export async function fetchReportWindowLedgers(
  db: PeriodLedgerDb,
  clubId: string,
  { from, incomeFrom, to }: { from: string; incomeFrom: string; to: string },
): Promise<ReportWindowLedgerResults> {
  const windowed = <T extends { date: string }>(table: string, columns: string, orderBy: string[], since = from) =>
    fetchAllRows<T>(() => {
      let query = db
        .from(table)
        .select(columns)
        .eq('club_id', clubId)
        .gte('date', since)
        .lte('date', to);
      for (const column of orderBy) query = query.order(column, { ascending: true });
      return query as never;
    });
  const [cash, stock, purchases, expenses, debtPayments] = await Promise.all([
    windowed<DailyCashRow>('daily_cash_entries', 'date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,terminal_kind,updated_at', ['date'], incomeFrom),
    // (club_id, date, product_id) is unique, so the ordering pages stably.
    // With each row's charge credit (228), read again without it on a database before that.
    windowed<StockCountRow & InventorySnapshotRow>(
      'daily_stock_counts',
      `${STOCK_WINDOW_COLUMNS},charge_credit`,
      ['date', 'product_id'],
      incomeFrom,
    ).then((result) => (result.error && isMissingDatabaseColumn(result.error, 'charge_credit')
      ? windowed<StockCountRow & InventorySnapshotRow>('daily_stock_counts', STOCK_WINDOW_COLUMNS, ['date', 'product_id'], incomeFrom)
      : result)),
    windowed<StockPurchaseCostRow>('stock_purchases', 'id,date,quantity,cost_price', ['date', 'id']),
    // The method and reserve flag keep reserve purchases out of money left (156).
    windowed<ExpenseRow>('expenses', 'id,date,amount,category,payment_method,payment_source,paid_from_reserve,paid_from_collected,comment,created_at', ['date', 'id']),
    windowed<DebtPaymentValueRow>('debt_payments', 'id,date,amount,payment_method', ['date', 'id']),
  ]);
  return { cash, stock, purchases, expenses, debtPayments };
}

// ---- The owner bot's day (service role) -------------------------------------------------------

/** One business day of the four ledgers the owner bot's day message counts. */
export interface OwnerBotDayLedgers {
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  stockRows: BarSalesRow[];
}

/**
 * The owner bot's day (docs/plans/owner-money-bot.md): one business date of
 * daily cash, expenses, debt payments and bar sales, every page of each, read
 * by the service role from the tables (`get_money_report_snapshot` answers only
 * a signed-in owner). The reads start together, in this order; the first
 * failure in this order is thrown once all four are in.
 */
export async function fetchOwnerBotDayLedgers(
  db: PeriodLedgerDb,
  clubId: string,
  businessDate: string,
): Promise<OwnerBotDayLedgers> {
  const onDay = <T,>(table: string, columns: string, orderBy: string[]) => fetchAllRows<T>(() => {
    let query = db.from(table).select(columns).eq('club_id', clubId).eq('date', businessDate);
    for (const column of orderBy) query = query.order(column, { ascending: true });
    return query as never;
  });

  const [cash, expenses, debtPayments, stock] = await Promise.all([
    // One entry per club and date (014).
    onDay<DailyCashRow>('daily_cash_entries', 'date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind', ['date']),
    // The method, source and reserve flag decide which method an expense left (156).
    onDay<ExpenseRow>('expenses', 'id,date,amount,category,payment_method,payment_source,paid_from_reserve,paid_from_collected,comment,created_at', ['id']),
    onDay<DebtPaymentValueRow & { id: string }>('debt_payments', 'id,date,amount,payment_method', ['id']),
    // (club_id, date, product_id) is unique, so the ordering pages stably.
    onDay<BarSalesRow & { product_id: string }>('daily_stock_counts', 'product_id,date,bar_income', ['product_id']),
  ]);
  const error = [cash.error, expenses.error, debtPayments.error, stock.error].find(Boolean);
  if (error) throw error;

  return {
    cashRows: cash.data ?? [],
    expenseRows: expenses.data ?? [],
    debtPaymentRows: debtPayments.data ?? [],
    stockRows: stock.data ?? [],
  };
}
