import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarSummary, type BarSummary, type BarSummaryInput } from '@/lib/calculations/barSummary';
import {
  barSummaryInTill,
  buildBarTillBridge,
  type BarTillBridgeLine,
  type BarTillBridgeMove,
  type BarTillBridgePeriod,
} from '@/lib/calculations/barTillBridge';
import { barTillShortfall, type BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { BAR_BALANCE_START, barCollectable, barMoneyTaken, type CollectionBalances } from '@/lib/calculations/collectedMoney';
import { addIsoDays } from '@/lib/calculations/reserveExplorer';
import { fetchBarTillBreakdown } from '@/lib/supabase/barTillBreakdown';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchCollectedMoneyMoves, fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchShortageSalaryRows } from '@/lib/supabase/shortageCharges';

/**
 * The bar's figures (docs/plans/one-bar-use-case.md): the one use case for
 * bar profit, bar left for the period, bar money taken in it and "In the bar
 * till now", and the two bridges between them. The period's rows come through the report rows reader
 * the Monthly Report reads (`loadFinanceReportRows`, its stock totals,
 * purchases and expenses) and the owner reserve's moves (`fetchReserveMoves`);
 * the figures through `buildBarSummary`. "In the bar till now" is its own
 * read (`loadBarTillNow`, one RPC, never throws). The bridge from the period's
 * bar left to the till now (`loadBarTillBridge`) takes the period's figures a
 * page already has and the till, and reads only the till's flows on the days
 * around the period (`fetchBarTillBreakdown`, get_bar_till_breakdown) and what
 * collected money paid in it (`fetchCollectedMoneyMoves`); its lines through
 * `buildBarTillBridge`. What was taken (`barMoneyTaken`) comes from the same
 * collected money moves. The client is an argument, so the browser, the server,
 * the cron and the assistant call it the same way.
 */
export type BarDb = SupabaseClient;

export interface ClubBarSummary {
  /** Every bar figure of the period, with the bridge from profit to money left. */
  period: BarSummary;
  /** "In the bar till now" (`loadBarTillNow`); null when it cannot be read or the club has no bar activity. */
  tillNow: number | null;
  /**
   * Bar money taken in the period: the bar collections dated in it
   * (`barMoneyTaken`); null when they cannot be read, never a false 0.
   */
  taken: number | null;
  /**
   * From the period's bar left to the till now (`buildBarTillBridge`), ending
   * in `tillNow`; null when the till is unknown, the period starts after
   * today, the breakdown is missing (before migration 217), a read fails or
   * the caller did not ask for it (`tillBridge: false`).
   */
  tillBridge: BarTillBridgeLine[] | null;
}

/** The bar's cash today, still in its till and already with the collector. */
export interface BarMoneyNow {
  /** "In the bar till now" (`bar.shown_till`). */
  till: number;
  /** Collected bar money held (`bar.collected`), the balance since `BAR_BALANCE_START`: the Collected page's Bar tile. */
  collected: number;
  /**
   * How much more was spent than the till had (`barTillShortfall`): 0 when
   * nothing is missing, null when it cannot be told (a failed read, before
   * migration 217). `till` is then 0 without saying why.
   */
  shortfall: number | null;
}

/** The bar's line of the balance read (`get_collection_balances(club, businessToday)`); null when it fails, the RPC is missing or the club has no bar activity (`barCollectable`). */
async function readBarBalance(db: BarDb, clubId: string, businessToday: string): Promise<CollectionBalances['bar'] | null> {
  return fetchCollectionBalances(db, clubId, businessToday)
    .then((balances) => (balances && barCollectable(balances) ? balances.bar : null))
    .catch(() => null);
}

/**
 * The till and collected bar money from the one balance read, unknown (null)
 * together. The till shows 0 both when it is empty and when more was spent
 * than it had, so only then a second read of its flows
 * (`fetchBarTillBreakdown`) tells the shortfall; when that read fails only the
 * shortfall is unknown.
 */
export async function loadBarMoneyNow(db: BarDb, clubId: string, businessToday: string): Promise<BarMoneyNow | null> {
  const bar = await readBarBalance(db, clubId, businessToday);
  if (!bar) return null;
  const shortfall = bar.shownTill > 0
    ? 0
    : await fetchBarTillBreakdown(db, clubId, businessToday).then((flows) => flows && barTillShortfall(flows)).catch(() => null);
  return { till: bar.shownTill, collected: bar.collected, shortfall };
}

/**
 * "In the bar till now": `get_collection_balances(club, businessToday).bar.shown_till`
 * (225: every stock purchase taken off on its own day, not only once its day
 * is counted), the one use case for the figure (the bar money details page's
 * line, the Dashboard's; Reports' card and "With the admin" take the same read
 * through `loadBarMoneyNow`). Always one read, never the shortfall's. What a collection may take (`bar.till`, 205) is the
 * Collect form's alone. Unknown (null) when the read fails, the RPC is missing
 * or the club has no bar activity (`barCollectable`).
 */
