import { formatDateDigits } from '@/lib/formatters';
import type { TerminalKindRow } from '@/lib/calculations/terminalReports';
import type { TerminalReportDay } from '@/lib/repositories/terminalReports';

/**
 * The Terminal field of the Daily Cash form (docs/plans/terminal-report-photos.md,
 * slice 3): typed, or the sum of the day's approved report photos, which nobody
 * types. Pure; `daily-cash/TerminalReportField.tsx` renders it. Which of the two
 * it is is only ever the database's answer: a read that failed never opens the
 * field for typing.
 */
export type TerminalField =
  /** By hand: a club or a day without reports. */
  | { status: 'typed' }
  /** Not known yet what the reports give. The save does not wait: the database takes them itself. */
  | { status: 'checking' }
  /** It could not be read. The save takes the reports all the same. */
  | { status: 'unknown' }
  /** What a save now would put in it; the amount is null while no report is approved. */
  | { status: 'preview'; amount: number | null; photos: number }
  /** Saved from the approved reports. */
  | { status: 'report'; amount: number }
  /** Saved without an approved report: it counts as 0. */
  | { status: 'missing' }
  /** Saved by maintenance; no report changes it. */
  | { status: 'maintenance'; amount: number };

/** What the database answered to a save that took the field for another kind (265). */
export type TerminalRefusal =
  /** The page did not show that Terminal comes from the reports. */
  | 'outdated'
  /** An amount, or its kind, was sent for a day of the reports. */
  | 'typed'
  /** Terminal of this day is typed. */
  | 'off';

const REFUSALS: Readonly<Record<string, TerminalRefusal>> = {
  terminal_page_outdated: 'outdated', terminal_from_reports: 'typed', terminal_kind_set_by_app: 'typed', terminal_reports_off: 'off',
};

/** Why the save's Terminal was refused, or null when that was not the reason. */
export function terminalRefusalOf(error: { hint?: string | null } | null | undefined): TerminalRefusal | null {
  return REFUSALS[error?.hint ?? ''] ?? null;
}

/** The save met another one, or an approval in the group, and gave up waiting (55P03) or was ended (40P01): nothing is saved. */
export const isSaveBusyError = (error: { code?: string | null } | null | undefined): boolean => error?.code === '55P03' || error?.code === '40P01';

export interface TerminalFieldInput {
  date: string;
  /** From which date the club's Terminal comes from reports, as the page knew it when it was opened. */
  startsOn: string | null | undefined;
  /** The saved entry decides alone. */
  entry: (TerminalKindRow & { terminal_income: number }) | null;
  /** What the database says of the day, or null while there is no answer. */
  day: TerminalReportDay | null;
  /** The answer failed, and no later one came. */
  isUnread: boolean;
  /** The database's own answer to an earlier save of this day, newer than the page's. */
  refusal: TerminalRefusal | null;
}

/** Whether the page has to ask what the day's reports give; never for a club without a start date. */
export const mayHaveTerminalReports = ({ date, startsOn, refusal }: Pick<TerminalFieldInput, 'date' | 'startsOn' | 'refusal'>): boolean => (
  refusal === null ? Boolean(startsOn && date >= startsOn) : refusal !== 'off'
);

/**
 * The saved entry with what its day's reports give now: a photo approved or taken
 * back in Telegram changes the entry in the same step, and `day` is read again
 * whenever the page is looked at, the entry only when it is opened or saved. A
 * typed amount and one of maintenance are not the reports'.
 */
export function withReportDay<T extends TerminalKindRow & { terminal_income: number }>(entry: T | null, day: TerminalReportDay | null): T | null {
  if (!entry || !day?.on || (entry.terminal_kind !== 'report' && entry.terminal_kind !== 'missing')) return entry;
  return { ...entry, terminal_income: day.amount ?? 0, terminal_kind: day.amount === null ? 'missing' : 'report' };
}

export function terminalField({ date, startsOn, entry, day, isUnread, refusal }: TerminalFieldInput): TerminalField {
  if (entry) {
    if (!entry.terminal_kind) return { status: 'typed' };
    return entry.terminal_kind === 'missing' ? { status: 'missing' } : { status: entry.terminal_kind, amount: Number(entry.terminal_income) };
  }
  if (!mayHaveTerminalReports({ date, startsOn, refusal })) return { status: 'typed' };
  if (day?.on === false) {
    // An answer from before the refusal; without one, a refresh that failed does not close the field over what was typed.
    return { status: refusal === null ? 'typed' : 'unknown' };
  }
  if (isUnread) return { status: 'unknown' };
  return day ? { status: 'preview', amount: day.amount, photos: day.photos } : { status: 'checking' };
}

/** Whether the day's Terminal is typed; otherwise a save sends no amount. */
export const isTerminalTyped = ({ status }: TerminalField): boolean => status === 'typed';

/** The field's part of the form's total; null when the day has none, or it is not known. */
export function terminalFieldAmount(field: TerminalField, typed: number): number | null {
  if (field.status === 'typed') return typed;
  if (field.status === 'missing') return 0;
  return 'amount' in field ? field.amount : null;
}

/** The caption a report's photo of this date is sent to the club's group with. */
export const terminalPhotoCaption = (date: string): string => `/terminal ${formatDateDigits(date)}`;
