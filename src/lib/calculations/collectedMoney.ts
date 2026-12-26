/**
 * Collected money (migration 169): Game Club money a collector took out of the
 * admin's till. It sits apart from the till until it pays for something, goes
 * into the owner reserve, or the month ends (it stays that month's owner
 * profit). The till is a running balance across the month's days, so a bill
 * paid from three days of cash never reads as a negative day here.
 *
 *   till (still with the admin) = method money left - collected held - taken by the owner
 *   collected held              = collected - paid from collected - moved to reserve
 *                                 - taken by the owner
 *
 * Money left per method (Reports' cards) is unchanged: it is till + collected
 * held + what the owner took from collected money (218). Money left is before
 * owner withdrawals, so an owner withdrawal from collected money leaves it as
 * it is while it lowers what collected money holds; the till does not move.
 *
 * The bar (migration 201) has its own line, `bar`: its cash collected from the
 * bar till. It is never part of a Game Club figure: every `total` here is the
 * Game Club methods alone, and `bar` stands beside it. Unlike Game Club money,
 * the bar till and collected bar money never start again on the 1st (204):
 * they are one running balance from `BAR_BALANCE_START`.
 */

import { previousYearMonth } from '@/lib/utils';
import { wholeSumLimit } from '@/lib/withdrawalInput';

/** The Game Club payment methods collected money holds. */
export const COLLECTED_METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;
export type CollectedMethod = (typeof COLLECTED_METHODS)[number];

/** The bar's line of collected money (201): bar cash, kept apart from every Game Club total. */
export const BAR_LINE = 'bar' as const;
/** A line of collected money: a Game Club method, or the bar. */
export type CollectedLine = CollectedMethod | typeof BAR_LINE;

/**
 * The day the bar till and collected bar money start counting (230): the
 * owner's decision of 23 Dec 2026, "from the december 1 let's do the
 * calculation for all bar money" (219 started them on 1 July). From it they
 * are one running balance, never reset on the 1st; Game Club money still
 * starts each month at zero. What the bar took in and paid before it is in no
 * till, except what the owner carried over into that month
 * (`BAR_CARRIED_FROM_MONTH`), which the till holds from this day on; while every period's own bar figures (sales, stock bought, bar profit,
 * bar left) count it as before.
 */
export const BAR_BALANCE_START = '2026-12-01';

/**
 * The month whose carried-over bar profit the till opens with (234, the
 * owner's decision of 25 Dec 2026): the one before `BAR_BALANCE_START`. A
 * later month's carryover moves nothing, the till holds that money already.
 */
export const BAR_CARRIED_FROM_MONTH = previousYearMonth(BAR_BALANCE_START.slice(0, 7));

/**
 * When a day's own collections began to be marked (`money_collections.own_day`,
 * 249). The collections made before it were made by closing a day, each dated
 * that day, so they count as its own without the mark. The same moment as `v_marked_from` in
 * `get_day_close_ledger` (250).
 */
export const COLLECTIONS_MARKED_FROM = '2026-12-26T12:52:00Z';

/**
 * The first day bar money can be collected: a bar collection, and anything
 * paid from collected bar money, is never dated earlier (the 230 check
 * constraints). The Collect form offers no Bar row before it.
 */
export const BAR_COLLECTED_START = '2026-12-01';

export function isCollectedMethod(value: unknown): value is CollectedMethod {
  return typeof value === 'string' && (COLLECTED_METHODS as readonly string[]).includes(value);
}

export function isCollectedLine(value: unknown): value is CollectedLine {
  return value === BAR_LINE || isCollectedMethod(value);
}

