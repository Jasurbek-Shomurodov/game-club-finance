import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarSalesRow } from '@/lib/calculations/barMoney';
import type { DailyCashRow, DebtPaymentValueRow, ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import { fetchOwnerBotDayLedgers } from '@/lib/repositories/periodLedgers';
import { fetchMoneyExchanges } from '@/lib/supabase/moneyExchanges';
import type { EntryPaymentMethod } from '@/types';
import { getEnabledPaymentMethods } from './telegramReport';

/**
 * The owner money bot's day message reads (docs/plans/unified-repositories-use-cases.md,
 * slice 8b): the club's enabled payment methods, as the daily report reads
 * them (a failure shows every method, logged with the report's line), then
 * one business date of the four ledgers the day counts
 * (`fetchOwnerBotDayLedgers`) and, since decision D2 (14 Dec 2026), that
 * date's money exchanges (`fetchMoneyExchanges`), so the day's money per
 * method is Reports' (cash sent into dollars is not in the till). A failed
 * ledger or exchange read throws. The service client reads; every read is
 * scoped to the club.
 */
export interface OwnerBotDayReads {
  enabledPaymentMethods: EntryPaymentMethod[];
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  stockRows: BarSalesRow[];
  exchangeRows: MoneyExchangeRow[];
}

export async function loadOwnerBotDayRows(db: SupabaseClient, clubId: string, businessDate: string): Promise<OwnerBotDayReads> {
  const enabledPaymentMethods = await getEnabledPaymentMethods(db, clubId);
  const ledgers = await fetchOwnerBotDayLedgers(db, clubId, businessDate);
  const exchangeRows = await fetchMoneyExchanges(db, clubId, businessDate, businessDate);
  return { enabledPaymentMethods, ...ledgers, exchangeRows };
}
