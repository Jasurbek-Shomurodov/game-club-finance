import type { SupabaseClient } from '@supabase/supabase-js';
import { sumBarSales, type BarSalesRow } from '@/lib/calculations/barMoney';
import {
  gameClubExpensePaymentBucket,
  sumGameClubRows,
  type DailyCashRow,
  type DebtPaymentValueRow,
} from '@/lib/calculations/dashboardMetrics';
import { fetchOwnerBotDayLedgers } from '@/lib/repositories/periodLedgers';
import type { EntryPaymentMethod } from '@/types';
import { getEnabledPaymentMethods } from './telegramReport';

/**
 * The money of one closed business day, for the club group's
 * "✅ День собран" notice (owner's ask, 13 Dec 2026): the day's Game Club
 * takings per payment method as Daily Cash entered them, the bar's sales
 * from the day's closing stock, and the debt payments received that day by
 * method. The reads are the owner bot's day ledgers (`fetchOwnerBotDayLedgers`,
 * scoped to the club and the date) and the club's enabled methods, so the
 * notice, the owner bot and the 08:00 report count the day the same way.
 */

export type DayMoneyMethod = 'cash' | 'terminal' | 'card' | 'playstation';

const METHOD_ORDER: readonly DayMoneyMethod[] = ['cash', 'terminal', 'card', 'playstation'];

export interface DayMoneyLine {
  method: DayMoneyMethod;
  amount: number;
}

export interface CollectedDayMoney {
  /** The club's enabled methods (PlayStation only when it took money), then any other method that took money. */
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
  enabledPaymentMethods: readonly EntryPaymentMethod[];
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
  const methods = METHOD_ORDER
    .filter((method) => byMethod[method] !== 0 || (method !== 'playstation' && rows.enabledPaymentMethods.includes(method)))
    .map((method) => ({ method, amount: byMethod[method] }));

  const paid: Record<DayMoneyMethod, number> = { cash: 0, terminal: 0, card: 0, playstation: 0 };
  for (const row of rows.debtPaymentRows) paid[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
  const debtPayments = METHOD_ORDER.filter((method) => paid[method] !== 0).map((method) => ({ method, amount: paid[method] }));

  return {
    methods,
    gameClubTotal: takings.gameClubIncome,
    barSales: sumBarSales(rows.stockRows),
    debtPaymentsTotal: debtPayments.reduce((total, line) => total + line.amount, 0),
    debtPayments,
  };
}

/** Reads and counts one business day of the club. Throws when a ledger cannot be read. */
export async function loadCollectedDayMoney(db: SupabaseClient, clubId: string, date: string): Promise<CollectedDayMoney> {
  const enabledPaymentMethods = await getEnabledPaymentMethods(db, clubId);
  const { cashRows, debtPaymentRows, stockRows } = await fetchOwnerBotDayLedgers(db, clubId, date);
  return summarizeCollectedDay({ enabledPaymentMethods, cashRows, debtPaymentRows, stockRows });
}