/** One move of collected money, as get_collected_money_moves returns it. */
export interface CollectedMoneyMove {
  /**
   * collect: taken from the till (positive). expense / reserve: paid out of
   * collected money (negative). withdrawal: the owner took it home (218, negative).
   */
  kind: 'collect' | 'expense' | 'reserve' | 'withdrawal';
  /** A collection's request id (its rows share it), an expense id, a reserve entry id or an owner withdrawal id. */
  id: string;
  date: string;
  /** A Game Club method, or `bar` for the bar's cash (201). */
  method: CollectedLine;
  amount: number;
  comment: string | null;
  createdBy: string | null;
  createdAt: string;
  /**
   * A collect that is its day's own (`money_collections.own_day`, 249, or made before `COLLECTIONS_MARKED_FROM`): it paid off that day, not the oldest one.
   * Set only by `fetchCollectedMoneyMovesWithOwnDays`.
   */
  ownDay?: boolean;
}

/**
 * Amounts per line. `total` is the Game Club methods alone; `bar` is the
 * bar's own figure and is never added into it.
 */
export type ByCollectedMethod = Record<CollectedMethod, number> & { bar: number; total: number };

export const NO_COLLECTED_MONEY: ByCollectedMethod = { cash: 0, terminal: 0, card: 0, playstation: 0, bar: 0, total: 0 };

/** Whether a move is the bar's (201) rather than Game Club money. */
export function isBarMove(move: Pick<CollectedMoneyMove, 'method'>): boolean {
  return move.method === BAR_LINE;
}

/** The Game Club moves alone, for figures that sum every move (charts, day totals). */
export function gameClubCollectedMoves<T extends Pick<CollectedMoneyMove, 'method'>>(moves: readonly T[]): T[] {
  return moves.filter((move) => !isBarMove(move));
}

/** One collect: every method a collector took in a single save. */
export interface CollectionGroup extends ByCollectedMethod {
  id: string;
  date: string;
  createdAt: string;
  createdBy: string | null;
  comment: string | null;
}

export interface CollectedMoneySummary {
  collected: ByCollectedMethod;
  /** Expenses paid from collected money (positive figures). */
  spent: ByCollectedMethod;
  /** Moved into the owner reserve (positive figures). */
  toReserve: ByCollectedMethod;
  /** Taken home by the owner as an owner withdrawal (218, positive figures). */
  taken: ByCollectedMethod;
  /**
   * Still with the collector: collected - spent - toReserve - taken. Collected money
   * resets each month, so for moves spanning months use
   * `summarizeCollectedMoneyThrough`, whose `held` is the last month's alone.
   */
  held: ByCollectedMethod;
  /** Newest first. */
  collections: CollectionGroup[];
}

/** Adds an amount to its line; only a Game Club method counts in `total`. */
function add(sum: ByCollectedMethod, method: CollectedLine, amount: number): ByCollectedMethod {
  if (method === BAR_LINE) return { ...sum, bar: sum.bar + amount };
  return { ...sum, [method]: sum[method] + amount, total: sum.total + amount };
}

/** Every line, the Game Club methods first and the bar last. */
const LINES: readonly CollectedLine[] = [...COLLECTED_METHODS, BAR_LINE];

export function summarizeCollectedMoney(moves: readonly CollectedMoneyMove[]): CollectedMoneySummary {
  let collected = NO_COLLECTED_MONEY;
  let spent = NO_COLLECTED_MONEY;
  let toReserve = NO_COLLECTED_MONEY;
  let taken = NO_COLLECTED_MONEY;
  const groups = new Map<string, CollectionGroup>();
  for (const move of moves) {
    if (move.kind === 'collect') {
      collected = add(collected, move.method, move.amount);
      const group = groups.get(move.id) ?? {
        ...NO_COLLECTED_MONEY,
        id: move.id,
        date: move.date,
        createdAt: move.createdAt,
        createdBy: move.createdBy,
        comment: move.comment,
      };
      groups.set(move.id, { ...group, ...add(group, move.method, move.amount) });
    } else if (move.kind === 'expense') {
      spent = add(spent, move.method, -move.amount);
    } else if (move.kind === 'withdrawal') {
      taken = add(taken, move.method, -move.amount);
    } else {
      toReserve = add(toReserve, move.method, -move.amount);
    }
  }
  const held = LINES.reduce(
    (sum, method) => add(sum, method, collected[method] - spent[method] - toReserve[method] - taken[method]),
    NO_COLLECTED_MONEY,
  );
  const collections = [...groups.values()].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  return { collected, spent, toReserve, taken, held, collections };
}

