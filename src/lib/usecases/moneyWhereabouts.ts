import type { SupabaseClient } from '@supabase/supabase-js';
import {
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
import { loadBarMoneyNow, loadBarTillNow, type BarMoneyNow } from './bar';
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
   * The bar's cash today for "Bar money now", whatever period is picked
   * (`loadBarMoneyNow`): the till (`get_collection_balances(...).bar.shown_till`, 225,
   * the Collect form's "Bar till" header line, `loadBarTillNow`'s figure), collected bar
   * money held and how much the till is short by. Null when it cannot be read (before
   * 169, a failed read) or the club has no bar activity (`barCollectable`, as the
   * Collect form shows its Bar row).
   */
  barMoneyNow: BarMoneyNow | null;
  /**
   * `barMoneyNow`'s till for "With the admin"'s Bar line, set only when the
   * whereabouts day is today (on an earlier day the figure is capped by every
   * later day, not that day's balance).
   */
  barTillOnBalanceDay: number | null;
  /**
   * `barMoneyNow`'s collected bar money (`get_collection_balances(...).bar.collected`),
   * for "Collected"'s Bar line: known on the same terms as `barTillOnBalanceDay`. The moves read here start on the 1st of the month, so
   * they cannot give it: the bar's balance carries across months (204).
   */
  barCollectedOnBalanceDay: number | null;
}

export const NO_MONEY_WHEREABOUTS_READS: MoneyWhereaboutsReads = {
  tillBalance: null,
  reserveSums: null,
  barMoneyNow: null,
  barTillOnBalanceDay: null,
  barCollectedOnBalanceDay: null,
};

/** "In the bar till now" lives with the bar's other figures (`usecases/bar.ts`); re-exported for Reports' reads. */
export { loadBarTillNow };

/**
 * The bar's cash today, in its till and collected (`loadBarMoneyNow`). Unknown
 * (null) when the read fails or the club has no bar activity: the cards then
 * fall back to the period's figures and "With the admin" and "Collected" to
 * Game Club alone, as they do for an earlier day.
 */
async function loadBarNow(
  db: MoneyWhereaboutsDb,
  clubId: string,
  { day, businessToday }: { day: string; businessToday: string },
): Promise<Pick<MoneyWhereaboutsReads, 'barMoneyNow' | 'barTillOnBalanceDay' | 'barCollectedOnBalanceDay'>> {
  const barMoneyNow = await loadBarMoneyNow(db, clubId, businessToday);
  const onBalanceDay = day === businessToday ? barMoneyNow : null;
  return {
    barMoneyNow,
    barTillOnBalanceDay: onBalanceDay?.till ?? null,
    barCollectedOnBalanceDay: onBalanceDay?.collected ?? null,
  };
}

/**
 * Reports' reads for "Where the money is" and "Bar money now", started
 * together: the reserve's sums (owners), the till's balance (only when the
 * period is not already that span, so no snapshot is read twice) and the bar's
 * till and collected money (one read, and the till's flows only when it shows 0). A failed till-balance read rejects; the other two read as unknown.
 * `buildPeriodMoneyWhereabouts` turns them, with the period's own report, into the figures.
 */
export async function readMoneyWhereabouts(
  db: MoneyWhereaboutsDb,
  clubId: string,
  { period, businessToday, reserve }: { period: Range; businessToday: string; reserve: boolean },
): Promise<MoneyWhereaboutsReads> {
  const day = whereaboutsDay(period, businessToday);
  const [reserveSums, tillBalance, bar] = await Promise.all([
    reserve ? loadReserveSumsOn(db, clubId, { day, businessToday }) : Promise.resolve(null),
    periodIsTillBalance(period, businessToday) ? Promise.resolve(null) : loadTillBalance(db, clubId, tillBalanceSpan(day)),
    loadBarNow(db, clubId, { day, businessToday }),
  ]);
  return { tillBalance, reserveSums, ...bar };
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
