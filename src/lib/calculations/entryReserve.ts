/**
 * What the Reports entry sheet shows about one income entry's money by
 * payment method, and which reserve actions a member with Move to reserve
 * (an owner, or a member granted `reserve_deposit`) gets on it. Pure, so the
 * sheet only renders the answer.
 */
import type { MoneyReportActivity } from './moneyReport';
import type { ReserveDepositAmounts } from './ownerReserve';
import type { CollectedMoneyMove } from './collectedMoney';
import { reservedNetBy, type ReserveMove } from './reserveMoves';
import { OWNER_WITHDRAWAL_PAYMENT_METHODS, type OwnerWithdrawalPaymentMethod } from '@/types';

/** One payment method of a split entry, as the sheet lists it. */
export interface EntryMethodRow {
  method: OwnerWithdrawalPaymentMethod;
  amount: number;
  /** Share of the entry's positive money, 0..1; 0 for a negative part (it gets no bar). */
  share: number;
}

/** The methods of a split entry that moved money, in the app's method order, with their share of what came in. */
export function entryMethodRows(breakdown: MoneyReportActivity['paymentBreakdown']): EntryMethodRow[] {
  if (!breakdown) return [];
  const amounts = OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => {
    const amount = Number(breakdown[method] ?? 0);
    return { method, amount: Number.isFinite(amount) ? amount : 0 };
  });
  const positive = amounts.reduce((sum, part) => sum + Math.max(part.amount, 0), 0);
  return amounts
    .filter((part) => part.amount !== 0)
    .map((part) => ({ ...part, share: part.amount > 0 && positive > 0 ? part.amount / positive : 0 }));
}

/**
 * The reserve actions an entry sheet offers:
 * - `none`: nothing (no Move to reserve access, not a Game Club income entry, or no money came in);
 * - `open`: every method that brought money in (`methods`); the ones already
 *   moved from this sheet (`moved`) are done, and `all` is what the others
 *   still bring, for one action that moves them all at once.
 *
 * A ticked (closed) day gets the actions too: since 169 the tick only closes
 * the day, money leaves the till only through Collect, and the database
 * refuses money the day's till no longer holds.
 */
export type EntryReserveActions =
  | { kind: 'none' }
  | { kind: 'open'; methods: OwnerWithdrawalPaymentMethod[]; moved: OwnerWithdrawalPaymentMethod[]; all: ReserveDepositAmounts };

/** A Game Club income entry: the day's cash entry, split by method. */
export function isGameClubIncomeEntry(activity: MoneyReportActivity): boolean {
  return activity.kind === 'income' && activity.source === 'daily_cash' && Boolean(activity.paymentBreakdown);
}

/**
 * What a Game Club income entry can move into the reserve: each method that
 * brought money in, its whole sums. None for any other entry.
 */
function entryReserveParts(activity: MoneyReportActivity): { method: OwnerWithdrawalPaymentMethod; amount: number }[] {
  if (!isGameClubIncomeEntry(activity)) return [];
  return entryMethodRows(activity.paymentBreakdown)
    .filter((row) => row.amount > 0)
    .map((row) => ({ method: row.method, amount: Math.floor(row.amount) }))
    .filter((part) => part.amount > 0);
}

export function entryReserveActions({ canMoveToReserve, activity, moved = [] }: {
  /** An owner, or an admin granted Move to reserve (`reserve_deposit`). */
  canMoveToReserve: boolean;
  activity: MoneyReportActivity;
  /** Methods of this entry already moved into the reserve from its sheet. */
  moved?: readonly OwnerWithdrawalPaymentMethod[];
}): EntryReserveActions {
  if (!canMoveToReserve) return { kind: 'none' };
  const parts = entryReserveParts(activity);
  if (parts.length === 0) return { kind: 'none' };
  const done = new Set(moved);
  return {
    kind: 'open',
    methods: parts.map((part) => part.method),
    moved: parts.filter((part) => done.has(part.method)).map((part) => part.method),
    all: Object.fromEntries(parts.filter((part) => !done.has(part.method)).map((part) => [part.method, part.amount])) as ReserveDepositAmounts,
  };
}

/** What a method's own reserve action moves: that method's part only; nothing once it was moved. */
export function entryMethodReserveAmounts(
  actions: EntryReserveActions,
  method: OwnerWithdrawalPaymentMethod,
): ReserveDepositAmounts | null {
  if (actions.kind !== 'open') return null;
  const amount = actions.all[method];
  return amount && amount > 0 ? { [method]: amount } : null;
}

/**
 * Game Club till money that went into the reserve on a day, net: deposits less
 * returns, as `reservedNetBy` counts it, so an exchange inside the reserve (170,
 * a return and a dollar buy, or a dollar sale and a deposit, on one day) cancels
 * out. Deposits made from collected money (169) did not leave that day's till,
 * so they are taken off. Never below zero: a day that returned more shows nothing.
 */
