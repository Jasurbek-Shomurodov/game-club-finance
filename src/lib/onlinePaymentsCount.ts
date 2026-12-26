/**
 * The count of a day's online payments behind the Посчитать button on Daily
 * Cash (docs/plans/click-payments-bot.md, slice 2): what the server answers,
 * and what the form does with it. Pure; the button and its dialog are
 * `daily-cash/OnlinePaymentsCount.tsx`. Money is whole UZS, as the Terminal
 * field takes it.
 */

/** Payments the bot saw but does not count: a person has to look at them. */
export interface NotCounted {
  /** Messages to check by hand. */
  flags: number;
  /** Services nobody approved yet. */
  unapproved: Array<{ name: string; count: number; total: number }>;
}

/**
 * How much of the online payments an amount in Terminal already holds, in
 * whole UZS: the total of the count it came from, `none` when no count was
 * ever used for the day, `unknown` whenever that cannot be told.
 */
export type OnlinePart = number | 'none' | 'unknown';

export interface CountedPayments extends NotCounted {
  status: 'counted';
  /** Names the count in the save. */
  id: string;
  /** Whole UZS. */
  total: number;
  /** Every source, those without payments too. */
  services: Array<{ name: string; count: number; total: number }>;
  /** The payments counted: from this moment on, and before the other. */
  countedFrom: string;
  countedUntil: string;
  /** What the day's saved Terminal amount holds of the online payments. */
  inEntry: OnlinePart;
}

export interface NothingCounted extends NotCounted {
  status: 'no_payments' | 'no_group';
}

export type CountAnswer = CountedPayments | NothingCounted;

/** Why the day before this one comes first: it is not closed yet, or it was entered after this one and only its own count tells where it ends. */
export type DayBeforeReason = 'day_before_open' | 'day_before_unclear';

/** Not counted: the session ended, the entry may not be changed any more, the day's payments go to its QR field, it went wrong, or another day (`date`) comes first. */
export type CountRefused = { status: 'signed_out' | 'locked' | 'qr_field' | 'failed' } | { status: DayBeforeReason; date: string };

/** Refused because of the day before, which it names. */
export const isDayBeforeRefusal = (refused: { status: string }): refused is Extract<CountRefused, { date: string }> => (
  refused.status === 'day_before_open' || refused.status === 'day_before_unclear'
);

/** A count the form uses, for the club and date it was made for. */
export interface CountInUse extends CountedPayments {
  clubId: string;
  date: string;
  /** Epoch ms by this device's clock when the answer came, or when it could not be counted again and was kept. */
  receivedAt: number;
}

/** Older than this at Save, the count is taken again: payments may have come meanwhile. */
export const COUNT_MAX_AGE_MS = 15 * 60_000;

export const isOldCount = (count: CountInUse, now: number) => now - count.receivedAt > COUNT_MAX_AGE_MS;

/** The count, while it belongs to what the form shows: its club, its date, and an amount in Terminal. */
export function usableCount(count: CountInUse | null, clubId: string | null | undefined, date: string, terminal: number): CountInUse | null {
  return count && count.clubId === clubId && count.date === date && terminal > 0 ? count : null;
}

/** A count of the day as the server keeps it (239). */
export interface RecordedCount {
  id: string;
  total: number;
  countedAt: string;
  saved: boolean;
}

/**
 * What the saved entry's Terminal holds: the total of the count it names.
 * One that names none, though the day had been counted before it was last
 * saved, may hold that money or not (its amount was changed by hand, or typed
 * after a look at the count), and neither is known of one saved below its count.
 */
export function onlinePartInEntry(entry: { terminal: number; countId: string | null; savedAt: string } | null, counts: readonly RecordedCount[]): OnlinePart {
  if (!entry) return 'none';
  if (entry.countId !== null) {
    const named = counts.find(({ id, saved }) => saved && id === entry.countId);
    return named && Math.round(named.total) <= entry.terminal ? Math.round(named.total) : 'unknown';
  }
  return counts.some(({ countedAt, saved }) => saved || Date.parse(countedAt) <= Date.parse(entry.savedAt)) ? 'unknown' : 'none';
}

