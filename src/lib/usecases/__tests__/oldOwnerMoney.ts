/**
 * The oracle of the owner profit golden test (ownerProfit.golden.test.ts):
 * `fetchOwnerMoney` from src/lib/supabase/ownerMoney.ts at HEAD 20db3f8 (13
 * December 2026), copied verbatim (only its relative imports point at the same
 * modules by alias). `loadOwnerProfit` must read the same rows in the same way
 * and give the same value, to the last bit. Test-only: nothing in the app
 * imports it. It reads the reserve through the reserve repository, so since
 * decision D5 (14 December 2026) a failed dollar-expense or reserve-purchase
 * read rejects here too, as it does in `loadOwnerProfit`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { isMissingDatabaseColumn, isMissingDatabaseFunction, isMissingDatabaseTable } from '@/lib/supabase/errors';
import { withExchangesByMonth, type MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import {
  calculateAvailableMoneyByMonth,
  type AvailableMoneyByMonth,
} from '@/lib/calculations/availableMoney';
import {
  applyOwnerProfitCarryovers,
  buildOwnerProfitSnapshot,
  gameClubMoneyLeftByPaymentMethodByMonth,
  type InvestmentRow,
  type OwnerProfitSnapshotPayload,
} from '@/lib/calculations/ownerProfitSnapshot';
import type { StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import { applyOwnerReserve, type ReservePaidExpense } from '@/lib/calculations/ownerReserve';
import {
  EMPTY_RESERVE_LEDGERS,
  readReserveLedgerRows,
  reserveLedgersFromRows,
  type ReserveLedgerRows,
  type ReserveLedgers,
} from '@/lib/repositories/reserve';
import type { DollarExpense } from '@/lib/supabase/moneyExchanges';
import type {
  DailyCashRow,
  DebtPaymentValueRow,
  ExpenseRow,
  MoneyLeftByPaymentMethod,
  StockCountRow,
} from '@/lib/calculations/dashboardMetrics';
import type { OwnerProfitCarryover, OwnerReserveEntry, OwnerReserveWithdrawal, OwnerWithdrawal, OwnerWithdrawalPaymentMethod } from '@/types';

interface WithdrawalMethodRow {
  id: string;
  payment_method: OwnerWithdrawalPaymentMethod;
}

/**
 * Every month's owner profit, and the reserve's ledgers (`ReserveLedgers`,
 * read and shaped by the reserve repository, `src/lib/repositories/reserve.ts`).
 */
export interface OwnerMoneyData extends ReserveLedgers {
  balancesByMonth: AvailableMoneyByMonth;
  paymentMethodBalancesByMonth: Record<string, MoneyLeftByPaymentMethod>;
  withdrawals: OwnerWithdrawal[];
  carryovers: OwnerProfitCarryover[];
  /** `investments` expenses; empty for a viewer who cannot read expenses. */
  investments: InvestmentRow[];
  /** Migration 071 is applied: unwithdrawn profit can be moved to the next month. */
  carryoversSupported: boolean;
  /** Migration 066 is applied: Game Club withdrawals record a payment method. */
  methodsSupported: boolean;
}

export const EMPTY_OWNER_MONEY: OwnerMoneyData = {
  ...EMPTY_RESERVE_LEDGERS,
  balancesByMonth: {},
  paymentMethodBalancesByMonth: {},
  withdrawals: [],
  carryovers: [],
  investments: [],
  carryoversSupported: false,
  methodsSupported: false,
};

/** Only these withdrawals are a month's profit; a 'reserve' row (218) never is. */
const isMonthWithdrawal = (row: Pick<OwnerWithdrawal, 'source'>) => row.source === 'game_club' || row.source === 'bar';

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
  supabase: SupabaseClient,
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
 * club through `businessToday`. Uses the owner profit snapshot RPC and falls
 * back to the raw ledgers while its migration is being deployed. A superseded
 * load (`isCurrent` false) stops early and returns the empty value.
 */
