/**
 * What the Reports entry sheet shows about one income entry's money by
 * payment method, and which of its methods are in the reserve. Since
 * 1 December 2026 the sheet's one-tap action collects (`entryCollect.ts`);
 * methods moved into the reserve before that (stored marks, 196) or covered
 * by the day's reserve moves still show as "In the reserve", read-only. Pure,
 * so the sheet only renders the answer.
 */
import { qrMoneyOf, type ShownMethod } from './qrMoney';
import type { MoneyReportActivity } from './moneyReport';
import type { ReserveDepositAmounts } from './ownerReserve';
import type { CollectedMoneyMove } from './collectedMoney';
import { reservedNetBy, type ReserveMove } from './reserveMoves';
import { OWNER_WITHDRAWAL_PAYMENT_METHODS, type OwnerWithdrawalPaymentMethod } from '@/types';

/** One payment method of a split entry, as the sheet lists it: QR apart from the method that holds its money. */
export interface EntryMethodRow {
  method: ShownMethod;
  amount: number;
  /** Share of the entry's positive money, 0..1; 0 for a negative part (it gets no bar). */
  share: number;
}

/** One method's money of a split entry, as a collect takes it, and the rows it is listed on. */
export interface EntryMethodGroup {
  method: OwnerWithdrawalPaymentMethod;
  /** What came in by the method, QR money included in the one that holds it: the rows together. */
  amount: number;
  /** QR money is among `amount`: what is done with it covers both, so its words name both. */
  withQr: boolean;
  /** The method's row, then QR's; a row that moved nothing is left out. */
  rows: EntryMethodRow[];
}

/** The methods of a split entry that moved money, in the app's method order, each row with its share of what came in. */
export function entryMethodGroups(breakdown: MoneyReportActivity['paymentBreakdown']): EntryMethodGroup[] {
  if (!breakdown) return [];
  const whole = (value: number | undefined) => (Number.isFinite(Number(value ?? 0)) ? Number(value ?? 0) : 0);
  const groups = OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => {
    const own = whole(breakdown[method]);
    const qr = whole(qrMoneyOf(method, breakdown.qr));
    const parts: { method: ShownMethod; amount: number }[] = [{ method, amount: own }, { method: 'qr', amount: qr }];
    return { method, amount: own + qr, withQr: qr !== 0, parts: parts.filter((part) => part.amount !== 0) };
  }).filter((group) => group.parts.length > 0);
  const positive = groups.flatMap((group) => group.parts).reduce((sum, part) => sum + Math.max(part.amount, 0), 0);
  return groups.map(({ parts, ...group }) => ({
    ...group,
    rows: parts.map((part) => ({ ...part, share: part.amount > 0 ? part.amount / positive : 0 })),
  }));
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
 * What a Game Club income entry brought in, per method: each method with a
 * positive part, its whole sums. None for any other entry. What a one-tap
 * collect takes, and what a one-tap reserve move took.
 */
export function entryIncomeParts(activity: MoneyReportActivity): { method: OwnerWithdrawalPaymentMethod; amount: number }[] {
  if (!isGameClubIncomeEntry(activity)) return [];
  return entryMethodGroups(activity.paymentBreakdown)
    .filter((group) => group.amount > 0)
    .map((group) => ({ method: group.method, amount: Math.floor(group.amount) }))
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
  const parts = entryIncomeParts(activity);
  if (parts.length === 0) return { kind: 'none' };
  const done = new Set(moved);
  return {
    kind: 'open',
    methods: parts.map((part) => part.method),
    moved: parts.filter((part) => done.has(part.method)).map((part) => part.method),
    all: Object.fromEntries(parts.filter((part) => !done.has(part.method)).map((part) => [part.method, part.amount])) as ReserveDepositAmounts,
  };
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
    entryIncomeParts(activity).forEach((part) => brought.set(part.method, (brought.get(part.method) ?? 0) + part.amount));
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