/**
 * What the form itself knows since the entry was loaded: null while Terminal
 * is still the entry's or typed over it, a count's total once one filled it,
 * `cleared` when it was emptied before that, `unknown` when it is not known.
 */
export type OnlinePartInForm = number | 'cleared' | 'unknown' | null;

/** Terminal was emptied: whatever is typed next is the person's own figure, which may hold the same payments. */
export const afterClearing = (inForm: OnlinePartInForm): OnlinePartInForm => (inForm === null || inForm === 'cleared' ? 'cleared' : 'unknown');

/** What the amount in Terminal holds now. Below its count it was typed over, so that is not known either. */
export function onlinePartInTerminal(terminal: number, inForm: OnlinePartInForm, inEntry: OnlinePart): OnlinePart {
  if (inForm === 'cleared') return inEntry === 'none' ? 'none' : 'unknown';
  const part = inForm ?? inEntry;
  return typeof part === 'number' && part > terminal ? 'unknown' : part;
}

/**
 * The one rule for adding online payments to an amount: its known online part
 * is exchanged for the new total, and what was typed on top stays. Null when
 * the part is not known, as the sum could have the same money twice.
 */
export function withOnlinePayments(terminal: number, part: OnlinePart, total: number): number | null {
  return part === 'unknown' ? null : terminal - (part === 'none' ? 0 : part) + total;
}

export type FillChoice =
  /** Nothing is lost by writing the total. */
  | { kind: 'fill'; amount: number }
  /** The person chooses; each result is shown. `add` is null when it would be a guess (`withOnlinePayments`). */
  | { kind: 'ask'; replace: number; add: number | null };

/**
 * What a new count does to the amount in Terminal, which holds `part` of the
 * online payments (`onlinePartInTerminal`). An amount that is there is never
 * replaced without asking, unless it is the total itself or exactly what an
 * earlier count had filled in; the same total again changes nothing.
 */
export function fillChoice(terminal: number, part: OnlinePart, total: number): FillChoice {
  if (terminal === 0 || terminal === part) return { kind: 'fill', amount: total };
  if (part === total || (terminal === total && typeof part !== 'number')) return { kind: 'fill', amount: terminal };
  return { kind: 'ask', replace: total, add: withOnlinePayments(terminal, part, total) };
}

/** What Save does about the count in the form. */
export type SaveCheck =
  /** Saved as typed: no count is in use. */
  | { kind: 'none' }
  | { kind: 'ready'; count: CountInUse }
  /** Counted again with another total: the person confirms the new amount first. */
  | { kind: 'changed'; count: CountInUse; amount: number }
  /** The same, but the amount was typed over and does not hold the earlier total: saved as typed, without a count. */
  | { kind: 'typed_over' }
  /** Too old, and it could not be counted again: the next Save goes on with the count there is. */
  | { kind: 'failed'; refused: CountRefused; count: CountInUse }
  /** The database refused the count, and Terminal still holds its money: nothing is saved without a new count or an amount typed by hand. */
  | { kind: 'refused' };

/**
 * What a count taken again at Save means for the amount in Terminal. `again` is
 * null when nothing was counted. The earlier count then stays in use: it is
 * still what the amount was filled from, so a save without it would leave its
 * payments to the next day as well. It counts as fresh again, so the person is
 * not held up by a second failure.
 */
export function checkRecount(terminal: number, before: CountInUse, again: CountInUse | null, now: number, refused: CountRefused = { status: 'failed' }): SaveCheck {
  if (!again) return { kind: 'failed', refused, count: { ...before, receivedAt: now } };
  if (again.total === before.total) return { kind: 'ready', count: again };
  const amount = withOnlinePayments(terminal, onlinePartInTerminal(terminal, before.total, 'none'), again.total);
  return amount === null ? { kind: 'typed_over' } : { kind: 'changed', count: again, amount };
}
