import type { SupabaseClient } from '@supabase/supabase-js';
import { dollarReserveEntries, withReservePurchaseDollars, type ReserveLedgerEntry, type ReservePaidExpense } from '@/lib/calculations/ownerReserve';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import { isMissingDatabaseColumn, isMissingDatabaseTable } from '@/lib/supabase/errors';
import { fetchDollarExpenses, fetchMoneyExchanges, type DollarExpense } from '@/lib/supabase/moneyExchanges';
import { fetchAllRows } from '@/lib/supabase/pagination';
import type { OwnerReserveEntry, OwnerReserveWithdrawal } from '@/types';

/**
 * The owner reserve repository (docs/plans/unified-repositories-use-cases.md,
 * slice 4a): the only reader of the reserve's ledgers, its deposits and
 * returns, the expenses it paid, the dollars of its USD account and what the
 * owner took home from it. The caller passes the client (browser, cookie
 * server or service role). Owner Profit's owner profit repository (`fetchOwnerProfitLedgers`) reads the same
 * ledgers in its bundle and turns them into these fields with
 * `reserveLedgersFromRows`, so every surface reads the reserve one way.
 *
 * One failure rule (decision D5, docs/plans/close-known-differences.md): any
 * failed read rejects, so every surface's reserve figure is right or absent,
 * never a partial sum that leaves spending out. A database without a part
 * (before 124, 136 or 218) is not a failed read: that part reads as empty.
 */
export type ReserveDb = SupabaseClient;

/** The reserve's ledgers: everything the reserve's figures are computed from. */
export interface ReserveLedgers {
  /** Owner reserve deposits and returns (136), and the dollar exchanges that stand for them (143). */
  reserveEntries: ReserveLedgerEntry[];
  /** Expenses the reserve paid for (136). */
  reserveExpenses: ReservePaidExpense[];
  exchangeRows: MoneyExchangeRow[];
  /** Expenses paid from the club's dollars (124); they lower the dollars held. */
  dollarExpenses: DollarExpense[];
  /** Migration 136 is applied: profit can be set aside in the reserve. */
  reserveSupported: boolean;
  /** Money the owner took home from the reserve's sums (218); no month's profit counts it. */
  reserveWithdrawals: OwnerReserveWithdrawal[];
  /** Migration 218 is applied: the owner can take money from collected money or the reserve. */
  poolWithdrawalsSupported: boolean;
}

export const EMPTY_RESERVE_LEDGERS: ReserveLedgers = {
  reserveEntries: [],
  reserveExpenses: [],
  exchangeRows: [],
  dollarExpenses: [],
  reserveSupported: false,
  reserveWithdrawals: [],
  poolWithdrawalsSupported: false,
};

/** The five reads behind the reserve, started together. A failed exchange or dollar-expense read rejects. */
export function readReserveLedgerRows(db: ReserveDb, clubId: string, throughDate: string) {
  return Promise.all([
    // Exchanges move money between methods (092); neither balance source includes them.
    fetchMoneyExchanges(db, clubId, '2000-01-01', throughDate),
    // Before 124 (no usd_amount) there are no dollar expenses: an empty list, not a failure.
    fetchDollarExpenses(db, clubId, '2000-01-01', throughDate),
    // Every column, so entry_date (162) comes back where the database has it and is simply absent before.
    fetchAllRows<OwnerReserveEntry>(() => db
      .from('owner_reserve_entries')
      .select('*')
      .eq('club_id', clubId)
      .order('id')),
    // Dollar expenses are reserve purchases too: the reserve holds the club's dollars (143).
    fetchAllRows<ReservePaidExpense>(() => db
      .from('expenses')
      .select('id,date,amount,payment_source,payment_method,category,comment,created_at,salary_entry_id')
      .eq('club_id', clubId)
      .or('paid_from_reserve.eq.true,payment_method.eq.usd')
      .order('id')),
    // What the owner took home from the reserve (218). Before 218 taken_on is missing: nothing was.
    fetchAllRows<OwnerReserveWithdrawal>(() => db
      .from('owner_withdrawals')
      .select('id,club_id,amount,comment,taken_on,period_month,created_by,created_at')
      .eq('club_id', clubId)
      .eq('source', 'reserve')
      .order('id')),
  ]);
}

export type ReserveLedgerRows = Awaited<ReturnType<typeof readReserveLedgerRows>>;

/** Turns the raw reserve reads into the reserve's entries and purchases. Throws any failed read (D5). */
export function reserveLedgersFromRows(
  clubId: string,
  [exchangeRows, dollarExpenses, reserveRes, reserveExpenseRes, reserveWithdrawalRes]: ReserveLedgerRows,
): ReserveLedgers {
  // Before migration 136 there is no reserve: nothing is set aside.
  const reserveMissing = isMissingDatabaseTable(reserveRes.error as { code?: string; message?: string } | null, 'owner_reserve_entries')
    || isMissingDatabaseColumn(reserveExpenseRes.error as { code?: string; message?: string } | null, 'paid_from_reserve');
  const reserveError = reserveMissing ? null : reserveRes.error;
  if (reserveError) throw new Error(reserveError.message);
  // A failed purchase read would show the reserve holding money it already spent: it rejects (D5).
  if (!reserveMissing && reserveExpenseRes.error) throw new Error(reserveExpenseRes.error.message);
  // A failed withdrawal read would show the reserve holding money the owner already took: it rejects.
  const poolWithdrawalsMissing = isMissingDatabaseColumn(reserveWithdrawalRes.error as { code?: string; message?: string } | null, 'taken_on');
  if (reserveWithdrawalRes.error && !poolWithdrawalsMissing) throw new Error(reserveWithdrawalRes.error.message);
  return {
    // Exchanges into and out of dollars are the reserve's dollar deposits and returns (143).
    reserveEntries: reserveMissing ? [] : [
      ...(reserveRes.data ?? []).map((row) => ({ ...row, amount: Number(row.amount) })),
      ...dollarReserveEntries(exchangeRows, clubId),
    ],
    // A USD-account purchase takes its dollars and cost per dollar from the dollar expense read,
    // so its history row can lead with the dollars.
    reserveExpenses: reserveMissing ? [] : withReservePurchaseDollars(
      (reserveExpenseRes.data ?? []).map((row) => ({ ...row, amount: Number(row.amount) })),
      dollarExpenses,
    ),
    exchangeRows,
    dollarExpenses,
    reserveSupported: !reserveMissing,
    reserveWithdrawals: poolWithdrawalsMissing ? [] : (reserveWithdrawalRes.data ?? []).map((row) => ({ ...row, amount: Number(row.amount) })),
    poolWithdrawalsSupported: !reserveMissing && !poolWithdrawalsMissing,
  };
}

/**
 * The reserve's ledgers through `throughDate` (exchanges and dollar expenses
 * up to it; deposits, returns, purchases and withdrawals whatever their date).
 * Any failed read rejects, so the figure is right or absent (D5). A database
 * without the reserve (before 136) reads as not supported.
 */
export async function fetchReserveLedgers(db: ReserveDb, clubId: string, throughDate: string): Promise<ReserveLedgers> {
  return reserveLedgersFromRows(clubId, await readReserveLedgerRows(db, clubId, throughDate));
}
