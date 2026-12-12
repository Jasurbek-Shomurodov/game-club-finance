/**
 * Where an owner withdrawal physically comes from (migration 218):
 *
 *   profit     an ordinary withdrawal of a month's profit, as before 218; it
 *              lowers neither the till nor collected money.
 *   collected  an ordinary withdrawal of that month (Game Club by method, or
 *              the bar) that also lowers what collected money holds on the day.
 *   reserve    money out of the reserve's sums; no month's profit counts it.
 *
 * The three are never added together: each has its own limit.
 */

import { wholeSumLimit } from '@/lib/withdrawalInput';
import { BAR_BALANCE_START, BAR_LINE, COLLECTED_METHODS, type CollectedLine, type CollectionBalances } from './collectedMoney';
import { allSourcesWithdrawable, ownerLeftToTake } from './ownerProfitSnapshot';
import { OWNER_WITHDRAWAL_PAYMENT_METHODS, type OwnerWithdrawal, type OwnerWithdrawalPaymentMethod, type OwnerWithdrawalSource } from '@/types';

export const WITHDRAWAL_POOLS = ['profit', 'collected', 'reserve'] as const;
export type WithdrawalPool = (typeof WITHDRAWAL_POOLS)[number];

/** The pool a recorded withdrawal came from: a reserve row (218), one from collected money, or month profit. */
export function withdrawalPool(row: Pick<OwnerWithdrawal, 'paid_from_collected'> & { source: string }): WithdrawalPool {
  if (row.source === 'reserve') return 'reserve';
  return row.paid_from_collected ? 'collected' : 'profit';
}

