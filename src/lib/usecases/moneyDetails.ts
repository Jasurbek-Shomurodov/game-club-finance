import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildBarMoneyDetails,
  buildGameClubMoneyDetailRows,
  type MoneyDetailPaymentMethod,
  type MoneyDetailRow,
  type MoneyDetails,
} from '@/lib/calculations/moneyDetails';
import { fetchBarMoneyDetailLedgers, fetchGameClubMoneyDetailLedgers } from '@/lib/repositories/moneyDetails';

/**
 * Game Club money and Bar money details (docs/plans/unified-repositories-use-cases.md,
 * slice 3c): the period's rows through `repositories/moneyDetails.ts`, one row
 * per day through `calculations/moneyDetails.ts`. Rows carry keys, not
 * translated text, so switching language never reads again. A failed read
 * rejects.
 */

/** Game Club money details for a period: collected per enabled method, expenses and reserve moves. */
export async function loadGameClubMoneyDetails(
  db: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
  enabledPaymentMethods: MoneyDetailPaymentMethod[],
): Promise<MoneyDetailRow[]> {
  const ledgers = await fetchGameClubMoneyDetailLedgers(db, clubId, from, to);
  return buildGameClubMoneyDetailRows(
    ledgers.cashRows,
    ledgers.debtPaymentRows,
    ledgers.expenseRows,
    enabledPaymentMethods,
    ledgers.reserveMoves,
  );
}

/**
 * Bar money details for a period: one row per day (bar sales, stock bought, bar
 * expenses and reserve moves), and the period's totals as `buildBarSummary` over
 * the whole period in one pass, which the page's headline shows (MD-R08).
 */
export async function loadBarMoneyDetails(
  db: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<Required<MoneyDetails>> {
  const ledgers = await fetchBarMoneyDetailLedgers(db, clubId, from, to);
  return buildBarMoneyDetails(ledgers.stockRows, ledgers.purchaseRows, ledgers.expenseRows, ledgers.reserveMoves, ledgers.shortageSalaryRows);
}
