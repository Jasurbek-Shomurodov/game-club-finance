import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarSummary, type BarSalesRow } from '@/lib/calculations/barSummary';
import {
  gameClubExpensePaymentBucket,
  sumGameClubRows,
  type DailyCashRow,
  type DebtPaymentValueRow,
} from '@/lib/calculations/dashboardMetrics';
import { fetchOwnerBotDayLedgers } from '@/lib/repositories/periodLedgers';

/**
 * The money of one closed business day, for the club group's
 * "✅ День собран" notice (owner's ask, 13 Dec 2026): the day's Game Club
 * takings per payment method as Daily Cash entered them, the bar's sales
 * from the day's closing stock, and the debt payments received that day by
 * method. The reads are the owner bot's day ledgers (`fetchOwnerBotDayLedgers`,
 * scoped to the club and the date), so the
 * notice, the owner bot and the 08:00 report count the day the same way.
 */

export type DayMoneyMethod = 'cash' | 'terminal' | 'card' | 'playstation';

const METHOD_ORDER: readonly DayMoneyMethod[] = ['cash', 'terminal', 'card', 'playstation'];

export interface DayMoneyLine {
  method: DayMoneyMethod;
  amount: number;
}

export interface CollectedDayMoney {
  /** Each method that took money that day, in the order cash, terminal, card, PlayStation. */
  methods: DayMoneyLine[];
  /** Every Game Club method together: the day's Game Club income. Never includes the bar. */
  gameClubTotal: number;
  /** Bar sales of the day's closing stock: a separate business, never added to the club. */
  barSales: number;
  /** Debt payments received that day; not income, shown on their own line. */
  debtPaymentsTotal: number;
  /** The debt payments by the method they came in, only methods that received any. */
  debtPayments: DayMoneyLine[];
}

export interface CollectedDayMoneyRows {
  cashRows: DailyCashRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  stockRows: BarSalesRow[];
}

/** The day's figures from its rows (all already of the one date). */
export function summarizeCollectedDay(rows: CollectedDayMoneyRows): CollectedDayMoney {
  const takings = sumGameClubRows(rows.cashRows);
  const byMethod: Record<DayMoneyMethod, number> = {
    cash: takings.cashIncome,
    terminal: takings.terminalIncome,
    card: takings.cardIncome,
    playstation: takings.playstationIncome,
  };
  // Only methods that took money: a 0 line is left out (owner's ask, 13 Dec 2026).
  const methods = METHOD_ORDER.filter((method) => byMethod[method] !== 0).map((method) => ({ method, amount: byMethod[method] }));

  const paid: Record<DayMoneyMethod, number> = { cash: 0, terminal: 0, card: 0, playstation: 0 };
  for (const row of rows.debtPaymentRows) paid[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
  const debtPayments = METHOD_ORDER.filter((method) => paid[method] !== 0).map((method) => ({ method, amount: paid[method] }));

  return {
    methods,
    gameClubTotal: takings.gameClubIncome,
    barSales: buildBarSummary({ stockRows: rows.stockRows, shortageSalaryRows: [] }).sales,
    debtPaymentsTotal: debtPayments.reduce((total, line) => total + line.amount, 0),
    debtPayments,
  };
}

/** Reads and counts one business day of the club. Throws when a ledger cannot be read. */
export async function loadCollectedDayMoney(db: SupabaseClient, clubId: string, date: string): Promise<CollectedDayMoney> {
  const { cashRows, debtPaymentRows, stockRows } = await fetchOwnerBotDayLedgers(db, clubId, date);
  return summarizeCollectedDay({ cashRows, debtPaymentRows, stockRows });
}
