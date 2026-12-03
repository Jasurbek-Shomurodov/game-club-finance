/**
 * The one-tap collect of a Reports income entry (1 December 2026): a member
 * who may collect (the `collection` feature, or an owner, as `collect_money`
 * checks) takes a Game Club income entry's money out of the admin's till into
 * collected money (169), a method at a time or all at once, dated the entry's
 * business day. Which methods are already collected, and which are in the
 * reserve and so get no action. Pure, so the sheet and the closeout only
 * render the answer.
 */
import type { MoneyReportActivity } from './moneyReport';
import type { CollectedMoneyMove } from './collectedMoney';
import { entryIncomeParts, isGameClubIncomeEntry } from './entryReserve';
import { OWNER_WITHDRAWAL_PAYMENT_METHODS, type OwnerWithdrawalPaymentMethod } from '@/types';

/** Whole sums to collect, per method. */
export type EntryCollectAmounts = Partial<Record<OwnerWithdrawalPaymentMethod, number>>;

/** Per-method sums: what the till can still give from a day on, or what one-tap collects stored. */
export type EntryMethodSums = Partial<Record<OwnerWithdrawalPaymentMethod, number>>;

/**
 * The two one-tap request ids of one method of one entry (`entryCollectIds`):
 * the first collect's, and the remainder's, named by the entry's current part
 * (used when the first collect stored less: the entry was edited later, or
 * the till held less).
 */
export interface EntryCollectIds {
  base: string;
  remainder: string;
}

/** What one-tap collects stored for a method, and the id the next one uses (null once both are used). */
export function entryMethodCollectState(
  ids: EntryCollectIds,
  stored: Readonly<Record<string, number>>,
): { stored: number; nextId: string | null } {
  const has = (id: string) => Object.prototype.hasOwnProperty.call(stored, id);
  return {
    stored: (stored[ids.base] ?? 0) + (stored[ids.remainder] ?? 0),
    nextId: !has(ids.base) ? ids.base : !has(ids.remainder) ? ids.remainder : null,
  };
}

/** One method of one income entry that a one-tap collect can take, with the entry's current part. */
export interface EntryCollectCandidate {
  entryId: string;
  method: OwnerWithdrawalPaymentMethod;
  amount: number;
}

/** Every method of the listed Game Club income entries with whole sums in: the ids to ask about. Entries without an id are left out. */
export function entryCollectCandidates(activities: readonly MoneyReportActivity[]): EntryCollectCandidate[] {
  return activities.flatMap((activity) => {
    const entryId = activity.id;
    if (!entryId) return [];
    return entryIncomeParts(activity).map((part) => ({ entryId, method: part.method, amount: part.amount }));
  });
}

/** The one-tap request ids of each entry's methods, by entry id, as the page derived them for the entries' current parts. */
export type EntryCollectIdsByEntry = Readonly<Record<string, Partial<Record<OwnerWithdrawalPaymentMethod, EntryCollectIds>>>>;

/** What one-tap collects stored for each method of each entry, by entry id; entries and methods with none are left out. */
export function entryCollectedAmounts(
  ids: EntryCollectIdsByEntry,
  stored: Readonly<Record<string, number>>,
): Record<string, EntryMethodSums> {
  const amounts: Record<string, EntryMethodSums> = {};
  Object.entries(ids).forEach(([entryId, methods]) => {
    OWNER_WITHDRAWAL_PAYMENT_METHODS.forEach((method) => {
      const methodIds = methods[method];
      const sum = methodIds ? entryMethodCollectState(methodIds, stored).stored : 0;
      if (sum > 0) (amounts[entryId] ??= {})[method] = sum;
    });
  });
  return amounts;
}

/**
 * The collect actions an entry sheet offers:
 * - `none`: nothing (may not collect, not a Game Club income entry, or no money came in);
 * - `open`: every method that brought money in (`methods`); those in the
 *   reserve (`reserved`) get no action, only their "In the reserve" badge;
 *   those already collected (`collected`, never a reserved one) are done;
 *   those whose day's till can give nothing more (`notInTill`) get no action;
 *   and `all` is what the others can still take, for one action that collects
 *   them all at once: what is left of the part after earlier one-tap
 *   collects (`stored`), capped by what the till can still give from the
 *   entry's day on (`till`; null when it is not known, pre-169).
 *
 * A ticked (closed) day gets the actions too: since 169 the tick only closes
 * the day, money leaves the till only through Collect, and the database
 * refuses money the day's till no longer holds.
 */
export type EntryCollectActions =
  | { kind: 'none' }
  | {
    kind: 'open';
    methods: OwnerWithdrawalPaymentMethod[];
    collected: OwnerWithdrawalPaymentMethod[];
    reserved: OwnerWithdrawalPaymentMethod[];
    notInTill: OwnerWithdrawalPaymentMethod[];
    all: EntryCollectAmounts;
  };

