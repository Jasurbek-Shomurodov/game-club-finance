import type { SupabaseClient } from '@supabase/supabase-js';
import {
  barCollectable,
  collectedMovesFetchStart,
  isBarMove,
  periodIsTillBalance,
  tillBalanceSpan,
  whereaboutsDay,
  type CollectedMoneyMove,
} from '@/lib/calculations/collectedMoney';
import { collectedHeldByLine, type BarShareReads } from '@/lib/calculations/ownerWithdrawalPools';
import { fetchCollectedMoneyMoves, fetchCollectionBalances, fetchExpenseCategories } from '@/lib/supabase/moneyCollections';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { loadTillBalance, type TillBalance } from './moneyReport';
import { loadReserveSumsOn } from './reserve';

/**
 * Collected money held and the till (docs/plans/unified-repositories-use-cases.md,
 * slice 4b). The reads go through the collected money repository
 * (`src/lib/supabase/moneyCollections.ts`: `fetchCollectedMoneyMoves` is the one
 * reader of `get_collected_money_moves`, `fetchCollectionBalances` of
 * `get_collection_balances`), the figures through
 * `src/lib/calculations/moneyWhereaboutsView.ts`. Reports, the Collected page
 * and Owner Profit call these with the browser client; the Telegram report
 * reads its month's moves with the same reader and computes with the same view.
 */
export type MoneyWhereaboutsDb = SupabaseClient;

type Range = { from: string; to: string };

/** What Reports' "Where the money is" reads beside the period's own report. */
export interface MoneyWhereaboutsReads {
  /**
   * The till's balance per method and collected money's moves from the 1st of
   * the whereabouts day's month through it, when the period's own figures are
   * not that (`periodIsTillBalance`). Null when they are, or before 047.
   */
  tillBalance: TillBalance | null;
  /**
   * The owner reserve's sums at the end of the whereabouts day (`loadReserveSumsOn`),
   * for owners; null when it cannot be read or is not asked for.
   */
  reserveSums: number | null;
  /**
   * The bar till today (`get_collection_balances(...).bar.till`, 201/204/205,
   * the Collect form's figure, `loadBarTillNow`): `now` for "In the bar till now", and `onBalanceDay`
   * for "With the admin"'s Bar line, set only when the whereabouts day is
   * today (on an earlier day `bar.till` is what the till can give from then
   * on, not that day's balance). Null when it cannot be read (before 169, a
   * failed read) or the club has no bar activity (`barCollectable`, as the
   * Collect form shows its Bar row).
   */
  barTill: { now: number | null; onBalanceDay: number | null };
}

export const NO_MONEY_WHEREABOUTS_READS: MoneyWhereaboutsReads = {
  tillBalance: null,
  reserveSums: null,
  barTill: { now: null, onBalanceDay: null },
};

/**
 * "In the bar till now": `get_collection_balances(club, businessToday).bar.till`,
 * the one use case for the figure (Reports' card through `readMoneyWhereabouts`,
 * the bar money details page's line). Unknown (null) when the read fails, the
 * RPC is missing or the club has no bar activity (`barCollectable`).
 */
export async function loadBarTillNow(db: MoneyWhereaboutsDb, clubId: string, businessToday: string): Promise<number | null> {
  return fetchCollectionBalances(db, clubId, businessToday)
    .then((balances) => (barCollectable(balances) && balances ? balances.bar.till : null))
    .catch(() => null);
}

/**
 * The bar till today. Unknown (null) when the read fails or the club has no
 * bar activity: the cards then fall back to the period's figures and "With
 * the admin" to Game Club alone, as it does for an earlier day.
 */
async function loadBarTill(db: MoneyWhereaboutsDb, clubId: string, { day, businessToday }: { day: string; businessToday: string }): Promise<MoneyWhereaboutsReads['barTill']> {
  const now = await loadBarTillNow(db, clubId, businessToday);
  return { now, onBalanceDay: day === businessToday ? now : null };
}

