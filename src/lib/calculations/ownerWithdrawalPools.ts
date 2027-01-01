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
import { BAR_BALANCE_START, BAR_COLLECTED_START, BAR_LINE, COLLECTED_METHODS, type CollectedLine, type CollectionBalances } from './collectedMoney';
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
 * own limit; the bar's less what the bar till is short by, 255), never more than the month still lets the owner take from that
 * method or the bar, in whole sums: exactly what migration 218 enforces. The
 * bar is not capped by the month's share of collected bar money
 * (`barCollectedShareForMonth`): that share only decides what the month
 * card names as already collected and what Month profit's limit counts out, and
 * the page offers what the database accepts
 * (qa 2026-12-12). Each withdrawal is still one month's: the database refuses one
 * above the month's left, and once it is booked the month's left, and with it
 * both pools' offers, goes down. Unknown balances give nothing.
 */
export function collectedWithdrawalLimit(
  line: CollectedLine | '',
  balances: CollectionBalances | null,
  monthLeft: { methods: Readonly<Record<OwnerWithdrawalPaymentMethod, number>>; bar: number },
): number {
  if (!line || !balances) return 0;
  const held = line === BAR_LINE ? balances.bar.collectedSpendable : balances[line].collected;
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

/** The first month bar money can be collected in (`BAR_COLLECTED_START`): no earlier month has a share. */
const BAR_COLLECTED_START_MONTH = BAR_COLLECTED_START.slice(0, 7);

/** The YYYY-MM month after `month`. */
function nextMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`;
}

/**
 * The part of collected bar money that belongs to `month` (what the month card
 * names as already collected and Month profit's limit counts out; never the
 * collected bar limit, `collectedWithdrawalLimit`). The bar's collected money is one running balance
 * that never starts again on the 1st (204), so it is counted once, oldest month
 * first: walking the months from the first one bar money can be collected in
 * (`BAR_COLLECTED_START`) up to `month`,
 *
 *   share(M) = max(0, min(max(0, M's bar left), unassigned, takeable(M) − earlier shares))
 *
 * where `takeable(M)` is the collected bar money held from M's withdrawal day
 * (`collectedWithdrawalDate`) on, which is what get_collection_balances gives
 * for the bar on that day and what the database lets M take from Collected (218
 * dates a collected withdrawal inside its month and
 * assert_collected_never_negative checks that day and every later one), and
 * `unassigned` is the balance held on the business today (`heldToday`) less the
 * shares already given. A month never counts as collected what it could never
 * take from Collected: money collected after an older month closed belongs to a
 * later month, and money an older month's share already counts is not counted
 * again (qa 2026-12-12). Months missing from `takeableByMonth` take nothing.
 * Example: December 2 000 000, January 1 000 000 and February 3 000 000 left,
 * 3 000 000 collected on 10 February (takeable 0, 0, 3 000 000): shares 0, 0
 * and 3 000 000. A month before `BAR_COLLECTED_START` has none.
 */
export function barCollectedShareForMonth(input: {
  /** Each month's bar left (`available`), keyed YYYY-MM. */
  barLeftByMonth: Readonly<Record<string, number>>;
  /** Each month's takeable collected bar money (see above), keyed YYYY-MM. */
  takeableByMonth: Readonly<Record<string, number>>;
  /** Collected bar money held on the business today. */
  heldToday: number;
  month: string;
}): number {
  const { barLeftByMonth, takeableByMonth, month } = input;
  const held = Math.max(0, input.heldToday);
  let given = 0;
  const months = [...new Set([...Object.keys(barLeftByMonth), month])]
    .filter((key) => key >= BAR_COLLECTED_START_MONTH && key <= month)
    .sort();
  for (const key of months) {
    const takeable = Math.max(0, takeableByMonth[key] ?? 0) - given;
    const share = Math.max(0, Math.min(Math.max(0, barLeftByMonth[key] ?? 0), held - given, takeable));
    if (key === month) return share;
    given += share;
  }
  return 0;
}

/**
 * The days collected balances are read on for the bar's share of `month`
 * (`barCollectedShareForMonth`), besides the month's own withdrawal day
 * (`collectedWithdrawalDate`, read for everything else): each earlier month's
 * withdrawal day from the first month bar money can be collected in, for its
 * takeable, and the business today when the month's own day is an earlier one.
 * Nothing for a month before bar money can be collected, or after today's.
 */
export function barShareReadDates(month: string, businessToday: string): { months: { month: string; date: string }[]; today: string | null } {
  const ownDate = collectedWithdrawalDate(month, businessToday);
  if (!ownDate || month < BAR_COLLECTED_START_MONTH) return { months: [], today: null };
  const months: { month: string; date: string }[] = [];
  for (let key = BAR_COLLECTED_START_MONTH; key < month; key = nextMonth(key)) {
    months.push({ month: key, date: collectedWithdrawalDate(key, businessToday) ?? businessToday });
  }
  return { months, today: ownDate === businessToday ? null : businessToday };
}

/** Collected bar money per earlier month's withdrawal day and on today (`barShareReadDates`); null where a read had nothing. */
export interface BarShareReads {
  takeableByMonth: Record<string, number>;
  /** Null when the month's own day is today: its own read is today's. */
  heldToday: number | null;
}

/**
 * What collected money holds for one month's lines (what Owner Profit's
 * Month profit withdrawal counts out, and the collected part its side cards and
 * breakdown name; not the collected limits, `collectedWithdrawalLimit`): each Game Club method as read on the month's own
 * day (`onDay`, on `collectedWithdrawalDate`: its collected money starts each
 * month at zero), and the bar's share of its running balance
 * (`barCollectedShareForMonth`), from the month's own read (its takeable, and
 * today's balance when its day is today) and `barReads` for the earlier months
 * and today. Unknown `onDay` or `barReads` gives null, never zeros.
 */
export function collectedHeldForMonth(input: {
  onDay: CollectedHeldByLine | null;
  barReads: BarShareReads | null;
  /** Each month's bar left (`available`), keyed YYYY-MM. */
  barLeftByMonth: Readonly<Record<string, number>>;
  month: string;
}): CollectedHeldByLine | null {
  const { onDay, barReads, month } = input;
  if (!onDay || !barReads) return null;
  const bar = barCollectedShareForMonth({
    barLeftByMonth: input.barLeftByMonth,
    takeableByMonth: { ...barReads.takeableByMonth, [month]: onDay.bar },
    heldToday: barReads.heldToday ?? onDay.bar,
    month,
  });
  return { ...onDay, bar };
}

/**
 * The part of the Game Club's month left that sits in collected money, counted
 * once for every figure (what Month profit offers, the side card's and the
 * breakdown's collected part, the picker): min(max(0, the side's left), the sum over its methods of
 * min(max(0, the method's left), what collected money holds for it)). An
 * overdrawn method lends nothing and takes nothing, and the part is never more
 * than the side has left, so the side's left less it is never made negative
 * (qa 2026-12-12). Without methods (before 142): all of its collected money, up
 * to its left. A method's left may be its raw remaining or already capped by
 * the side's left (`availableForPaymentMethod`): the outer cap gives the same.
 */
export function gameClubCollectedPart(input: {
  gameClub: number;
  methods: Readonly<Partial<Record<OwnerWithdrawalPaymentMethod, number>>> | null;
  held: CollectedHeldByLine;
}): number {
  const inMethods = input.methods
    ? OWNER_WITHDRAWAL_PAYMENT_METHODS.reduce(
      (sum, method) => sum + Math.min(Math.max(0, input.methods?.[method] ?? 0), Math.max(0, input.held[method])),
      0,
    )
    : COLLECTED_METHODS.reduce((sum, method) => sum + Math.max(0, input.held[method]), 0);
  return Math.min(Math.max(0, input.gameClub), inMethods);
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
 * collected money) and left = its left − collected; the Game Club row's
 * collected is `gameClubCollectedPart` (its methods' collected figures, never
 * more than the side has left), so its left is never pushed below zero
 * (qa 2026-12-12); the bar likewise against its own month's share. An overdrawn
 * side keeps its own figure and loses nothing. Since 2 Jan 2027 the page shows
 * each line's whole remaining (`collected` + `left`) and names `collected` as
 * the part of it already collected; `left` alone is no longer shown. The method picker keeps its capped limit (`monthProfitOutsideCollected`).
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
  if (input.methods) {
    for (const row of input.methods) methods[row.method] = split(row.available, input.held[row.method]);
  }
  const gameClubCollected = gameClubCollectedPart({
    gameClub: input.gameClub,
    methods: input.methods ? Object.fromEntries(input.methods.map((row) => [row.method, row.available])) : null,
    held: input.held,
  });
  return {
    methods,
    game_club: { collected: gameClubCollected, left: input.gameClub - gameClubCollected },
    bar: split(input.bar, input.held.bar),
  };
}

/** The collected part of a line as the page shows it: the amount (zero shows nothing), a placeholder or a dash; null when hidden. */
export type CollectedPart = number | 'loading' | 'error' | null;

/**
 * The part of a line's left to take that is already collected, as its row or
 * cell shows it. Known: the amount. Not known yet (or its read failed): that
 * state, unless it can only be zero, because the line has nothing left or
 * cannot hold collected money that day (the bar before `BAR_BALANCE_START`).
 */
export function collectedPartShown(input: {
  left: number;
  collected: number | null;
  unknown: 'loading' | 'error';
  canHold?: boolean;
}): number | 'loading' | 'error' {
  if (input.collected !== null) return input.collected;
  return input.left > 0 && (input.canHold ?? true) ? input.unknown : 0;
}

/** Collected amounts are shown only to whoever may open /collected; others see only the whole left to take, which holds them. */
export function visibleCollected<T>(value: T, canSeeCollected: boolean): T | null {
  return canSeeCollected ? value : null;
}

/** Month profit net of collected money: what a withdrawal from the "Month profit" pool lets the owner take. */
export interface MonthProfitOutsideCollected {
  /** Per Game Club method: what the method can give outside collected money, never more than `gameClub`. */
  methods: Record<OwnerWithdrawalPaymentMethod, number>;
  /**
   * What the Game Club side can give: its left less its collected part (`gameClubCollectedPart`),
   * never more than its methods' figures together (OWN-R25).
   */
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
 * The month's profit that is NOT in collected money, so a withdrawal from Month
 * profit and one from Collected money never offer the same sums (owner, 12 Dec
 * 2026). It is the withdrawal form's limit and "Put all in", not the left to
 * take the page shows: that one holds collected money since 2 Jan 2027
 * (`buildOwnerProfitMonth`). Per line:
 * `profitLeftOutsideCollected(line left, collected held for the line)`; each
 * Game Club method against the same method's collected money, the bar against
 * its month's share (`collectedHeldForMonth`). The Game Club side is its left
 * less its collected part counted once (`gameClubCollectedPart`, the part its
 * card names, never more than it has left), still limited the way OWN-R25
 * limits it (`allSourcesWithdrawable` of the reduced methods), and no method
 * offers more than the side (qa 2026-12-12). The total is what the reduced lines
 * can give together. `inCollected.methods` is each method's own collected
 * reduction, before that cap. The accounting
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
  // The side's left less its collected part, counted once (`gameClubCollectedPart`, the part the
  // Game Club card names), never below zero (qa 2026-12-12).
  const sideOutside = profitLeftOutsideCollected(input.gameClub, gameClubCollectedPart({ gameClub: input.gameClub, methods: input.methods, held }));
  if (input.methods) {
    for (const method of OWNER_WITHDRAWAL_PAYMENT_METHODS) {
      const left = Math.max(0, input.methods[method] ?? 0);
      methods[method] = profitLeftOutsideCollected(left, held[method]);
      methodsInCollected[method] = left - methods[method];
    }
    gameClubBefore = allSourcesWithdrawable(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => input.methods?.[method] ?? 0), input.gameClub, 0);
    // What the reduced methods can give (dollars and unassigned stay out), never more than the side's figure.
    gameClub = Math.min(allSourcesWithdrawable(Object.values(methods), input.gameClub, 0), sideOutside);
    // No method offers more than the side has left outside collected money.
    for (const method of OWNER_WITHDRAWAL_PAYMENT_METHODS) methods[method] = Math.min(methods[method], gameClub);
  } else {
    // No methods (before 142): the side against all of its collected money.
    gameClubBefore = Math.max(0, input.gameClub);
    gameClub = sideOutside;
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
