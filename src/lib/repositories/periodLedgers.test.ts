import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import type { ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import {
  buildFilteredMoneyReport,
  buildMoneyReport,
  collectedPaidBarPurchases,
  withCollectedPaidExpenses,
  type MoneyReportBarSalesRow,
  type MoneyReportCashRow,
  type MoneyReportDebtPaymentRow,
} from '@/lib/calculations/moneyReport';
import { buildPeriodMoneyReport } from '@/lib/calculations/moneyReportView';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { fetchCollectedMoneyMoves } from '@/lib/supabase/moneyCollections';
import { fetchDollarExpenses, fetchMoneyExchanges, withDollarAmounts } from '@/lib/supabase/moneyExchanges';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { loadMoneyReport, loadTillBalance, withMoneyReportAuthors } from '@/lib/usecases/moneyReport';
import { withDebtPaymentCreators } from '@/lib/supabase/debtPaymentCreators';
import { fetchMoneyReportRows, withMoneyReportCreatorNames } from './periodLedgers';

type Result = { data: unknown; error: unknown };
type Call = [string, unknown[]];

const CLUB = 'club-1';
const RANGE = { from: '2026-11-03', to: '2026-11-20' };
const MISSING_SNAPSHOT = { code: 'PGRST202', message: 'Could not find the function public.get_money_report_snapshot in the schema cache' };

// --- The ledgers, as the database holds them. ---

const owner = 'user-owner';
const admin = 'user-admin';
const cashRows = [
  { id: 'cash-1', date: '2026-11-03', cash_income: 900_000, terminal_income: 300_000, card_income: 100_000, playstation_income: 50_000, comment: null, created_by: owner, created_at: '2026-11-03T20:00:00Z' },
  { id: 'cash-2', date: '2026-11-10', cash_income: 700_000, terminal_income: 0, card_income: 200_000, playstation_income: 0, comment: 'late', created_by: admin, created_at: '2026-11-10T21:00:00Z' },
];
const expenseRows: ExpenseRow[] = [
  { id: 'exp-1', date: '2026-11-04', amount: 120_000, category: 'cleaning', payment_method: 'cash', payment_source: 'game_club', comment: null, created_by: owner, created_at: '2026-11-04T10:00:00Z', paid_from_reserve: false },
  // Paid from the club's dollars (124 stores the method 'usd'; the 156 snapshot returns it as stored, without the dollars).
  { id: 'exp-usd', date: '2026-11-05', amount: 250_000, category: 'equipment', payment_method: 'usd', payment_source: 'game_club', comment: null, created_by: admin, created_at: '2026-11-05T10:00:00Z', paid_from_reserve: false },
  // Paid out of collected money (169): the snapshot has no column for it.
  { id: 'exp-collected', date: '2026-11-06', amount: 70_000, category: 'cleaning', payment_method: 'terminal', payment_source: 'game_club', comment: null, created_by: owner, created_at: '2026-11-06T10:00:00Z', paid_from_reserve: false },
  { id: 'exp-reserve', date: '2026-11-07', amount: 300_000, category: 'equipment', payment_method: 'cash', payment_source: 'game_club', comment: null, created_by: owner, created_at: '2026-11-07T10:00:00Z', paid_from_reserve: true },
  { id: 'exp-bar', date: '2026-11-08', amount: 40_000, category: 'supplies', payment_method: 'cash', payment_source: 'bar', comment: null, created_by: admin, created_at: '2026-11-08T10:00:00Z', paid_from_reserve: false },
];
const debtPaymentRows = [{ id: 'pay-1', date: '2026-11-09', amount: 150_000, payment_method: 'card', comment: null, created_at: '2026-11-09T12:00:00Z' }];
/** Debts written: one on a day with takings, one on a day with no other record (D8). */
const debtRows = [{ id: 'debt-1', date: '2026-11-03', amount: 80_000 }, { id: 'debt-2', date: '2026-11-13', amount: 300_000 }];
const barSalesByProduct = [
  { date: '2026-11-03', bar_income: 200_000 },
  { date: '2026-11-03', bar_income: 50_000 },
  { date: '2026-11-10', bar_income: 180_000 },
];
const stockPurchaseRows = [{ date: '2026-11-04', quantity: 20, cost_price: 5_000 }, { date: '2026-11-11', quantity: 10, cost_price: 6_000 }];
const exchangeRows = [
  { id: 'x-1', date: '2026-11-05', from_method: 'cash', to_method: 'usd', from_amount: 1_250_000, to_amount: 100, rate: 12_500, comment: null, created_by: owner, created_at: '2026-11-05T09:00:00Z' },
  { id: 'x-2', date: '2026-11-12', from_method: 'cash', to_method: 'terminal', from_amount: 50_000, to_amount: 50_000, rate: null, comment: null, created_by: admin, created_at: '2026-11-12T09:00:00Z' },
];
const dollarExpenseRows = [{ id: 'exp-usd', date: '2026-11-05', amount: 250_000, payment_method: 'usd', usd_amount: 20, usd_rate: 12_500 }];
const reserveMoveRows = [{ date: '2026-11-15', source: 'game_club', method: 'cash', amount: 400_000 }, { date: '2026-11-15', source: 'bar', method: null, amount: 60_000 }];
const collectedMoveRows = [
  // Before the range, in its month: Reports reads collected moves from the 1st.
  { kind: 'collect', id: 'c-0', date: '2026-11-01', method: 'cash', amount: 500_000 },
  { kind: 'collect', id: 'c-1', date: '2026-11-03', method: 'terminal', amount: 200_000 },
  { kind: 'expense', id: 'exp-collected', date: '2026-11-06', method: 'terminal', amount: -70_000 },
  // A stock purchase collected bar money paid (203): not one of the expenses.
  { kind: 'expense', id: 'purchase-1', date: '2026-11-11', method: 'bar', amount: -60_000 },
];
const profiles = [{ id: owner, full_name: 'Owner Name' }, { id: admin, full_name: 'Admin Name' }];
const nameOf = (id: string | null | undefined) => profiles.find((profile) => profile.id === id)?.full_name ?? null;

/** The snapshot names its own cash and expense authors and sums bar sales by day (047, 156). */
const snapshotPayload = {
  cash: cashRows.map((row) => ({ ...row, creator_name: nameOf(row.created_by) })),
  expenses: expenseRows.map((row) => ({ ...row, creator_name: nameOf(row.created_by) })),
  debtPayments: debtPaymentRows,
  barSales: [{ date: '2026-11-03', bar_income: 250_000 }, { date: '2026-11-10', bar_income: 180_000 }],
  stockPurchases: stockPurchaseRows,
};

/**
 * A client that answers each table read and RPC from the fixture above and
 * records what was asked. `snapshot` is the money report RPC's answer.
 */
function fakeDb({ snapshot = { data: snapshotPayload, error: null } as Result, reserveColumn = true } = {}) {
  const reads: Array<{ table: string; calls: Call[] }> = [];
  const respond = (table: string, calls: Call[]): Result => {
    const columns = String(calls.find(([method]) => method === 'select')?.[1][0] ?? '');
    if (table === 'expenses' && columns.includes('usd_amount')) return { data: dollarExpenseRows, error: null };
    if (table === 'expenses' && columns.includes('paid_from_reserve') && !reserveColumn) {
      return { data: null, error: { code: '42703', message: 'column expenses.paid_from_reserve does not exist' } };
    }
    if (table === 'expenses') {
      return { data: expenseRows.map(({ paid_from_reserve, ...row }) => (columns.includes('paid_from_reserve') ? { ...row, paid_from_reserve } : row)), error: null };
    }
    const rows: Record<string, unknown[]> = {
      daily_cash_entries: cashRows,
      debt_payments: debtPaymentRows,
      new_debts: debtRows,
      daily_stock_counts: barSalesByProduct,
      stock_purchases: stockPurchaseRows,
      money_exchanges: exchangeRows,
      profiles: profiles.filter((profile) => (calls.find(([method]) => method === 'in')?.[1][1] as string[] ?? []).includes(profile.id)),
    };
    return { data: rows[table] ?? [], error: null };
  };
  const from = vi.fn((table: string) => {
    const calls: Call[] = [];
    reads.push({ table, calls });
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'lte', 'gt', 'in', 'or', 'order', 'range']) {
      chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
    }
    chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(respond(table, calls)).then(resolve, reject);
    return chain;
  });
  const rpc = vi.fn(async (name: string) => {
    if (name === 'get_money_report_snapshot') return snapshot;
    if (name === 'get_reserve_moves') return { data: reserveMoveRows, error: null };
    if (name === 'get_collected_money_moves') return { data: collectedMoveRows, error: null };
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  });
  const db = { from, rpc } as unknown as SupabaseClient;
  return { db, from, rpc, reads, readsOf: (table: string) => reads.filter((read) => read.table === table).map((read) => read.calls) };
}