/**
 * Reports' reads for "Where the money is" and "In the bar till now", started
 * together: the reserve's sums (owners), the till's balance (only when the
 * period is not already that span, so no snapshot is read twice) and the bar
 * till. A failed till-balance read rejects; the other two read as unknown.
 * `buildPeriodMoneyWhereabouts` turns them, with the period's own report, into the figures.
 */
export async function readMoneyWhereabouts(
  db: MoneyWhereaboutsDb,
  clubId: string,
  { period, businessToday, reserve }: { period: Range; businessToday: string; reserve: boolean },
): Promise<MoneyWhereaboutsReads> {
  const day = whereaboutsDay(period, businessToday);
  const [reserveSums, tillBalance, barTill] = await Promise.all([
    reserve ? loadReserveSumsOn(db, clubId, { day, businessToday }) : Promise.resolve(null),
    periodIsTillBalance(period, businessToday) ? Promise.resolve(null) : loadTillBalance(db, clubId, tillBalanceSpan(day)),
    loadBarTill(db, clubId, { day, businessToday }),
  ]);
  return { tillBalance, reserveSums, barTill };
}

/** The Collected page's rows for a period. */
export interface CollectedMoneyRows {
  /**
   * Collected money moves (169) through the period's end, from the 1st of its
   * first month (Game Club) or the bar's start (204, the bar carries across
   * months), whichever is earlier (`collectedMovesFetchStart`), so both
   * running balances are right; the lists and totals show only the period's own days.
   */
  moves: CollectedMoneyMove[];
  /** Everyone who moved collected money in the period: collectors, and who paid from it or moved it. */
  names: ReadonlyMap<string, string | null>;
  /** The category of each Game Club expense the period's collected money paid, by expense id. */
  categories: ReadonlyMap<string, string>;
}

export const EMPTY_COLLECTED_MONEY: CollectedMoneyRows = {
  moves: [],
  names: new Map(),
  categories: new Map(),
};

/**
 * The Collected page's reads: the moves, then the names of everyone in them
 * and the categories of the Game Club expenses the period's money paid.
 * `buildCollectedView` computes the page's figures from the moves. A superseded
 * load stops after the moves and returns the empty rows.
 */
export async function loadCollectedMoney(
  db: MoneyWhereaboutsDb,
  clubId: string,
  range: Range,
  { isCurrent }: { isCurrent?: () => boolean } = {},
): Promise<CollectedMoneyRows> {
  const moves = await fetchCollectedMoneyMoves(db, clubId, collectedMovesFetchStart(range.from), range.to);
  if (isCurrent && !isCurrent()) return EMPTY_COLLECTED_MONEY;
  const paidIds = moves.flatMap((move) => (move.kind === 'expense' && !isBarMove(move) && move.date >= range.from ? [move.id] : []));
  const [names, categories] = await Promise.all([
    fetchProfileNames(db, moves.flatMap((move) => (move.createdBy ? [move.createdBy] : []))),
    fetchExpenseCategories(db, clubId, paidIds),
  ]);
  return { moves, names, categories };
}

/**
 * Owner Profit's bar share reads (`barShareReadDates`): collected bar money on
 * each earlier month's withdrawal day and, for a past month, today, one
 * `get_collection_balances` read per date, all started together. A day the
 * database has nothing for reads as 0. `collectedHeldForMonth` turns them into
 * the month's share.
 */
export async function loadBarShareReads(
  db: MoneyWhereaboutsDb,
  clubId: string,
  dates: { months: readonly { month: string; date: string }[]; today: string | null },
): Promise<BarShareReads> {
  const barHeld = async (date: string) => collectedHeldByLine(await fetchCollectionBalances(db, clubId, date))?.bar ?? 0;
  const [heldToday, takeable] = await Promise.all([
    dates.today ? barHeld(dates.today) : null,
    Promise.all(dates.months.map(({ date }) => barHeld(date))),
  ]);
  return { heldToday, takeableByMonth: Object.fromEntries(dates.months.map(({ month }, index) => [month, takeable[index]])) };
}
