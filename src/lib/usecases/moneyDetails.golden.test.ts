import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildBarMoneyDetailRows,
  buildGameClubMoneyDetailRows,
  type MoneyDetailCashRow,
  type MoneyDetailDebtPaymentRow,
  type MoneyDetailExpenseRow,
  type MoneyDetailPaymentMethod,
  type MoneyDetailPurchaseRow,
  type MoneyDetailStockRow,
} from '@/lib/calculations/moneyDetails';
import { fetchFinanceReportSnapshot } from '@/lib/supabase/financeReportSnapshot';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { loadBarMoneyDetails, loadGameClubMoneyDetails } from './moneyDetails';
import { standIn, type Failure, type Read, type Row } from './__tests__/loggingSupabase';

// Shortages repaid from salary came after the oracle: none here, so its reads stay the oracle's
// (the read is `fetchShortageSalaryRows`'s own test; the figures, agreement.test.ts).
vi.mock('@/lib/supabase/shortageCharges', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/shortageCharges')>(),
  fetchShortageSalaryRows: async () => [],
}));

/**
 * Golden test for the money-details reads moving into a repository and a use
 * case (docs/plans/unified-repositories-use-cases.md, slice 3c). The oracle
 * is each page's `loadRows` at HEAD 67e2790d, copied verbatim below (with the
 * `inRangeQuery` helper it imported from `components/money-details/MoneyDetailsPage.tsx`):
 * `GameClubMoneyDetailsPage.tsx` and `BarMoneyDetailsPage.tsx`. On 200
 * generated periods (the snapshot RPC present, missing or failing, a failing
 * table, reserve moves missing or failing) the new code sends the same reads
 * in the same order with the same arguments and gives the same rows, or fails
 * with the same error.
 */

// ---- Oracle: the pages at HEAD 67e2790d, verbatim ---------------------------------------------

function inRangeQuery<T extends { gte: (column: string, value: string) => T; lte: (column: string, value: string) => T }>(
  query: T,
  from: string,
  to: string,
): T {
  return query.gte('date', from).lte('date', to);
}

