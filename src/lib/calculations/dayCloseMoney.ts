/**
 * What closing a day collects: that day's own money and no other's (owner, 26
 * Dec 2026: "only the closed day should be collected not till this";
 * docs/plans/close-collects-own-day.md). Per line (cash, terminal, card,
 * playstation, bar), in whole sums and never below zero:
 *
 *   min(the day's own money not collected yet, what the till can give from the day on)
 *
 * An earlier day still open keeps its money in the till until it is closed
 * itself. Everything is computed from one read, `get_day_close_ledger` (249, 250),
 * so the close, the dialog that announces it and the collect of a corrected
 * month (`recollectClosedDays`) agree.
 */
import { BAR_COLLECTED_START, BAR_LINE, COLLECTED_METHODS, type CollectedLine, type CollectedMethod } from './collectedMoney';
import type { MethodSums } from './dayReopen';
import { qrIncomeOf, qrMoneyOf, type QrIncomeRow } from './qrMoney';

/** One day of a line's till. */
export interface DayCloseRow {
  day: string;
  /** What the day itself brought in or took out of the till, its collections apart; below zero when it paid more than it took. */
  net: number;
  /** Collections dated that day. */
  collected: number;
  /** The part of them that is the day's own: made by closing it, collecting it again or an entry's one-tap collect (`money_collections.own_day`), or before `COLLECTIONS_MARKED_FROM`. */
  collectedOwn: number;
  /** What the till held at the end of the day. */
  balance: number;
}

export interface DayCloseLedger {
  /** Days with any till move, oldest first: a Game Club line's month, the bar's from 1 December 2026 on. */
  lines: Record<CollectedLine, DayCloseRow[]>;
  /** The bar profit carried over from November (234): in the bar's balances and no day's own money. */
  carried: number;
  /** The closed (ticked) days. */
  closed: string[];
  /** The ids of the collections dated the day the ledger was read for, by side. */
  requests: { gameClub: string[]; bar: string[] };
}

/** Money by side; the two are never added together (COL-R48). */
export interface SideSums {
  gameClub: number;
  bar: number;
}

export interface OpenDayMoney extends SideSums {
  date: string;
}

export interface DayClosePlan {
  /** What the close collects of each Game Club method; only methods above zero. */
  gameClub: MethodSums;
  /** What it collects of the bar's cash. */
  bar: number;
  /** Earlier days still open and what each would collect once this day is closed, oldest first. */
  openDays: OpenDayMoney[];
  /** What else the till can give on the day: neither its own nor an open day's (November's bar money, a closed day's leftover). */
  rest: SideSums;
}

const LINES: readonly CollectedLine[] = [...COLLECTED_METHODS, BAR_LINE];

const strings = (value: unknown): string[] | null => (
  Array.isArray(value) && value.every((item): item is string => typeof item === 'string') ? value : null
);

function parseRows(value: unknown): DayCloseRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.map((item: Partial<Record<'day' | 'net' | 'collected' | 'collected_own' | 'balance', unknown>> | null) => ({
    day: item?.day,
    net: Number(item?.net ?? NaN),
    collected: Number(item?.collected ?? NaN),
    collectedOwn: Number(item?.collected_own ?? NaN),
    balance: Number(item?.balance ?? NaN),
  }));
  const isRow = (row: (typeof rows)[number]): row is DayCloseRow => (
    typeof row.day === 'string' && [row.net, row.collected, row.collectedOwn, row.balance].every(Number.isFinite));
  return rows.every(isRow) ? [...rows].sort((a, b) => a.day.localeCompare(b.day)) : null;
}

