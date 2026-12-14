import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarSummary, type BarSummary } from '@/lib/calculations/barSummary';
import { barCollectable } from '@/lib/calculations/collectedMoney';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';

/**
 * The bar's figures (docs/plans/one-bar-use-case.md): the one use case for
 * bar profit, bar left for the period and "In the bar till now". The period's
 * rows come through the report rows reader the Monthly Report reads
 * (`loadFinanceReportRows`, its stock totals, purchases and expenses) and the
 * owner reserve's moves (`fetchReserveMoves`); the figures through
 * `buildBarSummary`. The client is an argument, so the browser, the server,
 * the cron and the assistant call it the same way.
 */
export type BarDb = SupabaseClient;

export interface ClubBarSummary {
  /** Every bar figure of the period, with the bridge from profit to money left. */
  period: BarSummary;
  /** "In the bar till now" (`loadBarTillNow`); null when it cannot be read or the club has no bar activity. */
  tillNow: number | null;
}

/**
 * "In the bar till now": `get_collection_balances(club, businessToday).bar.till`,
 * the one use case for the figure (Reports' card through `readMoneyWhereabouts`,
 * the bar money details page's line). Unknown (null) when the read fails, the
 * RPC is missing or the club has no bar activity (`barCollectable`).
 */
export async function loadBarTillNow(db: BarDb, clubId: string, businessToday: string): Promise<number | null> {
  return fetchCollectionBalances(db, clubId, businessToday)
    .then((balances) => (barCollectable(balances) && balances ? balances.bar.till : null))
    .catch(() => null);
}

/**
 * The bar's figures for `{ from, to }` and the till today, read together. A
 * failed period read rejects; a failed till read gives `tillNow: null` and
 * still the period.
 */
export async function loadBarSummary(
  db: BarDb,
  clubId: string,
  { from, to }: { from: string; to: string },
  businessToday: string,
): Promise<ClubBarSummary> {
  const [rows, reserveMoves, tillNow] = await Promise.all([
    loadFinanceReportRows(db, clubId, from, to, 'range'),
    fetchReserveMoves(db, clubId, from, to),
    loadBarTillNow(db, clubId, businessToday),
  ]);
  if (!rows.data) throw new Error(rows.error?.message);
  return {
    period: buildBarSummary({
      stockRows: rows.data.stockTotalRows,
      purchaseRows: rows.data.purchaseRows,
      expenseRows: rows.data.expenseRows,
      reserveMoves,
    }),
    tillNow,
  };
}