/**
 * The moves behind what collected money holds on `day`. Game Club money:
 * from the 1st of its month through it (it starts each month at zero, 169, so
 * a move of an earlier month holds nothing any more). The bar: every move from
 * `BAR_BALANCE_START` through it (204, never reset).
 */
export function collectedMovesHeldOn(moves: readonly CollectedMoneyMove[], day: string): CollectedMoneyMove[] {
  const monthStart = `${day.slice(0, 7)}-01`;
  return moves.filter((move) => move.date <= day && move.date >= (isBarMove(move) ? BAR_BALANCE_START : monthStart));
}

/**
 * The first day to fetch collected money's moves from for a period starting
 * on `from`: the 1st of its month for Game Club money, and `BAR_BALANCE_START`
 * for the bar, whose balance carries across months (204), whichever is earlier.
 * One request then holds every move both running balances need.
 */
export function collectedMovesFetchStart(from: string): string {
  const monthStart = `${from.slice(0, 7)}-01`;
  return monthStart < BAR_BALANCE_START ? monthStart : BAR_BALANCE_START;
}

/** The moves dated within a period, first and last day included. */
export function collectedMovesWithin(
  moves: readonly CollectedMoneyMove[],
  range: { from: string; to: string },
): CollectedMoneyMove[] {
  return moves.filter((move) => move.date >= range.from && move.date <= range.to);
}

/**
 * Bar money taken in a period: the bar collections dated in it, first and last
 * day included. Not what they paid for since, what went into the reserve or
 * what the owner took home. The one formula behind `loadBarSummary`'s `taken`
 * and the till bridge's `collected` line; the Collected page's own summary
 * (`summarizeCollectedMoneyThrough(...).collected.bar`) gives the same number.
 */
export function barMoneyTaken(
  moves: readonly Pick<CollectedMoneyMove, 'kind' | 'method' | 'date' | 'amount'>[],
  range: { from: string; to: string },
): number {
  return moves.reduce(
    (sum, move) => (move.kind === 'collect' && isBarMove(move) && move.date >= range.from && move.date <= range.to ? sum + move.amount : sum),
    0,
  );
}

/**
 * A period's collected money, as Reports shows it: what was collected, spent
 * and moved to the reserve, and the collections, count only moves dated
 * within the period, but `held` is what is left on its last day
 * (`collectedMovesHeldOn`), the same span as the method cards' money left.
 * `moves` may reach back before the period (to `collectedMovesFetchStart`);
 * the bar's `held` is right only when they reach `BAR_BALANCE_START`.
 */
export function summarizeCollectedMoneyThrough(
  moves: readonly CollectedMoneyMove[],
  range: { from: string; to: string },
): CollectedMoneySummary {
  const summary = summarizeCollectedMoney(collectedMovesWithin(moves, range));
  return { ...summary, held: summarizeCollectedMoney(collectedMovesHeldOn(moves, range.to)).held };
}

/**
 * What a method still has in the admin's till: its money left minus what
 * collections took out of it (`collectedOutOfTill`: what collected money holds
 * plus what the owner took home from it, 218).
 */
export function moneyStillHeld(left: number, outOfTill: number): number {
  return left - outOfTill;
}

/**
 * What each method still has in the admin's till, and all of them together:
 * Reports' "With the admin" card. `left` is each method's money left for the
 * month so far (Reports' method cards), `outOfTill` what collections took out
 * of it over the same days and did not spend or move to the reserve
 * (`collectedOutOfTill`).
 */