export async function loadBarTillNow(db: BarDb, clubId: string, businessToday: string): Promise<number | null> {
  return (await readBarBalance(db, clubId, businessToday))?.shownTill ?? null;
}

interface TillReads {
  before: BarTillFlows | null;
  end: BarTillFlows;
  now: BarTillFlows;
  collectedMoves: readonly BarTillBridgeMove[];
}

/**
 * The till's flows through the day before the period, its last day and today,
 * and collected money's moves in the period. Null for a period starting after
 * today or before migration 217; rejects when a read fails. `moves` are the
 * period's moves when the caller already has them.
 */
async function readTill(
  db: BarDb,
  clubId: string,
  { from, to }: { from: string; to: string },
  today: string,
  moves?: readonly BarTillBridgeMove[],
): Promise<TillReads | null> {
  if (from > today) return null;
  const dayBefore = addIsoDays(from, -1);
  const [before, end, now, collectedMoves] = await Promise.all([
    dayBefore >= BAR_BALANCE_START ? fetchBarTillBreakdown(db, clubId, dayBefore) : Promise.resolve(null),
    to === today ? Promise.resolve(null) : fetchBarTillBreakdown(db, clubId, to),
    fetchBarTillBreakdown(db, clubId, today),
    moves ?? fetchCollectedMoneyMoves(db, clubId, from, to),
  ]);
  if (!now || (to !== today && !end) || (dayBefore >= BAR_BALANCE_START && !before)) return null;
  return { before, end: end ?? now, now, collectedMoves };
}

/**
 * From the period's bar left to the till now (`buildBarTillBridge`): the
 * period's figures as the page already has them (the Dashboard's month, the
 * bar money details' range, `loadBarSummary`'s period) and "In the bar till
 * now" as `loadBarTillNow` read it. Reads only the till's flows around the
 * period and collected money's moves in it (unless the caller has them,
 * `collectedMoves`), never the period again. Null for
 * a period starting after today or before migration 217; rejects when a read
 * fails, so a failed read hides only the bridge. With `tillShortfall` a till at
 * 0 because more was spent than it had ends in that shortfall, below zero
 * (Reports' dialog), instead of in 0 with an `other` line.
 */
export async function loadBarTillBridge(
  db: BarDb,
  clubId: string,
  { range, period, inTill, tillNow, collectedMoves, tillShortfall = false }: BarTillBridgePeriod & {
    range: { from: string; to: string };
    tillNow: number;
    /** Collected money's moves of `range`, when already read. */
    collectedMoves?: readonly BarTillBridgeMove[];
    /** End in the till's shortfall when it has one. */
    tillShortfall?: boolean;
  },
  businessToday: string,
): Promise<BarTillBridgeLine[] | null> {
  const till = await readTill(db, clubId, range, businessToday, collectedMoves);
  if (!till) return null;
  const tillEnd = tillShortfall && tillNow <= 0 ? 0 - barTillShortfall(till.now) : tillNow;
  return buildBarTillBridge({ from: range.from, to: range.to, today: businessToday, period, inTill, ...till, tillNow: tillEnd });
}

/**
 * The bar's figures for `{ from, to }`, the bar money taken in it, the till
 * today and the bridge between them. A failed period read rejects; a failed
 * till read gives `tillNow: null`, a failed read of collected money's moves
 * `taken: null` (and no bridge) and a failed bridge read `tillBridge: null`,
 * still with the period. The bridge is `loadBarTillBridge` over the period
 * read here; a page that does not show it passes `tillBridge: false`, which
 * skips its reads and changes no other figure. `tillShortfall` is
 * `loadBarTillBridge`'s and changes only the bridge (`tillNow` stays 0).
 */
export async function loadBarSummary(
  db: BarDb,
  clubId: string,
  range: { from: string; to: string },
  businessToday: string,
  { tillBridge: withTillBridge = true, tillShortfall = false }: { tillBridge?: boolean; tillShortfall?: boolean } = {},
): Promise<ClubBarSummary> {
  const { from, to } = range;
  const [rows, reserveMoves, shortageSalaryRows, tillNow, collectedMoves] = await Promise.all([
    loadFinanceReportRows(db, clubId, from, to, 'range'),
    fetchReserveMoves(db, clubId, from, to),
    // Shortages repaid from salary: in bar profit, never money left (shortage-charge-bar-cost-credit.md).
    fetchShortageSalaryRows(db, clubId, from, to),
    loadBarTillNow(db, clubId, businessToday),
    // Unknown (null) when it fails: what was taken and the bridge are then left out, the period stays.
    fetchCollectedMoneyMoves(db, clubId, from, to).catch(() => null),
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
  // The till starts on 1 December 2026 (`BAR_BALANCE_START`): a period that starts earlier is read against it from that day.
  const inTill = barSummaryInTill(input);
  const tillBridge = !withTillBridge || tillNow === null || collectedMoves === null
    ? null
    : await loadBarTillBridge(db, clubId, { range, period, inTill, tillNow, collectedMoves, tillShortfall }, businessToday).catch(() => null);
  return { period, tillNow, taken: collectedMoves && barMoneyTaken(collectedMoves, range), tillBridge };
}
