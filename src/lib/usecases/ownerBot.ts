import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarSalesRow } from '@/lib/calculations/barMoney';
import type { DailyCashRow, DebtPaymentValueRow, ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import { fetchOwnerBotDayLedgers } from '@/lib/repositories/periodLedgers';
import type { EntryPaymentMethod } from '@/types';
import { getEnabledPaymentMethods } from './telegramReport';

/**
 * The owner money bot's day message reads (docs/plans/unified-repositories-use-cases.md,
 * slice 8b): the club's enabled payment methods, as the daily report reads
 * them (a failure shows every method, logged with the report's line), then
 * one business date of the four ledgers the day counts
 * (`fetchOwnerBotDayLedgers`). Moved from `telegram/ownerBot/day.ts` without a
 * change: the same reads in the same order; a failed ledger read throws.
 * The service client reads; every read is scoped to the club.
 */
export interface OwnerBotDayReads {
  enabledPaymentMethods: EntryPaymentMethod[];
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  stockRows: BarSalesRow[];
}

export async function loadOwnerBotDayRows(db: SupabaseClient, clubId: string, businessDate: string): Promise<OwnerBotDayReads> {
  const enabledPaymentMethods = await getEnabledPaymentMethods(db, clubId);
  const ledgers = await fetchOwnerBotDayLedgers(db, clubId, businessDate);
  return { enabledPaymentMethods, ...ledgers };
}