export function moneyStillHeldByMethod(
  left: Readonly<Record<CollectedMethod, number>>,
  outOfTill: ByCollectedMethod,
): ByCollectedMethod {
  // Game Club methods only: the bar's till is not part of "With the admin".
  return COLLECTED_METHODS.reduce(
    (sum, method) => add(sum, method, moneyStillHeld(left[method], outOfTill[method])),
    NO_COLLECTED_MONEY,
  );
}

/** Where the money is: the three places of Reports' "Where the money is", and their sum (`buildMoneyWhereabouts`, moneyWhereaboutsView.ts). */
export interface MoneyWhereabouts {
  /** Still in the admin's till (Reports' "With the admin"). */
  kassa: number;
  /** Game Club money taken out by a collector and not yet spent or put into the reserve (the bar's is not in it). */
  collected: number;
  /** The owner reserve's sums, both sides, without its dollars (155). */
  reserveSums: number;
  /** Dollars in the reserve's USD account (143); never converted into sums. */
  reserveUsd: number;
  /** kassa + collected + reserveSums; the dollars stay apart. */
  totalSums: number;
}

/** What collected money still holds per method after `moves` (collected - spent - moved to the reserve - taken by the owner). */
export function collectedMoneyHeld(moves: readonly CollectedMoneyMove[]): ByCollectedMethod {
  return summarizeCollectedMoney(moves).held;
}

/**
 * What collections took out of the till after `moves` and is not back in any
 * method's money left: what collected money holds plus what the owner took
 * home from it (218). Money left is before owner withdrawals, so the till is
 * money left minus this, never minus `held` alone.
 */
export function collectedOutOfTill(moves: readonly CollectedMoneyMove[]): ByCollectedMethod {
  const { held, taken } = summarizeCollectedMoney(moves);
  return LINES.reduce((sum, method) => add(sum, method, held[method] + taken[method]), NO_COLLECTED_MONEY);
}

/**
 * What the collector holds today, per method: the business month's moves
 * through `today` (Game Club money starts each month at zero), and the bar's
 * from `BAR_BALANCE_START` (204). `moves` may reach further back. The figure
 * Reports' "Collected" card shows (its Game Club total) and the Collected
 * page's "With the collector now" card, so both always agree.
 */
export function collectedHeldNow(moves: readonly CollectedMoneyMove[], today: string): ByCollectedMethod {
  return collectedMoneyHeld(collectedMovesHeldOn(moves, today));
}

/** `collectedOutOfTill` over the moves `collectedHeldNow` counts on `today`. */
export function collectedOutOfTillOn(moves: readonly CollectedMoneyMove[], today: string): ByCollectedMethod {
  return collectedOutOfTill(collectedMovesHeldOn(moves, today));
}

/** Moves from the RPC payload, or none when it is missing or malformed (before migration 169). */
export function parseCollectedMoneyMoves(value: unknown): CollectedMoneyMove[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): CollectedMoneyMove[] => {
    const row = raw as Record<string, unknown> | null;
    if (!row || (row.kind !== 'collect' && row.kind !== 'expense' && row.kind !== 'reserve' && row.kind !== 'withdrawal')) return [];
    if (typeof row.id !== 'string' || typeof row.date !== 'string' || !isCollectedLine(row.method)) return [];
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) return [];
    return [{
      kind: row.kind,
      id: row.id,
      date: row.date,
      method: row.method,
      amount,
      comment: typeof row.comment === 'string' ? row.comment : null,
      createdBy: typeof row.created_by === 'string' ? row.created_by : null,
      createdAt: typeof row.created_at === 'string' ? row.created_at : '',
    }];
  });
}

/** What the till and collected money can give per line on a day, from get_collection_balances. */
export type CollectionBalances = Record<CollectedMethod, { till: number; collected: number }> & {
  /**
   * The bar (201), zeros before 201: `till` is what a bar collection may take
   * from the day on (205: stock bought after the last counted day is added
   * back, so earlier counted days can be collected while a count is open);
   * `shownTill` what the bar till holds, every stock purchase taken off on
   * its own day ("In the bar till now", 225; `till` before 225); collected
   * bar money; and the month's bar sales through the day.
   */
  bar: { till: number; shownTill: number; collected: number; monthSales: number };
};

