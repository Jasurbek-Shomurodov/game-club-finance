// Tests for shared date and business-day utilities.

import { describe, expect, it } from 'vitest';
import {
  businessDayDate,
  businessRangeInstants,
  calendarTodayIso,
  isoDateParam,
  yearMonthParam,
  currentYearMonth,
  monthRange,
  nextYearMonth,
  previousYearMonth,
  normalizeBusinessDayStartHour,
  serverTodayIso,
  tashkentInstant,
  todayIso,
} from './utils';

describe('business day date helpers', () => {
  it('defaults to midnight business days', () => {
    expect(todayIso(new Date(2026, 6, 4, 5, 59, 59))).toBe('2026-07-04');
  });

  it('keeps entries before 6:00 AM on the previous club day', () => {
    expect(todayIso(new Date(2026, 6, 4, 5, 59, 59), 6)).toBe('2026-07-03');
  });

  it('starts the new club day at 6:00 AM', () => {
    expect(todayIso(new Date(2026, 6, 4, 6, 0, 0), 6)).toBe('2026-07-04');
  });

  it('uses the business day for current month defaults', () => {
    expect(currentYearMonth(new Date(2026, 6, 1, 5, 30, 0), 6)).toBe('2026-06');
    expect(currentYearMonth(new Date(2026, 6, 1, 6, 0, 0), 6)).toBe('2026-07');
  });

  it('keeps a calendar-date helper for places that need the real date', () => {
    expect(calendarTodayIso(new Date(2026, 6, 4, 5, 59, 59))).toBe('2026-07-04');
  });

  it('returns month boundaries for a selected month', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('returns the following month across a year boundary', () => {
    expect(nextYearMonth('2026-09')).toBe('2026-10');
    expect(nextYearMonth('2026-12')).toBe('2027-01');
    expect(previousYearMonth('2026-11')).toBe('2026-10');
    expect(previousYearMonth('2027-01')).toBe('2026-12');
  });

  it('returns a date object shifted to the business day when before 6:00 AM', () => {
    const businessDate = businessDayDate(new Date(2026, 0, 1, 1, 0, 0), 6);

    expect(businessDate.getFullYear()).toBe(2025);
    expect(businessDate.getMonth()).toBe(11);
    expect(businessDate.getDate()).toBe(31);
  });

  it('normalizes invalid business day hours back to midnight', () => {
    expect(normalizeBusinessDayStartHour(6)).toBe(6);
    expect(normalizeBusinessDayStartHour('23')).toBe(23);
    expect(normalizeBusinessDayStartHour(24)).toBe(0);
    expect(normalizeBusinessDayStartHour('bad')).toBe(0);
  });
});

describe('serverTodayIso', () => {
  it('uses the Tashkent wall clock regardless of the server time zone', () => {
    // 2026-07-03 20:30 UTC is 2026-07-04 01:30 in Tashkent (UTC+5).
    const instant = new Date(Date.UTC(2026, 6, 3, 20, 30));
    expect(serverTodayIso(instant)).toBe('2026-07-04');
  });

  it('applies the business-day start hour in Tashkent time', () => {
    // 00:30 UTC = 05:30 Tashkent: before a 6:00 start, still the previous business day.
    expect(serverTodayIso(new Date(Date.UTC(2026, 6, 4, 0, 30)), 6)).toBe('2026-07-03');
    // 01:00 UTC = 06:00 Tashkent: the new business day has started.
    expect(serverTodayIso(new Date(Date.UTC(2026, 6, 4, 1, 0)), 6)).toBe('2026-07-04');
  });
});

describe('yearMonthParam', () => {
  it('keeps a real month and drops anything else', () => {
    expect(yearMonthParam('2026-10')).toBe('2026-10');
    expect(yearMonthParam('2026-13')).toBeNull();
    expect(yearMonthParam('2026-00')).toBeNull();
    expect(yearMonthParam('2026-10-01')).toBeNull();
    expect(yearMonthParam(null)).toBeNull();
  });
});

describe('isoDateParam', () => {
  it('keeps a real calendar date', () => {
    expect(isoDateParam('2026-11-05')).toBe('2026-11-05');
  });

  it('drops missing, malformed and impossible dates', () => {
    expect(isoDateParam(null)).toBeNull();
    expect(isoDateParam('')).toBeNull();
    expect(isoDateParam('2026-11')).toBeNull();
    expect(isoDateParam('2026-02-30')).toBeNull();
    expect(isoDateParam('5 November')).toBeNull();
  });
});

describe('business dates as instants', () => {
  it('reads a Tashkent wall clock', () => {
    expect(tashkentInstant('2026-12-25', 21, 15, 35).toISOString()).toBe('2026-12-25T16:15:35.000Z');
    expect(tashkentInstant('2026-01-01').toISOString()).toBe('2025-12-31T19:00:00.000Z');
  });

  it('covers the dates from the start hour to the same hour after the last one', () => {
    const { start, end } = businessRangeInstants({ from: '2026-12-01', to: '2026-12-31' }, 6);
    expect([start.toISOString(), end.toISOString()]).toEqual(['2026-12-01T01:00:00.000Z', '2027-01-01T01:00:00.000Z']);
  });

  it('is the inverse of serverTodayIso', () => {
    for (const startHour of [0, 6]) {
      const { start, end } = businessRangeInstants({ from: '2026-12-25', to: '2026-12-25' }, startHour);
      expect(serverTodayIso(new Date(start.getTime() - 1), startHour)).toBe('2026-12-24');
      expect(serverTodayIso(start, startHour)).toBe('2026-12-25');
      expect(serverTodayIso(new Date(end.getTime() - 1), startHour)).toBe('2026-12-25');
      expect(serverTodayIso(end, startHour)).toBe('2026-12-26');
    }
  });
});