function oldGameClubLoadRows(createClient: () => SupabaseClient, enabledPaymentMethods: MoneyDetailPaymentMethod[]) {
  return async (clubId: string, from: string, to: string) => {
    const supabase = createClient();
    const [snapshotResult, reserveMoves] = await Promise.all([
      fetchFinanceReportSnapshot(supabase, clubId, from, to, ['cash', 'debt_payments', 'expenses']),
      // Money put into the owner reserve leaves the side's money (156).
      fetchReserveMoves(supabase, clubId, from, to),
    ]);
    if (snapshotResult.error) throw new Error(snapshotResult.error.message);

    if (snapshotResult.data) {
      return buildGameClubMoneyDetailRows(
        snapshotResult.data.cashRows,
        snapshotResult.data.debtPaymentRows,
        snapshotResult.data.expenseRows,
        enabledPaymentMethods,
        reserveMoves,
      );
    }

    // Compatibility path while migration 049 is being deployed.
    const [cashRes, debtRes, expenseRes] = await Promise.all([
      fetchAllRows<MoneyDetailCashRow>(() => inRangeQuery(
        supabase.from('daily_cash_entries').select('date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
      fetchAllRows<MoneyDetailDebtPaymentRow>(() => inRangeQuery(
        supabase.from('debt_payments').select('date,amount').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
      fetchAllRows<MoneyDetailExpenseRow>(() => inRangeQuery(
        supabase.from('expenses').select('date,amount,category,payment_source,comment').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
    ]);
    const firstError = [cashRes.error, debtRes.error, expenseRes.error].find(Boolean);
    if (firstError) throw new Error(firstError.message);
    return buildGameClubMoneyDetailRows(cashRes.data ?? [], debtRes.data ?? [], expenseRes.data ?? [], enabledPaymentMethods, reserveMoves);
  };
}

interface FallbackPurchaseRow extends Omit<MoneyDetailPurchaseRow, 'product_name'> {
  products?: { name: string } | { name: string }[] | null;
}

function oldBarLoadRows(createClient: () => SupabaseClient) {
  return async (clubId: string, from: string, to: string) => {
    const supabase = createClient();
    const [snapshotResult, reserveMoves] = await Promise.all([
      fetchFinanceReportSnapshot(supabase, clubId, from, to, ['stock_totals', 'purchases', 'expenses']),
      // Money put into the owner reserve leaves the side's money (156).
      fetchReserveMoves(supabase, clubId, from, to),
    ]);
    if (snapshotResult.error) throw new Error(snapshotResult.error.message);

    if (snapshotResult.data) {
      return buildBarMoneyDetailRows(
        snapshotResult.data.stockTotalRows,
        snapshotResult.data.purchaseRows,
        snapshotResult.data.expenseRows,
        reserveMoves,
      );
    }

    // Compatibility path while migration 049 is being deployed. Reserve moves
    // come from their own RPC (empty before 156), so they apply here too.
    const [stockRes, purchaseRes, expenseRes] = await Promise.all([
      fetchAllRows<MoneyDetailStockRow>(() => inRangeQuery(
        // The fallback also reads bar_cost since the bar bridge (MD-R24) needs the profit; the rows are unchanged.
        supabase.from('daily_stock_counts').select('date,bar_income,bar_cost').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
      fetchAllRows<FallbackPurchaseRow>(() => inRangeQuery(
        supabase.from('stock_purchases').select('date,quantity,cost_price,comment,products(name)').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
      fetchAllRows<MoneyDetailExpenseRow>(() => inRangeQuery(
        supabase.from('expenses').select('date,amount,category,payment_source,comment').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
        from,
        to,
      )),
    ]);
    const firstError = [stockRes.error, purchaseRes.error, expenseRes.error].find(Boolean);
    if (firstError) throw new Error(firstError.message);
    return buildBarMoneyDetailRows(
      stockRes.data ?? [],
      (purchaseRes.data ?? []).map(({ products, ...row }) => ({
        ...row,
        product_name: (Array.isArray(products) ? products[0] : products)?.name ?? null,
      })),
      expenseRes.data ?? [],
      reserveMoves,
    );
  };
}

// ---- Generated periods -------------------------------------------------------------------------

const CLUB = 'club-1';
const OTHER = 'club-2';

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

type SnapshotMode = 'ok' | 'missing' | 'failing';

interface Period {
  from: string;
  to: string;
  tables: Record<string, Row[]>;
  snapshot: Record<string, unknown>;
  snapshotMode: SnapshotMode;
  reserveMoves: Row[];
  reserveMode: 'ok' | 'missing' | 'failing';
  failingTable: string | null;
}

function generate(seed: number): Period {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const day = () => `2026-11-${String(1 + Math.floor(next() * 30)).padStart(2, '0')}`;
  const amount = () => Math.round(next() * 400) * 1000;
  const count = () => Math.floor(next() * 8);
  const rows = (make: (index: number) => Row) => Array.from({ length: count() }, (_, index) => make(index));
  const club = () => (next() < 0.9 ? CLUB : OTHER);
  const cash = rows((i) => ({ id: `c${i}`, club_id: club(), date: day(), cash_income: amount(), terminal_income: amount(), card_income: amount(), playstation_income: amount() }));
  const debtPayments = rows((i) => ({ id: `p${i}`, club_id: club(), date: day(), amount: amount() }));
  const expenses = rows((i) => ({
    id: `e${i}`,
    club_id: club(),
    date: day(),
    amount: amount(),
    category: pick(['rent', 'salary', 'supplies', 'other']),
    payment_source: pick(['game_club', 'bar', null]),
    comment: pick([null, 'note']),
  }));
  const stock = rows((i) => ({ id: `s${i}`, club_id: club(), date: day(), bar_income: amount() }));
  const purchases = rows((i) => ({
    id: `b${i}`,
    club_id: club(),
    date: day(),
    quantity: 1 + Math.floor(next() * 20),
    cost_price: amount() / 100,
    comment: pick([null, 'restock']),
    products: pick([{ name: 'Cola' }, [{ name: 'Chips' }], null]),
  }));
  const [a, b] = [day(), day()].sort();
  return {
    from: a,
    to: b,
    tables: { daily_cash_entries: cash, debt_payments: debtPayments, expenses, daily_stock_counts: stock, stock_purchases: purchases },
    snapshot: {
      cashRows: cash,
      debtPaymentRows: debtPayments,
      expenseRows: expenses,
      stockTotalRows: stock,
      purchaseRows: purchases.map(({ products, ...row }) => ({ ...row, product_name: (products as { name?: string } | null)?.name ?? null })),
    },
    snapshotMode: pick(['ok', 'ok', 'missing', 'missing', 'failing'] as const),
    reserveMoves: rows(() => ({ date: day(), source: pick(['game_club', 'bar']), method: pick(['cash', 'terminal', null]), amount: amount() })),
    reserveMode: pick(['ok', 'ok', 'ok', 'missing', 'failing'] as const),
    failingTable: next() < 0.2 ? pick(['daily_cash_entries', 'debt_payments', 'expenses', 'daily_stock_counts', 'stock_purchases']) : null,
  };
}

/** The logging stand-in, with the two RPCs answered from the period. */
async function runOn(period: Period, read: (db: SupabaseClient) => Promise<unknown>) {
  const log: Read[] = [];
  const fail = (entry: Read): Failure => (entry.kind === 'from' && entry.name === period.failingTable ? { message: `${entry.name} unreadable` } : null);
  const tables = standIn(period.tables, {}, log, fail);
  const db = {
    from: tables.from.bind(tables),
    rpc: (name: string, args: unknown) => {
      log.push({ kind: 'rpc', name, calls: [['args', [args]]] });
      if (name === 'get_finance_report_snapshot') {
        if (period.snapshotMode === 'missing') return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'missing' } });
        if (period.snapshotMode === 'failing') return Promise.resolve({ data: null, error: { code: '57014', message: 'snapshot timed out' } });
        return Promise.resolve({ data: period.snapshot, error: null });
      }
      if (period.reserveMode === 'missing') return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'missing' } });
      if (period.reserveMode === 'failing') return Promise.resolve({ data: null, error: { code: '57014', message: 'reserve moves timed out' } });
      return Promise.resolve({ data: period.reserveMoves, error: null });
    },
  } as unknown as SupabaseClient;
  let outcome: { ok: unknown } | { threw: unknown };
  try {
    outcome = { ok: await read(db) };
  } catch (error) {
    outcome = { threw: error instanceof Error ? error.message : error };
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { log: JSON.parse(JSON.stringify(log)) as Read[], outcome };
}

const METHOD_SETS: MoneyDetailPaymentMethod[][] = [['cash', 'terminal', 'card'], ['cash'], ['card', 'cash']];

describe('money details golden test: the use cases read and build what the pages did', () => {
  it('Game Club money details on 200 generated periods', async () => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 200; seed += 1) {
      const period = generate(seed);
      const methods = METHOD_SETS[seed % METHOD_SETS.length];
      const old = await runOn(period, (db) => oldGameClubLoadRows(() => db, methods)(CLUB, period.from, period.to));
      const next = await runOn(period, (db) => loadGameClubMoneyDetails(db, CLUB, period.from, period.to, methods));
      expect(next, `seed ${seed}`).toEqual(old);
      outcomes.add('ok' in old.outcome ? `ok:${period.snapshotMode}` : 'threw');
    }
    expect([...outcomes].sort()).toEqual(['ok:missing', 'ok:ok', 'threw']);
  });

  it('Bar money details on 200 generated periods', async () => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 200; seed += 1) {
      const period = generate(seed);
      const old = await runOn(period, (db) => oldBarLoadRows(() => db)(CLUB, period.from, period.to));
      // The rows; the headline's range totals (MD-R08) are new since the oracle and pinned in agreement.test.ts.
      const next = await runOn(period, async (db) => (await loadBarMoneyDetails(db, CLUB, period.from, period.to)).rows);
      expect(next, `seed ${seed}`).toEqual(old);
      outcomes.add('ok' in old.outcome ? `ok:${period.snapshotMode}` : 'threw');
    }
    expect([...outcomes].sort()).toEqual(['ok:missing', 'ok:ok', 'threw']);
  });
});