/** Reads `get_day_close_ledger`'s reply; null when any part is missing or malformed: a close never guesses. */
export function parseDayCloseLedger(value: unknown): DayCloseLedger | null {
  const reply = value as { lines?: Record<string, unknown>; carried?: unknown; closed?: unknown; requests?: { game_club?: unknown; bar?: unknown } } | null;
  const closed = strings(reply?.closed);
  const gameClub = strings(reply?.requests?.game_club);
  const bar = strings(reply?.requests?.bar);
  const carried = Number(reply?.carried ?? NaN);
  if (!closed || !gameClub || !bar || !Number.isFinite(carried)) return null;
  const lines: Partial<Record<CollectedLine, DayCloseRow[]>> = {};
  for (const line of LINES) {
    const rows = parseRows(reply?.lines?.[line]);
    if (!rows) return null;
    lines[line] = rows;
  }
  return { lines: lines as DayCloseLedger['lines'], carried, closed, requests: { gameClub, bar } };
}

/** Whole sums, forgiving only the noise of adding fractions in floating point. */
const wholeSums = (amount: number) => Math.max(0, Math.floor(amount + 1e-6));

/** What the attribution needs of a line's day. */
export type DayCollections = Pick<DayCloseRow, 'day' | 'net' | 'collected' | 'collectedOwn'>;

/**
 * What of each day's own money is not collected yet, by day. Which money a
 * collection took depends on how it was made (`money_collections.own_day`):
 * - a day's own (closing it, collecting it again, an entry's one-tap collect,
 *   and every collection from before `COLLECTIONS_MARKED_FROM`, made by closes
 *   that swept the till) pays off the day it is dated; only what is over,
 *   earlier days, oldest first;
 * - one by hand (the Collect money form, the owner bot) usually takes older
 *   money and is dated the day it is taken: it pays off money that is no day's
 *   own first (`carried`), then the oldest days, its own day last.
 *   While there is carried money, one of exactly the day's own sum is that day's: the
 *   Collect money form offers the day's own bar money, and the close must not
 *   take the same sum again out of the carried money.
 * The days' own collections all go first. `rows` are oldest first.
 */
export function uncollectedByDay(rows: readonly DayCollections[], carried = 0): Map<string, number> {
  const due = new Map(rows.map(({ day, net }) => [day, Math.max(0, net)]));
  /** Pays off the days through `last`, oldest first. */
  const payOldest = (amount: number, last: string) => {
    let over = amount;
    for (const [day, left] of due) {
      if (over <= 0 || day > last) return;
      const paid = Math.min(left, over);
      due.set(day, left - paid);
      over -= paid;
    }
  };
  for (const { day, collectedOwn } of rows) {
    const own = Math.min(due.get(day) ?? 0, collectedOwn);
    due.set(day, (due.get(day) ?? 0) - own);
    payOldest(collectedOwn - own, day);
  }
  let noDays = Math.max(0, carried);
  for (const { day, collected, collectedOwn } of rows) {
    const byHand = collected - collectedOwn;
    const own = due.get(day) ?? 0;
    if (carried > 0 && byHand > 0 && byHand === wholeSums(own)) {
      due.set(day, own - byHand);
      continue;
    }
    const fromCarried = Math.min(noDays, byHand);
    noDays -= fromCarried;
    payOldest(byHand - fromCarried, day);
  }
  return due;
}

/**
 * What a till can still give from a day on: its balance standing on that day
 * (also one without a row of its own), capped by every later day, as the
 * database's `method_spendable_from`; the bar's is its till as shown (225).
 */
function spendableFrom(rows: readonly DayCloseRow[], date: string): number {
  let standing = 0;
  let lowest = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    if (row.day <= date) standing = row.balance;
    if (row.day >= date) lowest = Math.min(lowest, row.balance);
  }
  return Math.max(0, Math.min(standing, lowest));
}