/** The last day of a YYYY-MM month. */
function monthEnd(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

/**
 * The day a withdrawal from collected money of `month` is dated: the business
 * today in the running month, a past month's last day, and null for a month
 * after today's (nothing can be taken from it yet). Game Club collected money
 * starts each month at zero, so last month's can be taken only with last month
 * picked, on its last day.
 */
export function collectedWithdrawalDate(month: string, businessToday: string): string | null {
  const current = businessToday.slice(0, 7);
  if (month > current) return null;
  return month === current ? businessToday : monthEnd(month);
}

/**
 * The lines a withdrawal from collected money can name on `date`: the Game Club
 * methods, then the bar from the day its collected money starts (204).
 */
export function collectedWithdrawalLines(
  methods: readonly OwnerWithdrawalPaymentMethod[],
  date: string | null,
): CollectedLine[] {
  return [...methods, ...(date && date >= BAR_BALANCE_START ? [BAR_LINE] : [])];
}

/**
 * What one collected line can give the owner: what collected money holds on
 * the day and every later one (get_collection_balances, already the database's
 * own limit), never more than the month still lets the owner take from that
 * method or the bar, in whole sums. Unknown balances give nothing.
 */
export function collectedWithdrawalLimit(
  line: CollectedLine | '',
  balances: CollectionBalances | null,
  monthLeft: { methods: Readonly<Record<OwnerWithdrawalPaymentMethod, number>>; bar: number },
): number {
  if (!line || !balances) return 0;
  const held = line === BAR_LINE ? balances.bar.collected : balances[line].collected;
  const month = line === BAR_LINE ? monthLeft.bar : monthLeft.methods[line] ?? 0;
  return wholeSumLimit(Math.max(0, Math.min(held, month)));
}

/** What the owner can take from the reserve: its sums (155), in whole sums, never below zero. */
export function reserveWithdrawalLimit(sumsHeld: number): number {
  return wholeSumLimit(Math.max(0, sumsHeld));
}

/**
 * What collected money holds per side on the balances' day (Owner Profit's pool
 * row, 218): the Game Club's methods together and the bar apart. The two sides
 * are never added. Unknown balances (not loaded, or before 169) give null, never zero.
 */
export function collectedHeldBySide(balances: CollectionBalances | null): Record<OwnerWithdrawalSource, number> | null {
  if (!balances) return null;
  return {
    game_club: COLLECTED_METHODS.reduce((sum, method) => sum + balances[method].collected, 0),
    bar: balances.bar.collected,
  };
}

/** What collected money holds per line on a day: each Game Club method and the bar. */
export type CollectedHeldByLine = Record<CollectedLine, number>;

/**
 * Nothing collected: a club or day with no collected money to read (before 169,
 * or the read answers unsupported). Month profit then stays what it was.
 */
export const NOTHING_COLLECTED: CollectedHeldByLine = { cash: 0, terminal: 0, card: 0, playstation: 0, bar: 0 };

/** Collected money per line from `get_collection_balances`; unknown balances give null, never zeros. */
export function collectedHeldByLine(balances: CollectionBalances | null): CollectedHeldByLine | null {
  if (!balances) return null;
  return {
    ...(Object.fromEntries(COLLECTED_METHODS.map((method) => [method, Math.max(0, balances[method].collected)])) as Record<(typeof COLLECTED_METHODS)[number], number>),
    bar: Math.max(0, balances.bar.collected),
  };
}

/**
 * One line's month profit that is not sitting in collected money: what the
 * month still lets the owner take from it, less what collected money holds for
 * it, never below zero, in whole sums. With nothing collected the line keeps
 * its figure exactly (never below zero), so a club without collected money
 * sees what it saw before.
 */
export function profitLeftOutsideCollected(left: number, held: number): number {
  const positive = Math.max(0, left);
  if (!(held > 0)) return positive;
  return wholeSumLimit(Math.max(0, positive - held));
}

/**
 * The part of collected bar money that belongs to `month`. The bar's collected
 * money is one running balance that never starts again on the 1st (204), so it
 * is counted once, oldest month first: walking the months from the day it
 * starts (`BAR_BALANCE_START`) up to `month`, each month's bar gives up
 * min(max(0, its bar left), what is still unassigned after earlier months took
 * their share). With 5 000 000 collected and October 5 000 000, November
 * 3 000 000 and December 2 000 000 left, October holds it all and November and
 * December keep their whole bar profit. `collectedBar` is what collected bar
 * money holds on the selected month's day (`collectedWithdrawalDate`).
 */
export function barCollectedShareForMonth(
  barLeftByMonth: Readonly<Record<string, number>>,
  collectedBar: number,
  month: string,
): number {
  let unassigned = Math.max(0, collectedBar);
  const start = BAR_BALANCE_START.slice(0, 7);
  const months = [...new Set([...Object.keys(barLeftByMonth), month])].filter((key) => key >= start && key <= month).sort();
  for (const key of months) {
    const share = Math.min(Math.max(0, barLeftByMonth[key] ?? 0), unassigned);
    if (key === month) return share;
    unassigned -= share;
  }
  return 0;
}

/** Whether any line of the month holds collected money (the bar by its own month's share). */
export function monthHoldsCollected(held: CollectedHeldByLine | null): boolean {
  return held !== null && Object.values(held).some((amount) => amount > 0);
}

/** One line of the breakdown: the part of what was left that sits in collected money, and the rest. */
export interface CollectedSplit {
  collected: number;
  left: number;
}

/**
 * The breakdown table's and side cards' split of each line (OWN-R05, OWN-R07):
 * per Game Club method, collected = min(max(0, the method's own left), its
 * collected money) and left = its left − collected; the Game Club row is the
 * sum of its methods' collected figures (its whole collected money without
 * methods, never more than its left), the bar likewise against its own month's
 * share. The rows then add up. The method picker keeps its capped limit
 * (`monthProfitOutsideCollected`).
 */
export function collectedBreakdown(input: {
  /** Each Game Club method's own month left (`gameClubWithdrawalsByMethod`); null before migration 142. */
  methods: readonly { method: OwnerWithdrawalPaymentMethod; available: number }[] | null;
  gameClub: number;
  bar: number;
  held: CollectedHeldByLine;
}): { methods: Record<OwnerWithdrawalPaymentMethod, CollectedSplit>; game_club: CollectedSplit; bar: CollectedSplit } {
  const split = (left: number, held: number): CollectedSplit => {
    const collected = Math.min(Math.max(0, left), Math.max(0, held));
    return { collected, left: left - collected };
  };
  const methods = Object.fromEntries(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [method, { collected: 0, left: 0 }])) as Record<OwnerWithdrawalPaymentMethod, CollectedSplit>;
  let gameClubCollected: number;
  if (input.methods) {
    for (const row of input.methods) methods[row.method] = split(row.available, input.held[row.method]);
    gameClubCollected = input.methods.reduce((sum, row) => sum + methods[row.method].collected, 0);
  } else {
    gameClubCollected = split(input.gameClub, COLLECTED_METHODS.reduce((sum, method) => sum + input.held[method], 0)).collected;
  }
  return {
    methods,
    game_club: { collected: gameClubCollected, left: input.gameClub - gameClubCollected },
    bar: split(input.bar, input.held.bar),
  };
}