// --- The oracle: Reports' and the assistant's reads as they were before the repository (13 December 2026). ---

interface MoneyReportSnapshotPayload {
  cash: MoneyReportCashRow[];
  expenses: ExpenseRow[];
  debtPayments: MoneyReportDebtPaymentRow[];
  barSales: MoneyReportBarSalesRow[];
  stockPurchases: StockPurchaseCostRow[];
}

/** ReportsPage `loadReport`'s money rows (the snapshot path, then the fallback with `fetchFallbackExpenses`). */
async function oldReportsRows(supabase: SupabaseClient, selectedClubId: string, range: { from: string; to: string }) {
  const collectedFrom = `${range.from.slice(0, 7)}-01`;
  const [snapshotResult, exchangeRows, dollarExpenses, reserveMoves, collectedMoves] = await Promise.all([
    supabase.rpc('get_money_report_snapshot', { p_club_id: selectedClubId, p_range_from: range.from, p_range_to: range.to }),
    fetchMoneyExchanges(supabase, selectedClubId, range.from, range.to),
    fetchDollarExpenses(supabase, selectedClubId, range.from, range.to),
    fetchReserveMoves(supabase, selectedClubId, range.from, range.to),
    fetchCollectedMoneyMoves(supabase, selectedClubId, collectedFrom, range.to),
  ]);
  if (!snapshotResult.error) {
    const snapshot = snapshotResult.data as MoneyReportSnapshotPayload;
    const names = await fetchProfileNames(supabase, exchangeRows.map((row) => row.created_by));
    return {
      cash: snapshot.cash ?? [],
      expenses: withCollectedPaidExpenses(withDollarAmounts(snapshot.expenses ?? [], dollarExpenses), collectedMoves),
      debtPayments: snapshot.debtPayments ?? [],
      barSales: snapshot.barSales ?? [],
      stockPurchases: snapshot.stockPurchases ?? [],
      exchanges: exchangeRows.map((row) => ({ ...row, creator_name: row.created_by ? names.get(row.created_by) ?? null : null })),
      reserveMoves,
      collectedMoves,
    };
  }
  if (!isMissingDatabaseFunction(snapshotResult.error, 'get_money_report_snapshot')) throw snapshotResult.error;
  const fetchFallbackExpenses = async (clubId: string) => {
    const read = (columns: string) => fetchAllRows<ExpenseRow>(() => supabase
      .from('expenses').select(columns).eq('club_id', clubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order('id', { ascending: true }) as never);
    const columns = 'id,date,amount,category,payment_method,payment_source,comment,created_by,created_at';
    const result = await read(`${columns},paid_from_reserve`);
    return result.error && isMissingDatabaseColumn(result.error, 'paid_from_reserve') ? read(columns) : result;
  };
  const [cashResult, expenseResult, debtPaymentResult, barSalesResult, stockPurchaseResult] = await Promise.all([
    fetchAllRows<MoneyReportCashRow>(() => supabase.from('daily_cash_entries')
      .select('id,date,cash_income,terminal_income,card_income,playstation_income,comment,created_by,created_at')
      .eq('club_id', selectedClubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order('created_at', { ascending: true }) as never),
    fetchFallbackExpenses(selectedClubId),
    fetchAllRows<MoneyReportDebtPaymentRow>(() => supabase.from('debt_payments').select('id,date,amount,payment_method,comment,created_at')
      .eq('club_id', selectedClubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order('id', { ascending: true }) as never),
    fetchAllRows<MoneyReportBarSalesRow>(() => supabase.from('daily_stock_counts').select('date,bar_income')
      .eq('club_id', selectedClubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order('product_id', { ascending: true }) as never),
    fetchAllRows<StockPurchaseCostRow>(() => supabase.from('stock_purchases').select('date,quantity,cost_price')
      .eq('club_id', selectedClubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order('id', { ascending: true }) as never),
  ]);
  const firstError = [cashResult.error, expenseResult.error, debtPaymentResult.error, barSalesResult.error, stockPurchaseResult.error].find(Boolean);
  if (firstError) throw firstError;
  const cash = (cashResult.data ?? []) as MoneyReportCashRow[];
  const expenses = withDollarAmounts((expenseResult.data ?? []) as ExpenseRow[], dollarExpenses);
  const creatorIds = Array.from(new Set([...cash.map((row) => row.created_by), ...expenses.map((row) => row.created_by), ...exchangeRows.map((row) => row.created_by)]
    .filter((creatorId): creatorId is string => Boolean(creatorId))));
  const creatorNames = await fetchProfileNames(supabase, creatorIds);
  return {
    cash: cash.map((row) => ({ ...row, creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null })),
    expenses: withCollectedPaidExpenses(expenses.map((row) => ({ ...row, creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null })), collectedMoves),
    debtPayments: (debtPaymentResult.data ?? []) as MoneyReportDebtPaymentRow[],
    barSales: (barSalesResult.data ?? []) as MoneyReportBarSalesRow[],
    stockPurchases: (stockPurchaseResult.data ?? []) as StockPurchaseCostRow[],
    exchanges: exchangeRows.map((row) => ({ ...row, creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null })),
    reserveMoves,
    collectedMoves,
  };
}

/** ReportsPage `loadTillBalance`: the till's methods on the whereabouts day and collected moves behind it, null before the snapshot. */
async function oldTillBalance(supabase: SupabaseClient, clubId: string, span: { from: string; to: string }) {
  const [result, spanExchanges, spanReserveMoves, spanCollectedMoves] = await Promise.all([
    supabase.rpc('get_money_report_snapshot', { p_club_id: clubId, p_range_from: span.from, p_range_to: span.to }),
    fetchMoneyExchanges(supabase, clubId, span.from, span.to),
    fetchReserveMoves(supabase, clubId, span.from, span.to),
    fetchCollectedMoneyMoves(supabase, clubId, span.from, span.to),
  ]);
  if (result.error) {
    if (isMissingDatabaseFunction(result.error, 'get_money_report_snapshot')) return null;
    throw result.error;
  }
  const rows = result.data as MoneyReportSnapshotPayload;
  const methods = buildMoneyReport(rows.cash ?? [], rows.expenses ?? [], rows.debtPayments ?? [], [], [], spanExchanges, spanReserveMoves).paymentMethods;
  return { methods, collectedMoves: spanCollectedMoves };
}

/** The assistant's money dataset (`moneyReportFor` with its own `fetchMoneyReportRows`). */
async function oldAssistantReport(supabase: SupabaseClient, clubId: string, range: { from: string; to: string }) {
  const read = async () => {
    const snapshot = await supabase.rpc('get_money_report_snapshot', { p_club_id: clubId, p_range_from: range.from, p_range_to: range.to });
    if (!snapshot.error) {
      const data = (snapshot.data ?? {}) as Partial<MoneyReportSnapshotPayload>;
      return { cash: data.cash ?? [], expenses: data.expenses ?? [], debtPayments: data.debtPayments ?? [], barSales: data.barSales ?? [], stockPurchases: data.stockPurchases ?? [] };
    }
    if (!isMissingDatabaseFunction(snapshot.error, 'get_money_report_snapshot')) throw new Error(snapshot.error.message);
    const inRange = (table: string, columns: string, second: string) => fetchAllRows(() => supabase.from(table).select(columns)
      .eq('club_id', clubId).gte('date', range.from).lte('date', range.to)
      .order('date', { ascending: true }).order(second, { ascending: true }) as never);
    const [cash, expenses, debtPayments, barSales, stockPurchases] = await Promise.all([
      inRange('daily_cash_entries', 'id,date,cash_income,terminal_income,card_income,playstation_income', 'id'),
      inRange('expenses', 'id,date,amount,category,payment_method,payment_source,comment,created_at,paid_from_reserve', 'id'),
      inRange('debt_payments', 'id,date,amount,payment_method', 'id'),
      inRange('daily_stock_counts', 'date,bar_income', 'id'),
      inRange('stock_purchases', 'date,quantity,cost_price', 'id'),
    ]);
    return {
      cash: (cash.data ?? []) as MoneyReportCashRow[],
      expenses: (expenses.data ?? []) as ExpenseRow[],
      debtPayments: (debtPayments.data ?? []) as MoneyReportDebtPaymentRow[],
      barSales: (barSales.data ?? []) as MoneyReportBarSalesRow[],
      stockPurchases: (stockPurchases.data ?? []) as StockPurchaseCostRow[],
    };
  };
  const [rows, exchanges, reserveMoves] = await Promise.all([
    read(),
    fetchMoneyExchanges(supabase, clubId, range.from, range.to),
    fetchReserveMoves(supabase, clubId, range.from, range.to),
  ]);
  return buildMoneyReport(rows.cash, rows.expenses, rows.debtPayments, rows.barSales, rows.stockPurchases, exchanges, reserveMoves);
}

/**
 * Reports' new read, as `loadReport` does it: the use case, then the authors named (debt payments' too).
 * Without the debts written, which Reports reads since D8 (their own tests below): the rows of the move.
 */
async function newReportsRows(db: SupabaseClient) {
  const { ledgers: { source, debts, ...rows }, report } = await withMoneyReportAuthors(db, CLUB, RANGE, await loadMoneyReport(db, CLUB, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: false }));
  expect(debts).toEqual([]);
  return { source, rows: { ...rows, debts }, report };
}

/** Reports' summary report before the repository (`buildFilteredMoneyReport` with 'all'). */
const oldReportsReport = (rows: Awaited<ReturnType<typeof oldReportsRows>>) => buildFilteredMoneyReport(
  rows.cash, rows.expenses, rows.debtPayments, 'all', rows.barSales, rows.stockPurchases, rows.exchanges, rows.reserveMoves,
  collectedPaidBarPurchases(rows.collectedMoves, rows.expenses),
);

describe('golden: the period-ledger repository returns what Reports and the assistant read before', () => {
  for (const path of ['snapshot', 'tables'] as const) {
    const snapshot = path === 'snapshot' ? undefined : { data: null, error: MISSING_SNAPSHOT };

    it(`Reports' rows and report on the ${path} path`, async () => {
      const oracleDb = fakeDb({ snapshot });
      const oracleRows = await oldReportsRows(oracleDb.db, CLUB, RANGE);
      const oracle = { ...oracleRows, debtPayments: await withDebtPaymentCreators(oracleDb.db, CLUB, RANGE.from, RANGE.to, oracleRows.debtPayments) };
      const freshDb = fakeDb({ snapshot });
      const fresh = await newReportsRows(freshDb.db);
      expect(fresh.source).toBe(path);
      expect(fresh.rows).toEqual({ ...oracle, debts: [] });
      expect(fresh.report).toEqual(oldReportsReport(oracle));
      // The same reads, in the same number, as before.
      expect(freshDb.reads.map((read) => read.table).sort()).toEqual(oracleDb.reads.map((read) => read.table).sort());
      expect(freshDb.rpc.mock.calls.map(([name]) => name).sort()).toEqual(oracleDb.rpc.mock.calls.map(([name]) => name).sort());
    });

    it(`the till's balance on the ${path} path`, async () => {
      const span = { from: '2026-11-01', to: '2026-11-20' };
      const oracleDb = fakeDb({ snapshot });
      const oracle = await oldTillBalance(oracleDb.db, CLUB, span);
      // As ReportsPage reads it: no marks or dollars, and no table read before the snapshot.
      const freshDb = fakeDb({ snapshot });
      const fresh = await loadTillBalance(freshDb.db, CLUB, span);
      expect(fresh).toEqual(oracle);
      if (path === 'snapshot') expect(fresh).not.toBeNull();
      expect(freshDb.reads.map((read) => read.table).sort()).toEqual(oracleDb.reads.map((read) => read.table).sort());
      expect(freshDb.rpc.mock.calls.map(([name]) => name).sort()).toEqual(oracleDb.rpc.mock.calls.map(([name]) => name).sort());
    });

    it(`the report without dollar amounts or collected marks on the ${path} path (the assistant's read before D4)`, async () => {
      const oracle = await oldAssistantReport(fakeDb({ snapshot }).db, CLUB, RANGE);
      const { report } = await loadMoneyReport(fakeDb({ snapshot }).db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
      expect(report).toEqual(oracle);
    });
  }

  it('the two options change only the dollars held and the day collected money paid (why D4 gave the assistant both)', async () => {
    const reports = buildPeriodMoneyReport((await newReportsRows(fakeDb().db)).rows);
    const { report: assistant } = await loadMoneyReport(fakeDb().db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
    // The dollar expense is a 'usd' expense either way: it takes no sums from a method on either surface.
    expect(reports.gameClubLeft).toBe(assistant.gameClubLeft);
    expect(reports.paymentMethods).toEqual(assistant.paymentMethods);
    // Only Reports gives it its 20 dollars, so only Reports takes them off the dollars held.
    expect(assistant.usd - reports.usd).toBe(20);
    // What collected money paid left the day's till in the assistant's day figures only.
    const day = (report: typeof reports) => report.days.find((row) => row.date === '2026-11-06')!;
    expect(day(reports).terminal - day(assistant).terminal).toBe(70_000);
    const otherDays = (report: typeof reports) => report.days.filter((row) => row.date !== '2026-11-06').map((row) => ({ ...row, activities: [] }));
    expect(otherDays(reports)).toEqual(otherDays(assistant));
  });
});

describe('fetchMoneyReportRows', () => {
  it('asks the snapshot, exchanges, reserve moves, dollars and collected moves for the club and period', async () => {
    const db = fakeDb();
    await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: false });
    expect(db.rpc).toHaveBeenCalledWith('get_money_report_snapshot', { p_club_id: CLUB, p_range_from: RANGE.from, p_range_to: RANGE.to });
    expect(db.rpc).toHaveBeenCalledWith('get_reserve_moves', { p_club_id: CLUB, p_from: RANGE.from, p_to: RANGE.to });
    // Collected money starts each month at zero: from the 1st of the range's month.
    expect(db.rpc).toHaveBeenCalledWith('get_collected_money_moves', { p_club_id: CLUB, p_from: '2026-11-01', p_to: RANGE.to });
    for (const read of db.reads) expect(read.calls).toContainEqual(['eq', ['club_id', CLUB]]);
    // No table but exchanges and dollar expenses is read while the snapshot answers.
    expect(db.reads.map((read) => read.table).sort()).toEqual(['expenses', 'money_exchanges']);
  });

  it('reads the debts written within the club and period when asked, on either path (D8)', async () => {
    for (const snapshot of [undefined, { data: null, error: MISSING_SNAPSHOT }]) {
      const db = fakeDb({ snapshot });
      const rows = await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: true });
      expect(rows.debts).toEqual(debtRows);
      const [calls, ...again] = db.readsOf('new_debts');
      expect(again).toEqual([]);
      expect(calls).toEqual(expect.arrayContaining([
        ['select', ['id,date,amount']],
        ['eq', ['club_id', CLUB]],
        ['gte', ['date', RANGE.from]],
        ['lte', ['date', RANGE.to]],
      ]));
      // Paged in a stable order.
      expect(calls.filter(([method]) => method === 'order').length).toBe(2);
    }
  });

  it("gives each day the debts written that day and its income, and a debt-only day a day of its own; no period figure moves (D8)", async () => {
    const without = (await loadMoneyReport(fakeDb().db, CLUB, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: false })).report;
    const { ledgers, report } = await loadMoneyReport(fakeDb().db, CLUB, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: true });
    expect(ledgers.debts).toEqual(debtRows);
    expect({ ...report, days: [] }).toEqual({ ...without, days: [] });
    const day = (date: string) => report.days.find((row) => row.date === date)!;
    // 3 November: 1 350 000 taken in and an 80 000 debt written.
    expect(day('2026-11-03')).toMatchObject({ received: 1_350_000, debtsWritten: 80_000, income: 1_430_000 });
    // 9 November: the 150 000 paid back is money in, not income.
    expect(day('2026-11-09')).toMatchObject({ received: 150_000, debtsWritten: 0, income: 0 });
    // 13 November: only the 300 000 debt; nothing else moved that day.
    expect(day('2026-11-13')).toMatchObject({ received: 0, debtsWritten: 300_000, income: 300_000, total: 0, cash: 0, activities: [] });
    // Every other figure of every other day is as before.
    const withoutEarned = (row: typeof report.days[number]) => ({ ...row, income: 0, debtsWritten: 0 });
    expect(report.days.filter((row) => row.date !== '2026-11-13').map(withoutEarned)).toEqual(without.days.map(withoutEarned));
  });

  it('reads neither dollars nor collected moves when asked for neither', async () => {
    const db = fakeDb();
    const rows = await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
    expect(db.rpc).not.toHaveBeenCalledWith('get_collected_money_moves', expect.anything());
    expect(db.reads.map((read) => read.table)).toEqual(['money_exchanges']);
    expect(rows.collectedMoves).toEqual([]);
    expect(rows.expenses.some((row) => row.paid_from_collected)).toBe(false);
  });

  it('reads each table once within the club and period on a database without the snapshot', async () => {
    const db = fakeDb({ snapshot: { data: null, error: MISSING_SNAPSHOT } });
    const rows = await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
    expect(rows.source).toBe('tables');
    for (const table of ['daily_cash_entries', 'expenses', 'debt_payments', 'daily_stock_counts', 'stock_purchases']) {
      const [calls] = db.readsOf(table);
      expect(calls).toContainEqual(['eq', ['club_id', CLUB]]);
      expect(calls).toContainEqual(['gte', ['date', RANGE.from]]);
      expect(calls).toContainEqual(['lte', ['date', RANGE.to]]);
      // A stable order is what makes fetchAllRows paging safe.
      expect(calls.filter(([method]) => method === 'order').length).toBe(2);
    }
  });

  it('reads expenses without the reserve flag before migration 136', async () => {
    const db = fakeDb({ snapshot: { data: null, error: MISSING_SNAPSHOT }, reserveColumn: false });
    const rows = await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
    expect(db.readsOf('expenses')).toHaveLength(2);
    expect(rows.expenses).toHaveLength(expenseRows.length);
    expect(rows.expenses.every((row) => row.paid_from_reserve === undefined)).toBe(true);
  });

  it('with tablesFallback false, gives null on a database without the snapshot and reads no ledger table', async () => {
    const db = fakeDb({ snapshot: { data: null, error: MISSING_SNAPSHOT } });
    expect(await fetchMoneyReportRows(db.db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false, tablesFallback: false })).toBeNull();
    expect(db.reads.map((read) => read.table)).toEqual(['money_exchanges']);
    const answered = await fetchMoneyReportRows(fakeDb().db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false, tablesFallback: false });
    expect(answered?.source).toBe('snapshot');
  });

  it('throws a refusal or a failed read instead of falling back', async () => {
    const refused = { code: 'P0001', message: 'Not authorized for this club report.' };
    await expect(fetchMoneyReportRows(fakeDb({ snapshot: { data: null, error: refused } }).db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false }))
      .rejects.toEqual(refused);
  });

  it('gives an empty part for one the snapshot leaves out', async () => {
    const rows = await fetchMoneyReportRows(fakeDb({ snapshot: { data: { cash: cashRows }, error: null } }).db, CLUB, RANGE, { dollarAmounts: false, collectedPaid: false, debtsWritten: false });
    expect(rows).toMatchObject({ cash: cashRows, expenses: [], debtPayments: [], barSales: [], stockPurchases: [] });
  });
});

describe('withMoneyReportCreatorNames', () => {
  it('names only rows not named yet, in one profiles read', async () => {
    const db = fakeDb();
    const named = await withMoneyReportCreatorNames(db.db, {
      cash: [{ ...cashRows[0], creator_name: 'Kept' }],
      expenses: [{ ...expenseRows[0], created_by: null }],
      exchanges: [exchangeRows[1] as MoneyExchangeRow],
    });
    expect(named.cash[0].creator_name).toBe('Kept');
    expect(named.expenses[0].creator_name).toBeNull();
    expect(named.exchanges[0].creator_name).toBe('Admin Name');
    expect(db.readsOf('profiles')).toHaveLength(1);
  });
});
