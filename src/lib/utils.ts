// Shared date and business-day utilities.

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const DEFAULT_BUSINESS_DAY_START_HOUR = 0;

function isoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function normalizeBusinessDayStartHour(value: unknown): number {
  const hour = Number(value);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_BUSINESS_DAY_START_HOUR;
}

export function businessDayDate(date = new Date(), businessDayStartHour = DEFAULT_BUSINESS_DAY_START_HOUR): Date {
  const d = new Date(date);
  const startHour = normalizeBusinessDayStartHour(businessDayStartHour);

  if (d.getHours() < startHour) {
    d.setDate(d.getDate() - 1);
  }

  return d;
}

export function todayIso(date = new Date(), businessDayStartHour = DEFAULT_BUSINESS_DAY_START_HOUR): string {
  return isoDate(businessDayDate(date, businessDayStartHour));
}

/** The clubs operate in Uzbekistan; see docs/agents/architecture.md (Localization). */
export const APP_TIME_ZONE = 'Asia/Tashkent';

const wallClockFormats = new Map<string, Intl.DateTimeFormat>();

/** One formatter per time zone: making one costs far more than using it, and payment days ask thousands of times. */
function wallClockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = wallClockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
    });
    wallClockFormats.set(timeZone, format);
  }
  return format;
}

/**
 * Business date in the app time zone, for server code and the browser's
 * `useBusinessToday`. `todayIso` uses the process's or device's local clock,
 * which disagrees with the database for several hours a day outside Tashkent. This reads the wall clock in APP_TIME_ZONE instead,
 * then applies the same business-day rollback.
 */
export function serverTodayIso(
  date = new Date(),
  businessDayStartHour = DEFAULT_BUSINESS_DAY_START_HOUR,
  timeZone = APP_TIME_ZONE,
): string {
  const parts = wallClockFormat(timeZone).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  // Build a timezone-free local date from the zone's wall-clock fields.
  const wallClock = new Date(part('year'), part('month') - 1, part('day'), part('hour'));
  return todayIso(wallClock, businessDayStartHour);
}

/** Tashkent's offset from UTC all year round: Uzbekistan has no daylight saving time. */
const APP_TIME_ZONE_OFFSET = '+05:00';

/** The instant a Tashkent wall clock shows this ISO date and time. */
export function tashkentInstant(date: string, hour = 0, minute = 0, second = 0): Date {
  const time = [hour, minute, second].map((part) => String(part).padStart(2, '0')).join(':');
  return new Date(`${date}T${time}${APP_TIME_ZONE_OFFSET}`);
}

/**
 * The instants the business dates `from` to `to` cover: from the club's start
 * hour on `from` up to, not including, that hour on the day after `to`. The
 * inverse of `serverTodayIso`, for rows saved with a time instead of a date.
 */
export function businessRangeInstants(
  { from, to }: { from: string; to: string },
  businessDayStartHour: number,
): { start: Date; end: Date } {
  const startHour = normalizeBusinessDayStartHour(businessDayStartHour);
  const end = tashkentInstant(to, startHour);
  return { start: tashkentInstant(from, startHour), end: new Date(end.getTime() + 24 * 60 * 60 * 1_000) };
}

export function calendarTodayIso(date = new Date()): string {
  return isoDate(date);
}

export function currentYearMonth(date = new Date(), businessDayStartHour = DEFAULT_BUSINESS_DAY_START_HOUR): string {
  const d = businessDayDate(date, businessDayStartHour);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** The calendar month after a YYYY-MM month, as YYYY-MM. */
export function nextYearMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

/** The calendar month before a YYYY-MM month, as YYYY-MM. */
export function previousYearMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

export function monthRange(yearMonth: string): { from: string; to: string } {
  const [year, month] = yearMonth.split('-').map(Number);
  const fromDate = new Date(year, month - 1, 1);
  const toDate = new Date(year, month, 0);
  const from = isoDate(fromDate);
  const to = isoDate(toDate);
  return { from, to };
}

/** A `YYYY-MM-DD` value from a URL parameter, or null when it is missing or not a real calendar date. */
export function isoDateParam(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

/** A `YYYY-MM` query value, or null when it is missing or not a real month. */
export function yearMonthParam(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  return value;
}