export function entryCollectActions({ canCollect, activity, collected = [], reserved = [], stored = {}, till = null }: {
  /** The `collection` feature, or an owner. */
  canCollect: boolean;
  activity: MoneyReportActivity;
  /** Methods of this entry already collected. */
  collected?: readonly OwnerWithdrawalPaymentMethod[];
  /** Methods of this entry already in the reserve. */
  reserved?: readonly OwnerWithdrawalPaymentMethod[];
  /** What earlier one-tap collects of this entry stored, per method. */
  stored?: Readonly<EntryMethodSums>;
  /** What the till can still give from the entry's day on, per method; null when not known. */
  till?: Readonly<EntryMethodSums> | null;
}): EntryCollectActions {
  if (!canCollect) return { kind: 'none' };
  const parts = entryIncomeParts(activity);
  if (parts.length === 0) return { kind: 'none' };
  const inReserve = new Set(reserved);
  const done = new Set(collected);
  const open = parts
    .filter((part) => !inReserve.has(part.method) && !done.has(part.method))
    .map((part) => {
      const left = Math.max(0, part.amount - Math.floor(stored[part.method] ?? 0));
      const inTill = till ? Math.max(0, Math.floor(till[part.method] ?? 0)) : left;
      return { method: part.method, amount: Math.min(left, inTill) };
    });
  return {
    kind: 'open',
    methods: parts.map((part) => part.method),
    collected: parts.filter((part) => !inReserve.has(part.method) && done.has(part.method)).map((part) => part.method),
    reserved: parts.filter((part) => inReserve.has(part.method)).map((part) => part.method),
    notInTill: open.filter((part) => part.amount <= 0).map((part) => part.method),
    all: Object.fromEntries(open.filter((part) => part.amount > 0).map((part) => [part.method, part.amount])) as EntryCollectAmounts,
  };
}

/** What a method's own collect action takes: that method's part only; nothing once it is collected or in the reserve. */
export function entryMethodCollectAmounts(
  actions: EntryCollectActions,
  method: OwnerWithdrawalPaymentMethod,
): EntryCollectAmounts | null {
  if (actions.kind !== 'open') return null;
  const amount = actions.all[method];
  return amount && amount > 0 ? { [method]: amount } : null;
}

/**
 * The Game Club methods whose money of a day's income entries is all
 * collected, however it was collected (a one-tap collect, the Collect money
 * form, the owner bot): that day's collections of the method reach what that
 * day's entries brought in by it. Payments and reserve moves out of collected
 * money do not undo a collection, so only `collect` moves count.
 */
export function collectCoveredMethods(
  activities: readonly MoneyReportActivity[],
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>[],
  date: string,
): OwnerWithdrawalPaymentMethod[] {
  const brought = new Map<OwnerWithdrawalPaymentMethod, number>();
  activities.forEach((activity) => {
    entryIncomeParts(activity).forEach((part) => brought.set(part.method, (brought.get(part.method) ?? 0) + part.amount));
  });
  if (brought.size === 0) return [];
  const collectedBy = (method: OwnerWithdrawalPaymentMethod) => collectedMoves.reduce(
    (sum, move) => (move.kind === 'collect' && move.date === date && move.method === method ? sum + Math.abs(Number(move.amount)) : sum),
    0,
  );
  return OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => {
    const amount = brought.get(method) ?? 0;
    return amount > 0 && collectedBy(method) >= amount;
  });
}

/**
 * The collected methods of each Game Club income entry, by entry id: a method
 * whose one-tap collects (stored, or made from a sheet since the page opened:
 * `stored`, by request id) reach the entry's current part, or whose two
 * one-tap ids are both used (the rest goes through the Collect money form),
 * and methods the day's collections cover in full (`collectCoveredMethods`).
 * Entries with none are left out.
 */
export function entryCollectDoneByEntry({ days, collectedMoves, ids, stored }: {
  days: readonly { date: string; activities: readonly MoneyReportActivity[] }[];
  /** Collected money moves (169) covering the days. */
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>[];
  ids: EntryCollectIdsByEntry;
  /** What each stored one-tap request id collected. */
  stored: Readonly<Record<string, number>>;
}): Record<string, OwnerWithdrawalPaymentMethod[]> {
  const done: Record<string, OwnerWithdrawalPaymentMethod[]> = {};
  days.forEach((day) => {
    const covered = collectCoveredMethods(day.activities, collectedMoves, day.date);
    day.activities.forEach((activity) => {
      if (!activity.id || !isGameClubIncomeEntry(activity)) return;
      const entryIds = ids[activity.id] ?? {};
      const tapped = entryIncomeParts(activity).filter((part) => {
        const methodIds = entryIds[part.method];
        if (!methodIds) return false;
        const state = entryMethodCollectState(methodIds, stored);
        return state.stored >= part.amount || state.nextId === null;
      }).map((part) => part.method);
      const methods = new Set([...covered, ...tapped]);
      const ordered = OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => methods.has(method));
      if (ordered.length > 0) done[activity.id] = ordered;
    });
  });
  return done;
}

/**
 * How much of an income entry's money is collected, for its closeout row:
 * none, some methods, or every method not in the reserve (a method in the
 * reserve has its own badge).
 */
export type EntryCollectStatus = 'none' | 'partial' | 'all';

export function entryCollectStatus(
  activity: MoneyReportActivity,
  collected: readonly OwnerWithdrawalPaymentMethod[] = [],
  reserved: readonly OwnerWithdrawalPaymentMethod[] = [],
): EntryCollectStatus {
  const actions = entryCollectActions({ canCollect: true, activity, collected, reserved });
  if (actions.kind !== 'open' || actions.collected.length === 0) return 'none';
  return actions.collected.length + actions.reserved.length === actions.methods.length ? 'all' : 'partial';
}

/** Game Club money collected from the till on a day: that day's `collect` moves, every Game Club method (never the bar's, 201). */
export function collectedOn(
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'amount' | 'method'>[],
  date: string,
): number {
  return collectedMoves.reduce((sum, move) => (
    move.kind === 'collect' && move.date === date && move.method !== 'bar' ? sum + Math.abs(Number(move.amount)) : sum
  ), 0);
}