export async function fetchOwnerMoney(
  supabase: SupabaseClient,
  clubId: string,
  businessToday: string,
  isCurrent: () => boolean = () => true,
): Promise<OwnerMoneyData> {
  const currentMonth = businessToday.slice(0, 7);

  const snapshotArgs = { p_club_id: clubId, p_through_date: businessToday };
  // Migration 150: everything below in one request. Any failure of the bundle
  // (not deployed yet, or one of its reads refused) falls back to the separate
  // reads, which decide for themselves what the page can do without.
  const bundle = await readOwnerMoneyBundle(supabase, snapshotArgs);
  if (!isCurrent()) return EMPTY_OWNER_MONEY;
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
  if (!isCurrent()) return EMPTY_OWNER_MONEY;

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
  if (!isCurrent()) return EMPTY_OWNER_MONEY;

  // Before migration 071 there is nothing to carry: balances stay per month.
  const carryoversMissing = isMissingDatabaseTable(carryoverRes.error as { code?: string; message?: string } | null, 'owner_profit_carryovers');
  if (carryoverRes.error && !carryoversMissing) throw new Error(carryoverRes.error.message);
  const carryovers = (carryoverRes.data ?? []).map((row) => ({ ...row, amount: Number(row.amount) }));
  const {
    reserveEntries, reserveExpenses, exchangeRows, dollarExpenses, reserveSupported, reserveWithdrawals, poolWithdrawalsSupported,
  } = reserveLedgersFromRows(clubId, reserveLedgers);
  const withCarryovers = (byMonth: AvailableMoneyByMonth) => applyOwnerReserve(
    applyOwnerProfitCarryovers(byMonth, carryovers, currentMonth), reserveEntries, reserveExpenses, currentMonth,
  );

  // Before migration 066 there is no payment_method column: keep every
  // withdrawal unassigned and record new ones by source only.
  const methodsMissing = isMissingDatabaseColumn(methodRes?.error as { code?: string; message?: string } | null, 'payment_method');
  if (methodRes?.error && !methodsMissing) throw new Error(methodRes.error.message);
  const methodById = methodRes
    ? new Map((methodRes.data ?? []).map((row) => [row.id, row.payment_method]))
    : null;
  // A reserve withdrawal (218) is no month's profit: the snapshot (124) already leaves it out.
  const withMethods = (rows: OwnerWithdrawal[]) => rows.filter(isMonthWithdrawal).map((row) => ({
    ...row,
    payment_method: (methodById ? methodById.get(row.id) : row.payment_method) ?? null,
  }));
  // Investments are context for the history, not balances: a failed read hides them instead of the page.
  const investments = investmentRes.error ? [] : (investmentRes.data ?? []);
  const supported = {
    carryoversSupported: !carryoversMissing,
    methodsSupported: !methodsMissing,
    reserveEntries,
    reserveExpenses,
    reserveSupported,
    reserveWithdrawals,
    poolWithdrawalsSupported,
  };

  if (!snapshotResult.error && snapshotResult.data?.paymentMethodBalancesByMonth) {
    const snapshot = buildOwnerProfitSnapshot(snapshotResult.data as OwnerProfitSnapshotPayload);
    return {
      balancesByMonth: withCarryovers(snapshot.byMonth),
      paymentMethodBalancesByMonth: withExchangesByMonth(snapshot.paymentMethodBalancesByMonth, exchangeRows),
      withdrawals: withMethods(snapshot.withdrawals),
      carryovers,
      exchangeRows,
      dollarExpenses,
      investments,
      ...supported,
    };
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

  const withdrawalRows = withdrawalRes.data ?? [];
  const nextLedgerRows = {
    cashRows: cashRes.data ?? [],
    stockRows: stockRes.data ?? [],
    purchaseRows: purchaseRes.data ?? [],
    expenseRows: expenseRes.data ?? [],
    debtPaymentRows: debtPaymentRes.data ?? [],
    withdrawalRows,
  };
  return {
    balancesByMonth: withCarryovers(calculateAvailableMoneyByMonth({
      ...nextLedgerRows,
      throughDate: businessToday,
    })),
    paymentMethodBalancesByMonth: withExchangesByMonth(gameClubMoneyLeftByPaymentMethodByMonth(
      nextLedgerRows.cashRows,
      nextLedgerRows.expenseRows,
      nextLedgerRows.debtPaymentRows,
    ), exchangeRows),
    withdrawals: withMethods(withdrawalRows),
    carryovers,
    exchangeRows,
    dollarExpenses,
    investments,
    ...supported,
  };
}