export function reservedFromGameClubOn(
  moves: readonly ReserveMove[],
  date: string,
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'amount'>[] = [],
): number {
  const net = reservedNetBy(moves.filter((move) => move.date === date), 'game_club');
  const fromCollected = collectedMoves.reduce((sum, move) => (
    move.kind === 'reserve' && move.date === date ? sum + Math.abs(move.amount) : sum
  ), 0);
  return Math.max(0, net - fromCollected);
}

/** One method of one income entry that a one-tap move could have put into the reserve. */
export interface EntryReserveCandidate {
  entryId: string;
  method: OwnerWithdrawalPaymentMethod;
}

/**
 * Every method of the listed Game Club income entries that a one-tap move
 * could have put into the reserve: the ids to ask `get_entry_reserve_marks`
 * about (through `entryReserveRequestId`). Entries without an id are left out.
 */
export function entryReserveCandidates(activities: readonly MoneyReportActivity[]): EntryReserveCandidate[] {
  return activities.flatMap((activity) => {
    const entryId = activity.id;
    if (!entryId) return [];
    return entryReserveParts(activity).map((part) => ({ entryId, method: part.method }));
  });
}

/**
 * The Game Club methods whose money of a day's income entries is all in the
 * reserve, however it got there (a one-tap move, "Put in" on the reserve page,
 * the owner bot): the method's net reserve moves dated that day (deposits less
 * returns) reach what that day's entries brought in by it. Collected money
 * moved into the reserve that day counts only up to what was collected that
 * day (the owner bot collects the day's till and moves it in on the same day);
 * the rest was collected on an earlier day, so it is not this day's money.
 * Dollars are not an entry method, so they never count.
 */
export function reserveCoveredMethods(
  activities: readonly MoneyReportActivity[],
  moves: readonly ReserveMove[],
  date: string,
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>[] = [],
): OwnerWithdrawalPaymentMethod[] {
  const brought = new Map<OwnerWithdrawalPaymentMethod, number>();
  activities.forEach((activity) => {
    entryReserveParts(activity).forEach((part) => brought.set(part.method, (brought.get(part.method) ?? 0) + part.amount));
  });
  if (brought.size === 0) return [];
  const dayMoves = moves.filter((move) => move.date === date);
  const dayCollected = collectedMoves.filter((move) => move.date === date);
  const collectedBy = (kind: CollectedMoneyMove['kind'], method: OwnerWithdrawalPaymentMethod) => dayCollected.reduce(
    (sum, move) => (move.kind === kind && move.method === method ? sum + Math.abs(Number(move.amount)) : sum),
    0,
  );
  return OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => {
    const amount = brought.get(method) ?? 0;
    if (amount <= 0) return false;
    const fromEarlierCollections = Math.max(0, collectedBy('reserve', method) - collectedBy('collect', method));
    return reservedNetBy(dayMoves, 'game_club', method) - fromEarlierCollections >= amount;
  });
}

/**
 * The methods of each Game Club income entry that are in the reserve, by
 * entry id: stored one-tap moves (`marks`), moves made from a sheet since the
 * page opened (`moved`), and methods the day's reserve moves cover in full
 * (`reserveCoveredMethods`). Entries with none are left out.
 */
export function entryReserveDoneByEntry({ days, moves, collectedMoves = [], marks, moved }: {
  days: readonly { date: string; activities: readonly MoneyReportActivity[] }[];
  moves: readonly ReserveMove[];
  /** Collected money moves (169) covering the days, for `reserveCoveredMethods`. */
  collectedMoves?: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>[];
  marks: Readonly<Record<string, readonly OwnerWithdrawalPaymentMethod[]>>;
  moved: Readonly<Record<string, readonly OwnerWithdrawalPaymentMethod[]>>;
}): Record<string, OwnerWithdrawalPaymentMethod[]> {
  const done: Record<string, OwnerWithdrawalPaymentMethod[]> = {};
  days.forEach((day) => {
    const covered = reserveCoveredMethods(day.activities, moves, day.date, collectedMoves);
    day.activities.forEach((activity) => {
      if (!activity.id || !isGameClubIncomeEntry(activity)) return;
      const methods = new Set([...covered, ...(marks[activity.id] ?? []), ...(moved[activity.id] ?? [])]);
      const ordered = OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => methods.has(method));
      if (ordered.length > 0) done[activity.id] = ordered;
    });
  });
  return done;
}

/** How much of an income entry's money is in the reserve, for its closeout row: none, some methods, or every one. */
export type EntryReserveStatus = 'none' | 'partial' | 'all';

export function entryReserveStatus(
  activity: MoneyReportActivity,
  moved: readonly OwnerWithdrawalPaymentMethod[] = [],
): EntryReserveStatus {
  const actions = entryReserveActions({ canMoveToReserve: true, activity, moved });
  if (actions.kind !== 'open' || actions.moved.length === 0) return 'none';
  return actions.moved.length === actions.methods.length ? 'all' : 'partial';
}
