import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { isMissingDatabaseColumn, isMissingDatabaseFunction, isMissingDatabaseTable } from '@/lib/supabase/errors';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import type { InvestmentRow, OwnerProfitSnapshotPayload } from '@/lib/calculations/ownerProfitSnapshot';
import type { OwnerProfitBalanceRows, OwnerProfitLedgerRows } from '@/lib/calculations/ownerProfitView';
import type { StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import type { ReservePaidExpense } from '@/lib/calculations/ownerReserve';
import type { StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import {
  readReserveLedgerRows,
  reserveLedgersFromRows,
  type ReserveLedgerRows,
  type ReserveLedgers,
} from './reserve';
import type { DollarExpense } from '@/lib/supabase/moneyExchanges';
import type {
  DailyCashRow,
  DebtPaymentValueRow,
  ExpenseRow,
  StockCountRow,
} from '@/lib/calculations/dashboardMetrics';
import type { OwnerProfitCarryover, OwnerReserveEntry, OwnerReserveWithdrawal, OwnerWithdrawal, OwnerWithdrawalPaymentMethod } from '@/types';

/**
 * The owner profit repository (docs/plans/unified-repositories-use-cases.md,
 * slice 5a): the only reader of what Owner Profit's figures are
 * computed from. `fetchOwnerProfitLedgers` reads every month's balances
 * (the bundle RPC `get_owner_money_bundle`, falling back to the snapshot RPCs
 * and the raw ledgers on an older database), the carryovers, investments and
 * the reserve's ledgers (shaped by the reserve repository); the use case
 * (`src/lib/usecases/ownerProfit.ts`) turns them into `OwnerMoneyData`.
 * `fetchStockWriteOffRows` reads the month's bar write-offs Owner Profit lists;
 * `fetchMonthOwnerWithdrawals` the month's withdrawals the Telegram report sums.
 * The caller passes the client (browser, cookie server or service role).
 */
export type OwnerProfitDb = SupabaseClient;

interface WithdrawalMethodRow {
  id: string;
  payment_method: OwnerWithdrawalPaymentMethod;
}

/** What the use case builds `OwnerMoneyData` from. */
export interface OwnerProfitLedgers {
  /** The month balances' source: the snapshot RPC's payload, or the raw ledgers on a database before 050. */
  balances: OwnerProfitBalanceRows;
  /**
   * Each withdrawal's payment method by id, read apart from a 050 snapshot
   * (before migration 076); null when the snapshot's rows carry it.
   */
  withdrawalMethods: ReadonlyMap<string, OwnerWithdrawalPaymentMethod> | null;
  /** Carryovers (071), amounts as numbers; empty before 071. */
  carryovers: OwnerProfitCarryover[];
  /** `investments` expenses; empty for a viewer who cannot read expenses. */
  investments: InvestmentRow[];
  /** The reserve's ledgers, read and shaped by the reserve repository. */
  reserve: ReserveLedgers;
  /** Migration 071 is applied: unwithdrawn profit can be moved to the next month. */
  carryoversSupported: boolean;
  /** Migration 066 is applied: Game Club withdrawals record a payment method. */
  methodsSupported: boolean;
}

type RowsResult<T> = { data: T[] | null; error: { code?: string; message: string } | null };
type SnapshotResult = { data: unknown; error: { code?: string; message: string } | null };
type OwnerMoneyReads = [
  SnapshotResult,
  RowsResult<OwnerProfitCarryover>,
  RowsResult<InvestmentRow>,
  ReserveLedgerRows,
];

interface OwnerMoneyBundle {
  snapshot: unknown;
  carryovers: OwnerProfitCarryover[];
  investments: InvestmentRow[];
  exchanges: MoneyExchangeRow[];
  dollarExpenses: DollarExpense[];
  reserveEntries: OwnerReserveEntry[];
  reserveExpenses: ReservePaidExpense[];
  /** Added by migration 218; absent from an older bundle. */
  reserveWithdrawals?: OwnerReserveWithdrawal[];
}

/** What a withdrawal read returns before migration 218: the column is not there. */
const POOL_WITHDRAWALS_MISSING = { code: '42703', message: 'column owner_withdrawals.taken_on does not exist' };

/**
 * The owner money reads as one `get_owner_money_bundle` call (migration 150),
 * shaped like the separate reads it replaces. Null when the bundle is not
 * usable, whatever the reason: the caller then makes the separate reads.
 */
async function readOwnerMoneyBundle(
  supabase: OwnerProfitDb,
  args: { p_club_id: string; p_through_date: string },
): Promise<OwnerMoneyReads | null> {
  const { data, error } = await supabase.rpc('get_owner_money_bundle', args);
  const bundle = data as Partial<OwnerMoneyBundle> | null;
  if (error || !bundle || typeof bundle !== 'object' || !bundle.snapshot) return null;
  const rows = <T,>(value: T[] | undefined): RowsResult<T> => ({ data: value ?? [], error: null });
  return [
    { data: bundle.snapshot, error: null },
    rows(bundle.carryovers),
    rows(bundle.investments),
    [
      bundle.exchanges ?? [],
      bundle.dollarExpenses ?? [],
      rows(bundle.reserveEntries),
      rows(bundle.reserveExpenses),
      bundle.reserveWithdrawals === undefined ? { data: null, error: POOL_WITHDRAWALS_MISSING } : rows(bundle.reserveWithdrawals),
    ] as OwnerMoneyReads[3],
  ];
}

/**
 * Reads every month's owner profit balances, withdrawals and carryovers for one
 * club through `businessToday`. Uses the owner money bundle (150) and falls
 * back to the snapshot RPCs and the raw ledgers while a migration is being
 * deployed. A superseded load (`isCurrent` false) stops early and returns null.
 */
export async function fetchOwnerProfitLedgers(
  supabase: OwnerProfitDb,
  clubId: string,
  businessToday: string,
  isCurrent: () => boolean = () => true,
): Promise<OwnerProfitLedgers | null> {
  const currentMonth = businessToday.slice(0, 7);

  const snapshotArgs = { p_club_id: clubId, p_through_date: businessToday };
  // Migration 150: everything below in one request. Any failure of the bundle
  // (not deployed yet, or one of its reads refused) falls back to the separate
  // reads, which decide for themselves what the page can do without.
  const bundle = await readOwnerMoneyBundle(supabase, snapshotArgs);
  if (!isCurrent()) return null;
  const [snapshotWithMethods, carryoverRes, investmentRes, reserveLedgers] = bundle ?? await Promise.all([
    // Migration 076: the snapshot's withdrawal rows carry their payment method.
    supabase.rpc('get_owner_profit_snapshot_with_methods', snapshotArgs),
    fetchAllRows<OwnerProfitCarryover>(() => supabase
      .from('owner_profit_carryovers')
      .select('id,club_id,from_month,to_month,source,payment_method,amount,comment,created_by,created_at')
      .eq('club_id', clubId)
      .lte('from_month', `${currentMonth}-01`)
      .order('id')),
    fetchAllRows<InvestmentRow>(() => supabase
      .from('expenses')
      .select('date,amount,payment_source')
      .eq('club_id', clubId)
      .eq('category', 'investments')
      .lte('date', businessToday)
      .order('id')),
    readReserveLedgerRows(supabase, clubId, businessToday),
  ]);

  // A superseded load stops early; useClubQuery discards whatever it returns.
  if (!isCurrent()) return null;

  // Before migration 076, read the 050 snapshot and the withdrawal methods separately.
  const snapshotHasMethods = !isMissingDatabaseFunction(snapshotWithMethods.error, 'get_owner_profit_snapshot_with_methods');
  const [snapshotResult, methodRes] = snapshotHasMethods
    ? [snapshotWithMethods, null]
    : await Promise.all([
      supabase.rpc('get_owner_profit_snapshot', snapshotArgs),
      fetchAllRows<WithdrawalMethodRow>(() => supabase
        .from('owner_withdrawals')
        .select('id,payment_method')
        .eq('club_id', clubId)
        .not('payment_method', 'is', null)
        .order('id')),
    ]);
  if (!isCurrent()) return null;

  // Before migration 071 there is nothing to carry: balances stay per month.
  const carryoversMissing = isMissingDatabaseTable(carryoverRes.error as { code?: string; message?: string } | null, 'owner_profit_carryovers');
  if (carryoverRes.error && !carryoversMissing) throw new Error(carryoverRes.error.message);
  const carryovers = (carryoverRes.data ?? []).map((row) => ({ ...row, amount: Number(row.amount) }));
  const reserve = reserveLedgersFromRows(clubId, reserveLedgers);

  // Before migration 066 there is no payment_method column: keep every
  // withdrawal unassigned and record new ones by source only.
  const methodsMissing = isMissingDatabaseColumn(methodRes?.error as { code?: string; message?: string } | null, 'payment_method');
  if (methodRes?.error && !methodsMissing) throw new Error(methodRes.error.message);
  const withdrawalMethods = methodRes
    ? new Map((methodRes.data ?? []).map((row) => [row.id, row.payment_method]))
    : null;
  // Investments are context for the history, not balances: a failed read hides them instead of the page.
  const investments = investmentRes.error ? [] : (investmentRes.data ?? []);
  const common = {
    withdrawalMethods,
    carryovers,
    investments,
    reserve,
    carryoversSupported: !carryoversMissing,
    methodsSupported: !methodsMissing,
  };

  if (!snapshotResult.error && (snapshotResult.data as { paymentMethodBalancesByMonth?: unknown } | null)?.paymentMethodBalancesByMonth) {
    return { balances: { kind: 'snapshot', payload: snapshotResult.data as OwnerProfitSnapshotPayload }, ...common };
  }

  if (snapshotResult.error && (snapshotHasMethods || !isMissingDatabaseFunction(snapshotResult.error, 'get_owner_profit_snapshot'))) {
    throw new Error(snapshotResult.error.message);
  }

  // Compatibility fallback while the application and migration are deployed separately.
  const [cashRes, stockRes, purchaseRes, expenseRes, debtPaymentRes, withdrawalRes] = await Promise.all([
    fetchAllRows<DailyCashRow>(() => supabase
      .from('daily_cash_entries')
      .select('date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind')
      .eq('club_id', clubId)
      .lte('date', businessToday)
      .order('id')),
    fetchAllRows<StockCountRow>(() => supabase
      .from('daily_stock_counts')
      .select('date,bar_income,bar_profit,bar_cost,sold_quantity')
      .eq('club_id', clubId)
      .lte('date', businessToday)
      .order('id')),
    fetchAllRows<StockPurchaseCostRow>(() => supabase
      .from('stock_purchases')
      .select('date,quantity,cost_price')
      .eq('club_id', clubId)
      .lte('date', businessToday)
      .order('id')),
    fetchAllRows<ExpenseRow>(() => supabase
      .from('expenses')
      .select('id,date,amount,category,payment_method,payment_source,comment,created_at')
      .eq('club_id', clubId)
      .lte('date', businessToday)
      .order('id')),
    fetchAllRows<DebtPaymentValueRow>(() => supabase
      .from('debt_payments')
      .select('date,amount,payment_method')
      .eq('club_id', clubId)
      .lte('date', businessToday)
      .order('id')),
    fetchAllRows<OwnerWithdrawal>(() => supabase
      .from('owner_withdrawals')
      .select('id,club_id,period_month,source,amount,comment,created_by,created_at,updated_at')
      .eq('club_id', clubId)
      .in('source', ['game_club', 'bar'])
      .lte('period_month', `${currentMonth}-01`)
      .order('period_month', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id')),
  ]);
  const firstError = [
    cashRes.error,
    stockRes.error,
    purchaseRes.error,
    expenseRes.error,
    debtPaymentRes.error,
    withdrawalRes.error,
  ].find(Boolean);
  if (firstError) throw new Error(firstError.message);

  const rows: OwnerProfitLedgerRows = {
    cashRows: cashRes.data ?? [],
    stockRows: stockRes.data ?? [],
    purchaseRows: purchaseRes.data ?? [],
    expenseRows: expenseRes.data ?? [],
    debtPaymentRows: debtPaymentRes.data ?? [],
    withdrawalRows: withdrawalRes.data ?? [],
  };
  return { balances: { kind: 'ledgers', rows }, ...common };
}

/**
 * The bar write-offs of `range` Owner Profit lists (OWN-R17): the month's
 * closing counts with a negative adjustment, newest first, with the product's
 * name. Owner-only by the page; throws on a failed read.
 */
export async function fetchStockWriteOffRows(
  supabase: OwnerProfitDb,
  clubId: string,
  { from, to }: { from: string; to: string },
): Promise<StockWriteOffCountRow[] | null> {
  // With each row's charge credit (228): what shortages charged to staff took off bar cost.
  const read = (columns: string) => fetchAllRows<StockWriteOffCountRow>(() => supabase
    .from('daily_stock_counts')
    .select(columns)
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .lt('adjustment_quantity', 0)
    .order('date', { ascending: false })
    .order('product_id', { ascending: true })
    .returns<StockWriteOffCountRow[]>());
  const withCredit = await read('date,product_id,adjustment_quantity,adjustment_reason,cost_price,charge_credit,products(name)');
  const { data, error } = isMissingDatabaseColumn(withCredit.error, 'charge_credit')
    ? await read('date,product_id,adjustment_quantity,adjustment_reason,cost_price,products(name)')
    : withCredit;
  if (error) throw error;
  return data;
}

/** An owner withdrawal of a month as the Telegram report reads it (TG-R27, TG-R58). */
export interface MonthOwnerWithdrawalRow {
  id: string;
  period_month: string;
  source: string;
  amount: number | string;
}

/**
 * Every owner withdrawal whose `period_month` is `monthStart` (month profit,
 * collected money and the reserve alike), in id order, read page by page.
 * Gives the read's `{ data, error }` as it came, so the Telegram report decides
 * itself what a failure means (it leaves the lines out and still sends).
 */
export function fetchMonthOwnerWithdrawals(
  supabase: OwnerProfitDb,
  clubId: string,
  monthStart: string,
) {
  return fetchAllRows<MonthOwnerWithdrawalRow>(() => supabase
    .from('owner_withdrawals')
    .select('id,period_month,source,amount')
    .eq('club_id', clubId)
    .eq('period_month', monthStart)
    .order('id', { ascending: true }));
}