function planLine(rows: readonly DayCloseRow[], carried: number, closed: ReadonlySet<string>, date: string) {
  const due = uncollectedByDay(rows, carried);
  let left: readonly DayCloseRow[] = rows;
  /** What the day's close would take now; it then lowers the till from that day on. */
  const collect = (day: string): number => {
    const amount = Math.min(wholeSums(due.get(day) ?? 0), wholeSums(spendableFrom(left, day)));
    if (amount > 0) left = left.map((row) => (row.day >= day ? { ...row, balance: row.balance - amount } : row));
    return amount;
  };
  const amount = collect(date);
  const openDays = rows
    .filter((row) => row.day < date && !closed.has(row.day))
    .map((row) => ({ date: row.day, amount: collect(row.day) }));
  return { amount, openDays, rest: wholeSums(spendableFrom(left, date)) };
}

/**
 * What closing `date` collects and what it leaves in the till, from a ledger
 * read for a day of its month. Bar money is collected only from
 * `BAR_COLLECTED_START`.
 */
export function planDayClose(ledger: DayCloseLedger, date: string): DayClosePlan {
  const closed = new Set(ledger.closed);
  const plan: DayClosePlan = { gameClub: {}, bar: 0, openDays: [], rest: { gameClub: 0, bar: 0 } };
  const openDays = new Map<string, OpenDayMoney>();
  for (const line of LINES) {
    const isBar = line === BAR_LINE;
    if (isBar && date < BAR_COLLECTED_START) continue;
    const side = isBar ? 'bar' : 'gameClub';
    const { amount, openDays: open, rest } = planLine(ledger.lines[line], isBar ? ledger.carried : 0, closed, date);
    if (isBar) plan.bar = amount;
    else if (amount > 0) plan.gameClub[line] = amount;
    plan.rest[side] += rest;
    for (const day of open) {
      if (day.amount === 0) continue;
      const money = openDays.get(day.date) ?? { date: day.date, gameClub: 0, bar: 0 };
      money[side] += day.amount;
      openDays.set(day.date, money);
    }
  }
  plan.openDays = [...openDays.values()].sort((a, b) => a.date.localeCompare(b.date));
  return plan;
}

/** A daily cash entry's date and amounts, as far as the till goes. */
export interface DayIncomeRow extends QrIncomeRow {
  date: string;
  cash_income?: number | string | null;
  terminal_income?: number | string | null;
  card_income?: number | string | null;
  playstation_income?: number | string | null;
}

/** What an entry put in a method's till, QR in the method that holds its money (`QR_MONEY_METHOD`). */
const incomeOf = (row: DayIncomeRow, method: CollectedMethod) => (
  Number(row[`${method}_income`] ?? 0) + qrMoneyOf(method, qrIncomeOf(row)));

/**
 * The collection that stands in the way of lowering, moving or deleting a
 * day's income (`INSUFFICIENT_BALANCE`): its day, or null when no collection
 * explains the refusal. The change is applied to each method's balances; where
 * it takes one below zero, the answer is the latest day from the entry's own
 * through the first short one whose collection covers the largest shortfall,
 * so undoing it makes room. `after` is null for a deletion. The ledger is the
 * one of the entry's month.
 */
export function collectionBehindRefusal(ledger: DayCloseLedger, before: DayIncomeRow, after: DayIncomeRow | null): string | null {
  // Every month starts at zero: income moved to another month is simply gone from this one.
  const kept = after?.date.slice(0, 7) === before.date.slice(0, 7) ? after : null;
  for (const method of COLLECTED_METHODS) {
    const rows = ledger.lines[method];
    const short = rows.flatMap(({ day, balance }) => {
      const change = (kept && day >= kept.date ? incomeOf(kept, method) : 0) - (day >= before.date ? incomeOf(before, method) : 0);
      return change < 0 && balance + change < 0 ? [{ day, amount: -(balance + change) }] : [];
    });
    if (short.length === 0) continue;
    const largest = Math.max(...short.map(({ amount }) => amount));
    const behind = rows.filter(({ day, collected }) => day >= before.date && day <= short[0].day && collected >= largest).at(-1);
    if (behind) return behind.day;
  }
  return null;
}