export function parseCollectionBalances(value: unknown): CollectionBalances | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, { till?: unknown; shown_till?: unknown; collected?: unknown; month_sales?: unknown } | undefined>;
  const read = (entry: { till?: unknown; collected?: unknown } | undefined) => ({
    till: Math.max(0, Number(entry?.till) || 0),
    collected: Math.max(0, Number(entry?.collected) || 0),
  });
  // The bar in whole sums: its till can hold a fraction (a fractional stock cost) and a collection is whole.
  const bar = read(row.bar);
  // Before migration 225 the reply has no shown till: the till then shows what a collection may take, as it did.
  const shownTill = row.bar?.shown_till === undefined || row.bar.shown_till === null ? bar.till : Math.max(0, Number(row.bar.shown_till) || 0);
  const result = {
    bar: {
      till: wholeSumLimit(bar.till),
      shownTill: wholeSumLimit(shownTill),
      collected: wholeSumLimit(bar.collected),
      monthSales: Math.max(0, Number(row.bar?.month_sales) || 0),
    },
  } as CollectionBalances;
  for (const method of COLLECTED_METHODS) result[method] = read(row[method]);
  return result;
}

/**
 * Whether the Collect form offers the bar row (201): the bar till or collected
 * bar money holds something, or the bar sold something this month.
 */
export function barCollectable(balances: CollectionBalances | null): boolean {
  return Boolean(balances && (balances.bar.till > 0 || balances.bar.collected > 0 || balances.bar.monthSales > 0));
}

/** What the admin holds: the Game Club till and the bar till on lines of their own, and both together. */
export interface AdminHolds {
  gameClub: number;
  /** Null when the bar till is not known (before 169/201, or it could not be read): then `total` is Game Club alone. */
  bar: number | null;
  total: number;
}

/**
 * The one place Game Club and bar money are added together (owner's choice, 3
 * Dec 2026, slice 6 of docs/plans/bar-money-collection.md): the Collect form's
 * "The admin holds now" and Reports' "With the admin" show the Game Club till
 * and the bar till as two lines and their total. Every other Game Club total
 * stays Game Club only.
 */
export function adminHolds(gameClub: number, bar: number | null): AdminHolds {
  return { gameClub, bar, total: gameClub + (bar ?? 0) };
}

/** The bar till's two figures on the Collect form (slice 4 of docs/plans/one-bar-use-case.md). */
export interface CollectBarTill {
  /** What "The admin holds now" shows for the bar: the till as shown everywhere ("In the bar till now"). */
  header: number;
  /** What a bar collection may take: the prefill cap, the typed limit, "Can be collected" and "Take all". */
  canCollect: number;
}

/**
 * Which bar till the Collect form shows where: the header shows `shownTill`
 * (225: every stock purchase taken off on its own day), while what can be
 * collected stays `till` (205: stock bought after the last counted day is
 * added back, so older leftovers can be taken while a count is open). Before
 * 225 `parseCollectionBalances` sets `shownTill` to `till`, so both agree.
 */
export function collectBarTill(balances: Pick<CollectionBalances, 'bar'>): CollectBarTill {
  return { header: balances.bar.shownTill, canCollect: balances.bar.till };
}

/**
 * Whether the stock purchase form offers paying from collected bar money
 * (203): only to whoever may pay from collected money (the `collection`
 * feature or the owner), while it holds something on the purchase's day, or
 * once chosen, so a date change never hides the choice that is in force.
 */
export function offersCollectedBarPurchase(
  canPayFromCollected: boolean,
  balances: CollectionBalances | null,
  chosen: boolean,
): boolean {
  if (!canPayFromCollected) return false;
  return chosen || (balances?.bar.collected ?? 0) > 0;
}

