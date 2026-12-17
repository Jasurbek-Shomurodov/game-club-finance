import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarSummary, type BarSummary, type BarSummaryInput } from '@/lib/calculations/barSummary';
import {
  barSummaryInTill,
  buildBarTillBridge,
  type BarTillBridgeLine,
  type BarTillBridgeMove,
  type BarTillBridgePeriod,
} from '@/lib/calculations/barTillBridge';
import type { BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { BAR_BALANCE_START, barCollectable } from '@/lib/calculations/collectedMoney';
import { addIsoDays } from '@/lib/calculations/reserveExplorer';
import { fetchBarTillBreakdown } from '@/lib/supabase/barTillBreakdown';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchCollectedMoneyMoves, fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchShortageSalaryRows } from '@/lib/supabase/shortageCharges';

/**
 * The bar's figures (docs/plans/one-bar-use-case.md): the one use case for
 * bar profit, bar left for the period and "In the bar till now", and the two
 * bridges between them. The period's rows come through the report rows reader
 * the Monthly Report reads (`loadFinanceReportRows`, its stock totals,
 * purchases and expenses) and the owner reserve's moves (`fetchReserveMoves`);
 * the figures through `buildBarSummary`. "In the bar till now" is its own
 * read (`loadBarTillNow`, one RPC, never throws). The bridge from the period's
 * bar left to the till now (`loadBarTillBridge`) takes the period's figures a
 * page already has and the till, and reads only the till's flows on the days
 * around the period (`fetchBarTillBreakdown`, get_bar_till_breakdown) and what
 * collected money paid in it (`fetchCollectedMoneyMoves`); its lines through
 * `buildBarTillBridge`. The client is an argument, so the browser, the server,
 * the cron and the assistant call it the same way.
 */
export type BarDb = SupabaseClient;

export interface ClubBarSummary {
  /** Every bar figure of the period, with the bridge from profit to money left. */
  period: BarSummary;
  /** "In the bar till now" (`loadBarTillNow`); null when it cannot be read or the club has no bar activity. */
  tillNow: number | null;
  /**
   * From the period's bar left to the till now (`buildBarTillBridge`), ending
   * in `tillNow`; null when the till is unknown, the period starts after
   * today, the breakdown is missing (before migration 217) or a read fails.
   */
  tillBridge: BarTillBridgeLine[] | null;
}

/**
 * "In the bar till now": `get_collection_balances(club, businessToday).bar.shown_till`
 * (225: every stock purchase taken off on its own day, not only once its day
 * is counted), the one use case for the figure (Reports' card and "With the
 * admin" through `readMoneyWhereabouts`, the bar money details page's line,
 * the Dashboard's). What a collection may take (`bar.till`, 205) is the
 * Collect form's alone. Unknown (null) when the read fails, the RPC is missing
 * or the club has no bar activity (`barCollectable`).
 */
export async function loadBarTillNow(db: BarDb, clubId: string, businessToday: string): Promise<number | null> {
  return fetchCollectionBalances(db, clubId, businessToday)
    .then((balances) => (barCollectable(balances) && balances ? balances.bar.shownTill : null))
    .catch(() => null);
}

interface TillReads {
  before: BarTillFlows | null;
  end: BarTillFlows;
  now: BarTillFlows;
  collectedMoves: BarTillBridgeMove[];
}

/**
 * The till's flows through the day before the period, its last day and today,
 * and collected money's moves in the period. Null for a period starting after
 * today or before migration 217; rejects when a read fails.
 */
async function readTill(db: BarDb, clubId: string, { from, to }: { from: string; to: string }, today: string): Promise<TillReads | null> {
  if (from > today) return null;
  const dayBefore = addIsoDays(from, -1);
  const [before, end, now, collectedMoves] = await Promise.all([
    dayBefore >= BAR_BALANCE_START ? fetchBarTillBreakdown(db, clubId, dayBefore) : Promise.resolve(null),
    to === today ? Promise.resolve(null) : fetchBarTillBreakdown(db, clubId, to),
    fetchBarTillBreakdown(db, clubId, today),
    fetchCollectedMoneyMoves(db, clubId, from, to),
  ]);
  if (!now || (to !== today && !end) || (dayBefore >= BAR_BALANCE_START && !before)) return null;
  return { before, end: end ?? now, now, collectedMoves };
}

/**
 * From the period's bar left to the till now (`buildBarTillBridge`): the
 * period's figures as the page already has them (the Dashboard's month, the
 * bar money details' range, `loadBarSummary`'s period) and "In the bar till
 * now" as `loadBarTillNow` read it. Reads only the till's flows around the
 * period and collected money's moves in it, never the period again. Null for
 * a period starting after today or before migration 217; rejects when a read
 * fails, so a failed read hides only the bridge.
 */
export async function loadBarTillBridge(
  db: BarDb,
  clubId: string,
  { range, period, inTill, tillNow }: BarTillBridgePeriod & { range: { from: string; to: string }; tillNow: number },
  businessToday: string,
): Promise<BarTillBridgeLine[] | null> {
  const till = await readTill(db, clubId, range, businessToday);
  if (!till) return null;
  return buildBarTillBridge({ from: range.from, to: range.to, today: businessToday, period, inTill, ...till, tillNow });
}

/**
 * The bar's figures for `{ from, to }`, the till today and the bridge between
 * them. A failed period read rejects; a failed till read gives `tillNow: null`
 * and a failed bridge read `tillBridge: null`, still with the period. The
 * bridge is `loadBarTillBridge` over the period read here.
 */
export async function loadBarSummary(
  db: BarDb,
  clubId: string,
  range: { from: string; to: string },
  businessToday: string,
): Promise<ClubBarSummary> {
  const { from, to } = range;
  const [rows, reserveMoves, shortageSalaryRows, tillNow] = await Promise.all([
    loadFinanceReportRows(db, clubId, from, to, 'range'),
    fetchReserveMoves(db, clubId, from, to),
    // Shortages repaid from salary: in bar profit, never money left (shortage-charge-bar-cost-credit.md).
    fetchShortageSalaryRows(db, clubId, from, to),
    loadBarTillNow(db, clubId, businessToday),
  ]);
  if (!rows.data) throw new Error(rows.error?.message);
  const input = {
    stockRows: rows.data.stockTotalRows,
    purchaseRows: rows.data.purchaseRows,
    expenseRows: rows.data.expenseRows,
    reserveMoves,
    shortageSalaryRows,
  } satisfies BarSummaryInput;
  const period = buildBarSummary(input);
  // The till starts on 1 July 2026: a period that starts earlier is read against it from that day.
  const inTill = barSummaryInTill(input);
  const tillBridge = tillNow === null
    ? null
    : await loadBarTillBridge(db, clubId, { range, period, inTill, tillNow }, businessToday).catch(() => null);
  return { period, tillNow, tillBridge };
}
