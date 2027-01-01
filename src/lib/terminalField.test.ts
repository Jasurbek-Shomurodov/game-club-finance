import { describe, expect, it } from 'vitest';
import {
  isSaveBusyError, isTerminalTyped, mayHaveTerminalReports, terminalField, terminalFieldAmount, terminalPhotoCaption, terminalRefusalOf, withReportDay, type TerminalFieldInput,
} from './terminalField';

const START = '2026-12-27';
const reported = { on: true, amount: 1_250_000, photos: 2 };
const none = { on: true, amount: null, photos: 0 };
const typedDay = { on: false, amount: null, photos: 0 };
const field = (input: Partial<TerminalFieldInput> = {}) => terminalField({ date: START, startsOn: START, entry: null, day: null, isUnread: false, refusal: null, ...input });

describe('Terminal of a day without an entry', () => {
  it('is typed, and nothing is asked about it, for a club without a start date and on a day before it', () => {
    for (const startsOn of [null, undefined, '2026-12-28']) {
      expect(field({ startsOn, isUnread: true })).toEqual({ status: 'typed' });
      expect(mayHaveTerminalReports({ date: START, startsOn, refusal: null })).toBe(false);
    }
    expect(mayHaveTerminalReports({ date: START, startsOn: START, refusal: null })).toBe(true);
  });

  it('shows what a save now would put in it, and never opens for typing without an answer', () => {
    expect(field()).toEqual({ status: 'checking' });
    expect(field({ day: reported })).toEqual({ status: 'preview', amount: 1_250_000, photos: 2 });
    expect(field({ day: none })).toEqual({ status: 'preview', amount: null, photos: 0 });
    expect(field({ isUnread: true })).toEqual({ status: 'unknown' });
    expect(field({ isUnread: true, day: reported })).toEqual({ status: 'unknown' });
  });

  it('follows the database over what the page knew', () => {
    expect(field({ day: typedDay })).toEqual({ status: 'typed' });
    expect(field({ day: typedDay, isUnread: true })).toEqual({ status: 'typed' });
    expect(field({ refusal: 'off', day: reported })).toEqual({ status: 'typed' });
    for (const refusal of ['outdated', 'typed'] as const) {
      expect(field({ startsOn: null, refusal })).toEqual({ status: 'checking' });
      expect(field({ startsOn: null, refusal, day: reported })).toMatchObject({ status: 'preview' });
      expect(field({ startsOn: null, refusal, day: typedDay })).toEqual({ status: 'unknown' });
    }
  });
});

describe('Terminal of a saved day', () => {
  const entry = (terminal_kind: 'report' | 'missing' | 'maintenance' | null | undefined, terminal_income = 900) => ({ terminal_kind, terminal_income });

  it('is what the entry says, whatever else is known', () => {
    const at = (saved: ReturnType<typeof entry>) => field({ entry: saved, startsOn: null, day: reported, isUnread: true, refusal: 'outdated' });
    expect([entry(null), entry(undefined), entry('report'), entry('missing', 0), entry('maintenance', 0)].map(at)).toEqual([
      { status: 'typed' }, { status: 'typed' }, { status: 'report', amount: 900 }, { status: 'missing' }, { status: 'maintenance', amount: 0 },
    ]);
  });

  it('follows an approval and a cancel in Telegram; a typed amount and one of maintenance do not', () => {
    expect(withReportDay(entry('missing', 0), reported)).toEqual(entry('report', 1_250_000));
    expect(withReportDay(entry('report'), none)).toEqual(entry('missing', 0));
    expect(withReportDay(entry('missing', 0), { on: true, amount: 0, photos: 1 })).toEqual(entry('report', 0));
    for (const saved of [entry(null), entry('maintenance')]) expect(withReportDay(saved, reported)).toBe(saved);
    const saved = entry('report');
    for (const day of [null, typedDay]) expect(withReportDay(saved, day)).toBe(saved);
    expect(withReportDay(null, reported)).toBeNull();
  });
});

it('adds to the form\'s total only an amount that is known', () => {
  expect(terminalFieldAmount({ status: 'typed' }, 5)).toBe(5);
  expect(terminalFieldAmount({ status: 'report', amount: 7 }, 5)).toBe(7);
  expect(terminalFieldAmount({ status: 'preview', amount: 0, photos: 1 }, 5)).toBe(0);
  for (const status of ['checking', 'unknown'] as const) expect(terminalFieldAmount({ status }, 5)).toBeNull();
  // Saved without a report, it counts as 0, which the total has too.
  expect(terminalFieldAmount({ status: 'missing' }, 5)).toBe(0);
  expect(terminalFieldAmount({ status: 'preview', amount: null, photos: 0 }, 5)).toBeNull();
  expect([isTerminalTyped({ status: 'typed' }), isTerminalTyped({ status: 'missing' })]).toEqual([true, false]);
});

it('knows the database\'s refusals by their hints', () => {
  expect(['terminal_page_outdated', 'terminal_from_reports', 'terminal_kind_set_by_app', 'terminal_reports_off', 'qr_income_off', null].map((hint) => terminalRefusalOf({ hint })))
    .toEqual(['outdated', 'typed', 'typed', 'off', null, null]);
  expect(terminalRefusalOf(null)).toBeNull();
  expect(['55P03', '40P01', '42501', null].map((code) => isSaveBusyError({ code }))).toEqual([true, true, false, false]);
  expect(isSaveBusyError(null)).toBe(false);
});

it('gives the caption with the date as the bot reads it', () => {
  expect(terminalPhotoCaption('2026-12-31')).toBe('/terminal 31.12.2026');
});
