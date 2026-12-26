import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MoneyDetailCashRow,
  MoneyDetailDebtPaymentRow,
  MoneyDetailExpenseRow,
  MoneyDetailPurchaseRow,
  MoneyDetailStockRow,
} from '@/lib/calculations/moneyDetails';
import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import { fetchFinanceReportSnapshot } from '@/lib/supabase/financeReportSnapshot';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchShortageSalaryRows } from '@/lib/supabase/shortageCharges';
import type { ShortageSalaryRow } from '@/lib/calculations/shortageCharges';

/**
 * The money-details repository (docs/plans/unified-repositories-use-cases.md,
 * slice 3c): the one reader of the rows behind Game Club money and Bar money
 * details. The period's rows come from `get_finance_report_snapshot` (049)
 * with only the sections the page needs, and its reserve moves from
 * `get_reserve_moves` (156; money put into the owner reserve leaves the
 * side's money), both at once. A database without the snapshot falls back to
 * the tables (the compatibility path while 049 is deployed). Every read is
 * scoped to the club and the period, ordered by date then id, and paged with
 * `fetchAllRows`. The caller passes the client. A failed read rejects with an
 * `Error` carrying its message.
 *
 * Moved from `GameClubMoneyDetailsPage.tsx` and `BarMoneyDetailsPage.tsx`
 * without a change (HEAD 67e2790d): the same reads, in the same order, with
 * the same arguments.
 */

/** Limits a query to the period, both days included. */
function inRange<T extends { gte: (column: string, value: string) => T; lte: (column: string, value: string) => T }>(
  query: T,
  from: string,
  to: string,
): T {
  return query.gte('date', from).lte('date', to);
}

/** The rows of Game Club money details for a period. */
export interface GameClubMoneyDetailLedgers {
  cashRows: MoneyDetailCashRow[];
  debtPaymentRows: MoneyDetailDebtPaymentRow[];
  expenseRows: MoneyDetailExpenseRow[];
  reserveMoves: ReserveMove[];
}

/** The rows of Bar money details for a period; a purchase carries its product's name. */
export interface BarMoneyDetailLedgers {
  stockRows: MoneyDetailStockRow[];
  purchaseRows: MoneyDetailPurchaseRow[];
  expenseRows: MoneyDetailExpenseRow[];
  reserveMoves: ReserveMove[];
  /** Shortages repaid from salary: the bridge's profit only, no cash (shortage-charge-bar-cost-credit.md). */
  shortageSalaryRows: ShortageSalaryRow[];
}

interface FallbackPurchaseRow extends Omit<MoneyDetailPurchaseRow, 'product_name'> {
  products?: { name: string } | { name: string }[] | null;
}

export async function fetchGameClubMoneyDetailLedgers(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<GameClubMoneyDetailLedgers> {
  const [snapshotResult, reserveMoves] = await Promise.all([
    fetchFinanceReportSnapshot(supabase, clubId, from, to, ['cash', 'debt_payments', 'expenses']),
    fetchReserveMoves(supabase, clubId, from, to),
  ]);
  if (snapshotResult.error) throw new Error(snapshotResult.error.message);

  if (snapshotResult.data) {
    return {
      cashRows: snapshotResult.data.cashRows,
      debtPaymentRows: snapshotResult.data.debtPaymentRows,
      expenseRows: snapshotResult.data.expenseRows,
      reserveMoves,
    };
  }

  // Compatibility path while migration 049 is being deployed.
  const [cashRes, debtRes, expenseRes] = await Promise.all([
    fetchAllRows<MoneyDetailCashRow>(() => inRange(
      supabase.from('daily_cash_entries').select('date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
    fetchAllRows<MoneyDetailDebtPaymentRow>(() => inRange(
      supabase.from('debt_payments').select('date,amount').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
    fetchAllRows<MoneyDetailExpenseRow>(() => inRange(
      supabase.from('expenses').select('date,amount,category,payment_source,comment').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
  ]);
  const firstError = [cashRes.error, debtRes.error, expenseRes.error].find(Boolean);
  if (firstError) throw new Error(firstError.message);
  return { cashRows: cashRes.data ?? [], debtPaymentRows: debtRes.data ?? [], expenseRows: expenseRes.data ?? [], reserveMoves };
}

export async function fetchBarMoneyDetailLedgers(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<BarMoneyDetailLedgers> {
  const [snapshotResult, reserveMoves, shortageSalaryRows] = await Promise.all([
    fetchFinanceReportSnapshot(supabase, clubId, from, to, ['stock_totals', 'purchases', 'expenses']),
    fetchReserveMoves(supabase, clubId, from, to),
    fetchShortageSalaryRows(supabase, clubId, from, to),
  ]);
  if (snapshotResult.error) throw new Error(snapshotResult.error.message);

  if (snapshotResult.data) {
    return {
      stockRows: snapshotResult.data.stockTotalRows,
      purchaseRows: snapshotResult.data.purchaseRows,
      expenseRows: snapshotResult.data.expenseRows,
      reserveMoves,
      shortageSalaryRows,
    };
  }

  // Compatibility path while migration 049 is being deployed. Reserve moves
  // come from their own RPC (empty before 156), so they apply here too.
  const [stockRes, purchaseRes, expenseRes] = await Promise.all([
    fetchAllRows<MoneyDetailStockRow>(() => inRange(
      supabase.from('daily_stock_counts').select('date,bar_income,bar_cost').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
    fetchAllRows<FallbackPurchaseRow>(() => inRange(
      supabase.from('stock_purchases').select('date,quantity,cost_price,comment,products(name)').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
    fetchAllRows<MoneyDetailExpenseRow>(() => inRange(
      supabase.from('expenses').select('date,amount,category,payment_source,comment').eq('club_id', clubId).order('date', { ascending: true }).order('id', { ascending: true }),
      from,
      to,
    )),
  ]);
  const firstError = [stockRes.error, purchaseRes.error, expenseRes.error].find(Boolean);
  if (firstError) throw new Error(firstError.message);
  return {
    stockRows: stockRes.data ?? [],
    purchaseRows: (purchaseRes.data ?? []).map(({ products, ...row }) => ({
      ...row,
      product_name: (Array.isArray(products) ? products[0] : products)?.name ?? null,
    })),
    expenseRows: expenseRes.data ?? [],
    reserveMoves,
    shortageSalaryRows,
  };
}
