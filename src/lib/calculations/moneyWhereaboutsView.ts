import {
  adminHolds,
  collectedHeldNow,
  collectedMoneyHeld,
  collectedMovesWithin,
  collectedOutOfTill,
  collectedOutOfTillOn,
  isBarMove,
  moneyStillHeldByMethod,
  summarizeCollectedMoneyThrough,
  whereaboutsDay,
  type AdminHolds,
  type ByCollectedMethod,
  type CollectedMethod,
  type CollectedMoneyMove,
  type CollectedMoneySummary,
  type MoneyWhereabouts,
} from './collectedMoney';
import { moneyLeftByMethod, type MoneyReport } from './moneyReport';

/**
 * Collected money held and the till (docs/plans/unified-repositories-use-cases.md,
 * slice 4b), computed once: what the collector holds and what is still in the
 * admin's till on a day, per method and in total, and where the money is
 * (the till, collected money and the reserve). Reports' "Where the money is",
 * the Collected page's held card and the Telegram report's "У администратора"
 * all read these through here. Pure, so a page re-derives them from rows it
 * already read.
 *
 * Every figure counts only the moves `collectedMovesHeldOn` keeps for its day
 * (Game Club money from the 1st of the day's month, the bar's from
 * `BAR_BALANCE_START`), so it does not depend on how far back the moves were
 * read, as long as they reach the 1st of the day's month (the bar's held
 * figure: `BAR_BALANCE_START`).
 */

export interface MoneyWhereaboutsInput {
  /** YYYY-MM-DD: the day the places are counted at (a balance at its end). */
  day: string;
  /** Each Game Club method's money left from the 1st of `day`'s month through it (Reports' method cards). */
  left: Readonly<Record<CollectedMethod, number>>;
  /** Collected money's moves, reaching back at least to the 1st of `day`'s month. */
  collectedMoves: readonly CollectedMoneyMove[];
  /** The bar till on `day`, only where it is known (today): "With the admin" then adds it as a line of its own. */
  barTill?: number | null;
  /** Collected bar money held on `day`, only where it is known (today); shown beside the collected total, never in it (COL-R48). */
  barCollected?: number | null;
  /** What the reserve holds at the end of `day`; without it there is no `summary`. */
  reserve?: { sums: number; usd: number } | null;
}

export interface MoneyWhereaboutsView {
  day: string;
  /** What each Game Club method still has in the admin's till: money left less what collections took out of it (`collectedOutOfTillOn`). */
  tillByMethod: ByCollectedMethod;
  /** "With the admin": the Game Club till, and the bar till beside it when it is known (`adminHolds`). */
  till: AdminHolds;
  /**
   * What the collector holds per line (`collectedHeldNow`); `total` is Game Club alone. The `bar` line is right only
   * when the moves reach back to `BAR_BALANCE_START`: Reports and Telegram read from the 1st of the month and do
   * not show it (Reports shows `barCollected`).
   */
  collectedByMethod: ByCollectedMethod;
  /** Game Club collected money held: `collectedByMethod.total`. */
  collected: number;
  /** Collected bar money held, a figure apart that no total here counts; null when it is not known for `day`. */
  barCollected: number | null;
  /** The till, collected money and the reserve, and their total in sums (Telegram); null without the reserve. */
  summary: MoneyWhereabouts | null;
}

/** Where a club's money is at the end of `day`. */
export function buildMoneyWhereabouts({ day, left, collectedMoves, barTill = null, barCollected = null, reserve = null }: MoneyWhereaboutsInput): MoneyWhereaboutsView {
  const collectedByMethod = collectedHeldNow(collectedMoves, day);
  // Money left is before owner withdrawals: what the owner took from collected money (218) is in it, not in the till.
  const tillByMethod = moneyStillHeldByMethod(left, collectedOutOfTillOn(collectedMoves, day));
  return {
    day,
    tillByMethod,
    // The Game Club till and the bar till apart and together (owner's choice, 3 Dec 2026); Game Club alone without a bar till.
    till: adminHolds(tillByMethod.total, barTill),
    collectedByMethod,
    collected: collectedByMethod.total,
    barCollected,
    summary: reserve ? {
      kassa: tillByMethod.total,
      collected: collectedByMethod.total,
      reserveSums: reserve.sums,
      reserveUsd: reserve.usd,
      totalSums: tillByMethod.total + collectedByMethod.total + reserve.sums,
    } : null,
  };
}