/**
 * Whether a purchase costs more than collected bar money holds on its day
 * (the database refuses it, 203). Unknown balances (before 201) never block:
 * the database decides.
 */
export function exceedsCollectedBar(cost: number, balances: CollectionBalances | null): boolean {
  return balances !== null && cost > balances.bar.collected;
}

/**
 * What a Game Club method can pay out of the till on a date: the month's money
 * left for the method, capped by what the till holds on that day and every
 * later one (get_collection_balances). The database refuses an expense or an
 * exchange that would leave the till negative on any day (146, 169), and money
 * already collected is no longer in the till, so the month figure alone offers
 * too much. Without a till figure (dollars, or before migration 169) the month
 * figure stands; without a month figure (before 125) nothing is limited.
 */
export function tillSpendableAmount(
  monthLeft: number | null,
  balances: CollectionBalances | null,
  method: string,
): number | null {
  if (monthLeft === null) return null;
  const till = balances && isCollectedMethod(method) ? balances[method].till : null;
  return till === null ? monthLeft : Math.min(monthLeft, till);
}

/** One line of the collected money ledger: a collect (every method of one save), an expense, a move to the reserve, or an owner withdrawal (218). */
export interface CollectedLedgerEntry extends ByCollectedMethod {
  kind: CollectedMoneyMove['kind'];
  id: string;
  date: string;
  createdAt: string;
  createdBy: string | null;
  comment: string | null;
  /** What collected money held, the Game Club methods together, once this line was saved. */
  heldAfter: number;
  /** What collected bar money held once this line was saved; never part of `heldAfter`. */
  barHeldAfter: number;
}

/**
 * Every move of collected money as ledger lines, newest first. Amounts are
 * signed (a collect adds, an expense, a reserve move or an owner withdrawal takes away) and each
 * line carries the running balances: Game Club's starts again at zero each
 * month (it resets on the 1st), the bar's never does (204). Both end at the
 * summary's held figures.
 */
export function buildCollectedLedger(moves: readonly CollectedMoneyMove[]): CollectedLedgerEntry[] {
  const lines = new Map<string, CollectedLedgerEntry>();
  for (const move of moves) {
    const key = `${move.kind}:${move.id}`;
    const line = lines.get(key) ?? {
      ...NO_COLLECTED_MONEY,
      kind: move.kind,
      id: move.id,
      date: move.date,
      createdAt: move.createdAt,
      createdBy: move.createdBy,
      comment: move.comment,
      heldAfter: 0,
      barHeldAfter: 0,
    };
    lines.set(key, { ...line, ...add(line, move.method, move.amount) });
  }
  const oldestFirst = [...lines.values()].sort((a, b) => (
    a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  ));
  let held = 0;
  // The bar's balance carries across months (204): only Game Club's restarts on the 1st.
  let barHeld = 0;
  let month = '';
  return oldestFirst.map((line) => {
    if (line.date.slice(0, 7) !== month) {
      month = line.date.slice(0, 7);
      held = 0;
    }
    held += line.total;
    if (line.date >= BAR_BALANCE_START) barHeld += line.bar;
    return { ...line, heldAfter: held, barHeldAfter: barHeld };
  }).reverse();
}

/**
 * The ledger lines dated within a period. The running balances are still
 * counted from every move given (Game Club's restarting each month, the
 * bar's from `BAR_BALANCE_START`), so a line's `heldAfter` and `barHeldAfter`
 * are what collected money really held then, given moves from
 * `collectedMovesFetchStart`.
 */
export function buildCollectedLedgerWithin(
  moves: readonly CollectedMoneyMove[],
  range: { from: string; to: string },
): CollectedLedgerEntry[] {
  return buildCollectedLedger(moves).filter((line) => line.date >= range.from && line.date <= range.to);
}

/** What one person collected over the period. */
export interface CollectorTotal extends ByCollectedMethod {
  /** The collector's user id, or null when it is not known. */
  collectorId: string | null;
  count: number;
  lastDate: string;
}