/** Collected amounts are shown only to whoever may open /collected; others see month profit already without them. */
export function visibleCollected<T>(value: T, canSeeCollected: boolean): T | null {
  return canSeeCollected ? value : null;
}

/** Month profit net of collected money: what the "Month profit" pool holds and lets the owner take. */
export interface MonthProfitOutsideCollected {
  /** Per Game Club method: what the method can give outside collected money. */
  methods: Record<OwnerWithdrawalPaymentMethod, number>;
  /** What the Game Club side can give: its methods' figures, never more than its month balance (OWN-R10). */
  gameClub: number;
  bar: number;
  /** What "All" can give: the two sides, each from zero. */
  total: number;
  /** How `total` splits between the Game Club and the bar. */
  shares: [gameClub: number, bar: number];
  /** How much each figure went down because the money sits in collected money (before − after). */
  inCollected: { methods: Record<OwnerWithdrawalPaymentMethod, number>; game_club: number; bar: number };
}

/**
 * The month's profit that is NOT in collected money, so Month profit and
 * Collected money never show the same sums (owner, 12 Dec 2026). Per line:
 * `profitLeftOutsideCollected(line left, collected held for the line)`; each
 * Game Club method against the same method's collected money, the bar against
 * the bar's. The Game Club side is then limited the way OWN-R10 limits it
 * (`allSourcesWithdrawable` of the reduced methods and its month balance), and
 * the total is what the reduced lines can give together. The accounting
 * figures (earned, withdrawn, available) and the database's own limits are
 * untouched: this is what the page offers from month profit.
 *
 * Unknown collected money (`held` null: still loading, or its read failed)
 * gives null, never the figure with collected money left in it.
 */
export function monthProfitOutsideCollected(input: {
  /** The Game Club side's month balance (`available`, may be negative). */
  gameClub: number;
  /** The bar's month balance (`available`, may be negative). */
  bar: number;
  /** What each Game Club method can give (`availableForPaymentMethod`); null before migration 142. */
  methods: Readonly<Record<OwnerWithdrawalPaymentMethod, number>> | null;
  held: CollectedHeldByLine | null;
}): MonthProfitOutsideCollected | null {
  const { held } = input;
  if (!held) return null;
  const zeroMethods = () => Object.fromEntries(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [method, 0])) as Record<OwnerWithdrawalPaymentMethod, number>;
  const methods = zeroMethods();
  const methodsInCollected = zeroMethods();
  let gameClubBefore: number;
  let gameClub: number;
  if (input.methods) {
    for (const method of OWNER_WITHDRAWAL_PAYMENT_METHODS) {
      const left = Math.max(0, input.methods[method] ?? 0);
      methods[method] = profitLeftOutsideCollected(left, held[method]);
      methodsInCollected[method] = left - methods[method];
    }
    gameClubBefore = allSourcesWithdrawable(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => input.methods?.[method] ?? 0), input.gameClub, 0);
    gameClub = allSourcesWithdrawable(Object.values(methods), input.gameClub, 0);
  } else {
    // No methods (before 142): the side against all of its collected money.
    gameClubBefore = Math.max(0, input.gameClub);
    gameClub = profitLeftOutsideCollected(input.gameClub, COLLECTED_METHODS.reduce((sum, method) => sum + held[method], 0));
  }
  const bar = profitLeftOutsideCollected(input.bar, held.bar);
  const { total, shares } = ownerLeftToTake({ gameClub, bar });
  return {
    methods,
    gameClub,
    bar,
    total,
    shares,
    inCollected: { methods: methodsInCollected, game_club: gameClubBefore - gameClub, bar: Math.max(0, input.bar) - bar },
  };
}

/**
 * What the owner took out of collected money in a month (218), per side, from
 * that month's withdrawals marked `paid_from_collected` (each is dated inside
 * its profit month). Month-profit and reserve withdrawals are not counted; the
 * two sides are never added.
 */
export function collectedWithdrawnForMonth(
  rows: readonly (Pick<OwnerWithdrawal, 'amount' | 'period_month' | 'paid_from_collected'> & { source: string })[],
  month: string,
): Record<OwnerWithdrawalSource, number> {
  const totals: Record<OwnerWithdrawalSource, number> = { game_club: 0, bar: 0 };
  for (const row of rows) {
    if (!row.paid_from_collected || row.period_month.slice(0, 7) !== month) continue;
    if (row.source === 'game_club' || row.source === 'bar') totals[row.source] += Number(row.amount) || 0;
  }
  return totals;
}