/** The till's balance per method from the 1st of a day's month through it, and collected money's moves behind it (`loadTillBalance`). */
export interface TillBalanceRows {
  methods: MoneyReport['paymentMethods'];
  collectedMoves: readonly CollectedMoneyMove[];
}

/**
 * Reports' "Where the money is" for a period: at the end of its whereabouts
 * day (`whereaboutsDay`), from the till's own balance when the period is not
 * that span (`tillBalance`, read by `readMoneyWhereabouts`), else from the
 * period's own method cards and moves. The bar till joins "With the admin"
 * and collected bar money stands beside "Collected" only when that day is
 * today (`barTillOnDay`, `barCollectedOnDay`).
 */
export function buildPeriodMoneyWhereabouts(input: {
  period: { from: string; to: string };
  businessToday: string;
  /** The period's own method cards and collected moves (`loadMoneyReport`). */
  periodMethods: MoneyReport['paymentMethods'];
  periodCollectedMoves: readonly CollectedMoneyMove[];
  tillBalance: TillBalanceRows | null;
  barTillOnDay: number | null;
  barCollectedOnDay: number | null;
}): MoneyWhereaboutsView {
  return buildMoneyWhereabouts({
    day: whereaboutsDay(input.period, input.businessToday),
    left: moneyLeftByMethod(input.tillBalance?.methods ?? input.periodMethods),
    collectedMoves: input.tillBalance?.collectedMoves ?? input.periodCollectedMoves,
    barTill: input.barTillOnDay,
    barCollected: input.barCollectedOnDay,
  });
}

/**
 * A period's own collected money per method, for Reports' method breakdown:
 * what collections took out of each till in the period and did not give back
 * (`outOfTill`: held plus what the owner took home, 218) and what the period's
 * moves still hold (`held`, the dialog's "With the collector").
 */
export function periodCollectedMoney(
  moves: readonly CollectedMoneyMove[],
  range: { from: string; to: string },
): { outOfTill: ByCollectedMethod; held: ByCollectedMethod } {
  const within = collectedMovesWithin(moves, range);
  return { outOfTill: collectedOutOfTill(within), held: collectedMoneyHeld(within) };
}

/** The Collected page's figures for a period. */
export interface CollectedView {
  /** The period's collections and flows; `held` is the balance at its end (`summarizeCollectedMoneyThrough`). */
  summary: CollectedMoneySummary;
  /** The period reaches today: its money can still be paid out or moved on. */
  endsToday: boolean;
  /** The day the held card stands on: today, or the period's last day. */
  heldOn: string;
  /** What the collector holds at the end of `heldOn` (`collectedHeldNow`), the same figure as Reports' "Collected". */
  heldNow: ByCollectedMethod;
  /** Some move read is the bar's (201): the bar gets its own column. */
  showBar: boolean;
}

/** The Collected page's figures from the moves `loadCollectedMoney` read (from `collectedMovesFetchStart`). */
export function buildCollectedView(
  moves: readonly CollectedMoneyMove[],
  { range, businessToday }: { range: { from: string; to: string }; businessToday: string },
): CollectedView {
  const endsToday = range.to >= businessToday;
  const heldOn = endsToday ? businessToday : range.to;
  return {
    summary: summarizeCollectedMoneyThrough(moves, { from: range.from, to: range.to }),
    endsToday,
    heldOn,
    heldNow: collectedHeldNow(moves, heldOn),
    showBar: moves.some(isBarMove),
  };
}