/** Collections summed per collector, the largest Game Club total first, then the largest bar figure. */
export function summarizeByCollector(collections: readonly CollectionGroup[]): CollectorTotal[] {
  const byCollector = new Map<string | null, CollectorTotal>();
  for (const group of collections) {
    const current = byCollector.get(group.createdBy) ?? {
      ...NO_COLLECTED_MONEY,
      collectorId: group.createdBy,
      count: 0,
      lastDate: group.date,
    };
    const next = LINES.reduce((sum, method) => add(sum, method, group[method]), current as ByCollectedMethod);
    byCollector.set(group.createdBy, {
      ...current,
      ...next,
      count: current.count + 1,
      lastDate: group.date > current.lastDate ? group.date : current.lastDate,
    });
  }
  return [...byCollector.values()].sort((a, b) => b.total - a.total || b.bar - a.bar || b.lastDate.localeCompare(a.lastDate));
}

/** Per-line sums of some ledger lines or collections, e.g. the ones a filter leaves; `total` stays Game Club only. */
export function sumCollectedRows(rows: ReadonlyArray<ByCollectedMethod>): ByCollectedMethod {
  return rows.reduce(
    (sum, row) => LINES.reduce((acc, method) => add(acc, method, row[method]), sum),
    NO_COLLECTED_MONEY,
  );
}

/**
 * The day Reports' "Where the money is" stands on for a period: its last day,
 * or today when it reaches today (nothing is dated later). The till, collected
 * money and the reserve are places that hold money, so they are balances at
 * the end of that day, never a period's flows, which can read below zero.
 */
export function whereaboutsDay(range: { from: string; to: string }, today: string): string {
  return range.to >= today ? today : range.to;
}

/**
 * The days a Game Club till's balance on `day` counts: from the 1st of its
 * month through it (Game Club's till and collected money start each month at
 * zero; the bar's carry on, 204, and are not counted from this span).
 */
export function tillBalanceSpan(day: string): { from: string; to: string } {
  return { from: `${day.slice(0, 7)}-01`, to: day };
}

/**
 * Whether a period's own method figures already are the till's balance on its
 * whereabouts day: it starts on the 1st of that day's month and runs through it.
 */
export function periodIsTillBalance(range: { from: string; to: string }, today: string): boolean {
  const day = whereaboutsDay(range, today);
  return range.from === tillBalanceSpan(day).from && range.to >= day;
}

/** The slice of collected money moved into the reserve. Never an expense category. */
export const COLLECTED_TO_RESERVE_KEY = 'reserve';
/** The slice of collected money the owner took home (218). Never an expense category. */
export const COLLECTED_TAKEN_KEY = 'owner_withdrawal';

/**
 * Where collected Game Club money went, largest first: each expense category
 * it paid (by the expense's category in `categoryById`, `other` when unknown),
 * one `COLLECTED_TO_RESERVE_KEY` slice for what moved to the reserve and one
 * `COLLECTED_TAKEN_KEY` slice for what the owner took home (218).
 * Counts every move it is given, so pass the period's moves; the bar's (201)
 * are left out, as in every Game Club figure here.
 */
export function collectedSpendingByCategory(
  moves: readonly CollectedMoneyMove[],
  categoryById: ReadonlyMap<string, string>,
): Array<{ category: string; value: number }> {
  const totals = new Map<string, number>();
  for (const move of gameClubCollectedMoves(moves)) {
    if (move.kind === 'collect') continue;
    const key = move.kind === 'reserve' ? COLLECTED_TO_RESERVE_KEY
      : move.kind === 'withdrawal' ? COLLECTED_TAKEN_KEY
        : categoryById.get(move.id) ?? 'other';
    totals.set(key, (totals.get(key) ?? 0) - move.amount);
  }
  return [...totals.entries()]
    .filter(([, value]) => value > 0)
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);
}
