import { isQrUncounted, qrIncomeOf, type QrIncomeRow, type QrKind } from '@/lib/calculations/qrMoney';

/**
 * The QR field of the Daily Cash form (docs/plans/daily-cash-qr-field.md): who
 * fills it and what it shows. Pure; `daily-cash/QrIncomeField.tsx` renders it.
 * Who fills it is only ever the database's answer, so a read that failed never
 * opens the field for typing. What was typed stays until Save, also when the day
 * turns out to be counted: the database then refuses it, and the page names it.
 */
export type QrField =
  /** The day has no QR field. */
  | { status: 'off' }
  /** Not known yet who fills it. The save does not wait: as with `unknown`, it counts the day, or asks for the amount. */
  | { status: 'checking' }
  /** It could not be read who fills it or what it has. The save counts it, or asks for it. */
  | { status: 'unknown' }
  /** By hand, like Terminal. */
  | { status: 'typed' }
  /** Counted by the app; what a save now would put in it. */
  | { status: 'preview'; amount: number }
  /** Counted by the app and fixed. */
  | { status: 'counted'; amount: number }
  /** Counted by the app, but the payments could not be read when the day was saved. */
  | { status: 'uncounted' };

/** What the database answered to a save that took the field for another kind. */
export type QrRefusal =
  /** An amount was typed, but the app counts this day. */
  | 'automatic'
  /** The page did not show the field, and the app counts this day (248). */
  | 'outdated'
  /** The amount is missing: this day is typed. */
  | 'required'
  /** The day has no QR field. */
  | 'off';

const REFUSALS: Readonly<Record<string, QrRefusal>> = { qr_income_automatic: 'automatic', qr_page_outdated: 'outdated', qr_income_required: 'required', qr_income_off: 'off' };

/** Why the save's QR amount was refused (243), or null when that was not the reason. */
export function qrRefusalOf(error: { hint?: string | null } | null | undefined): QrRefusal | null {
  return REFUSALS[error?.hint ?? ''] ?? null;
}

/** What the form has of the day; a saved entry decides alone. */
export interface QrFieldInput {
  date: string;
  /** From which date the club has the field, as the page knew it when it was opened. */
  startsOn: string | null | undefined;
  entry: QrIncomeRow | null;
  /** The day's online payments, or null while there is no answer. */
  day: { total: number; qr?: { kind: QrKind } | null } | null;
  /** The answer failed, and no later one came, also while it is read again; or this member may not read it. */
  isUnread: boolean;
  /** The database's own answer to an earlier save of this day, newer than the page's. */
  refusal: QrRefusal | null;
  /** The field holds an amount that somebody typed and nobody saved or refused yet. */
  hasTyped: boolean;
}

export function qrField({ date, startsOn, entry, day, isUnread, refusal, hasTyped }: QrFieldInput): QrField {
  if (entry) {
    if (!entry.qr_kind) return { status: 'off' };
    if (entry.qr_kind === 'manual') return { status: 'typed' };
    return isQrUncounted(entry) ? { status: 'uncounted' } : { status: 'counted', amount: qrIncomeOf(entry)! };
  }
  if (refusal === 'off') return { status: 'off' };
  if (refusal === 'required' || (hasTyped && refusal === null)) return { status: 'typed' };
  if (day?.qr?.kind === 'auto' && !isUnread) return { status: 'preview', amount: Math.round(day.total) };
  // The page has not read the day again since: what it shows is from before.
  if (refusal === 'automatic' || refusal === 'outdated') return { status: 'unknown' };
  // The answer from before a refresh that failed still says who fills it, but not how much of it there is.
  if (day) return { status: !day.qr ? 'off' : day.qr.kind === 'manual' ? 'typed' : 'unknown' };
  if (!startsOn || date < startsOn) return { status: 'off' };
  return { status: isUnread ? 'unknown' : 'checking' };
}

/** Whether the form shows the day's QR as the app's to count: only then may a first save leave the amount to the database (248). */
export const isQrShownAsCounted = ({ status }: QrField): boolean => status !== 'off' && status !== 'typed';

/** Whether the form's total is without an amount that the day has or will have. */
export const isQrMissing = ({ status }: QrField): boolean => status === 'checking' || status === 'unknown' || status === 'uncounted';

/** The field's part of the form's total; null when it is not known, or typed and still empty. */
export function qrFieldAmount(field: QrField, typed: number | null): number | null {
  if (field.status === 'typed') return typed;
  return field.status === 'preview' || field.status === 'counted' ? field.amount : null;
}
