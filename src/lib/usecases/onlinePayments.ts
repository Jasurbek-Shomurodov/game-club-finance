import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addPaymentTotals,
  countPaymentFlags,
  coveringRange,
  mixedServiceNumbers,
  totalsOfRange,
  type InstantRange,
  type PaymentTotals,
} from '@/lib/calculations/onlinePayments';
import { CLOSE_REACH_DAYS, paymentCalendar, shiftPaymentDate, type DayClose, type PaymentCalendar } from '@/lib/calculations/paymentDays';
import {
  fetchFirstPaymentAt,
  fetchHeldPayments,
  fetchOnlinePaymentTotals,
  fetchPaymentDayCloses,
  fetchPaymentFlags,
  fetchPaymentSources,
  type PaymentsRange,
} from '@/lib/repositories/onlinePayments';
import { isTelegramReportClub } from '@/lib/telegram/clubChat';

/**
 * The online payments the payments bot saved, totalled per source (Click, Payme):
 * the one use case behind the owner bot's /payments, the 08:00 report's line,
 * the count on Daily Cash and the club group's message about it
 * (docs/plans/click-payments-bot.md). A day runs from the close of the day before
 * it to its own (`calculations/paymentDays.ts`), for every one of them. For checking only:
 * no other figure uses it. Every function throws when a part cannot be read,
 * so a total is never short without saying so.
 */

/** Business dates, both included. */
export interface BusinessDateRange {
  from: string;
  to: string;
}

export interface HeldServicePayments {
  /** The bot's own name. */
  name: string;
  /** One total per range asked for, in their order. */
  totals: PaymentTotals[];
}

export interface ServicePayments extends HeldServicePayments {
  /** The label its payments are counted under. */
  name: string;
  /** The business date of the first payment ever counted under it, or null when there is none. */
  firstDate: string | null;
  /** Its service numbers seen together in one group (`mixedServiceNumbers`), usually none. */
  mixedNumbers: number[];
}

export interface OnlinePayments {
  /** The sources of the club's groups, with or without payments in the ranges, and any other label its payments have. */
  services: ServicePayments[];
  /** Bots that are not their group's source: saved, never in a total. */
  unapproved: HeldServicePayments[];
  /** Messages for a person to look at, one count per range. */
  flags: number[];
  /** Where the last day of each range ends. Empty for groups without a club: nobody closes their days. */
  closes: DayClose[];
}

interface LoadOptions {
  ranges: readonly BusinessDateRange[];
  /** The club's own business-day start hour. */
  startHour: number;
  /** Only this source; what has no source (held services, flags) is then left out. */
  source?: string | null;
}

/** Whether there is anything to show: a payment or a flagged message in any of the ranges. */
export function hasOnlinePayments(payments: OnlinePayments | null): boolean {
  if (!payments) return false;
  return [...payments.services, ...payments.unapproved].some(({ totals }) => totals.some(({ count }) => count > 0))
    || payments.flags.some((count) => count > 0);
}

/** The club's online payments. Never includes a group that is not linked to it. */
export async function loadOnlinePayments(db: SupabaseClient, clubId: string, { ranges, startHour, source = null }: LoadOptions): Promise<OnlinePayments> {
  const calendar = await loadCalendar(db, clubId, ranges, startHour);
  return load(db, clubId, ranges.map(calendar.range), calendar, { closes: ranges.map(({ to }) => calendar.close(to)), source });
}

/** One day of a period. */
export interface PeriodDay extends PaymentTotals {
  date: string;
  close: DayClose;
}

/** Any number of days together: from the close of the day before the first to the close of the last. */
export interface PaymentsPeriod {
  /** One range: the whole period. */
  payments: OnlinePayments;
  start: Date;
  end: Date;
  /** Each day, when asked for; together they have exactly the period's payments. */
  days: PeriodDay[];
  /** The days that are over, have payment data and ended at the club's start hour, as nothing tells when they were closed. */
  unclosed: string[];
  /** When a day starts at this club, "06:00": where those days end. */
  startTime: string;
}

interface PeriodOptions {
  range: BusinessDateRange;
  startHour: number;
  now: Date;
  /** Also total each day by itself. */
  listDays: boolean;
  source?: string | null;
}

/** The club's payments of a period, by the same days as everywhere else. */
export async function loadOnlinePaymentsPeriod(
  db: SupabaseClient,
  clubId: string,
  { range, startHour, now, listDays, source = null }: PeriodOptions,
): Promise<PaymentsPeriod> {
  const calendar = await loadCalendar(db, clubId, [range], startHour);
  const dates = datesOf(range);
  const listed = listDays ? dates : [];
  const whole = calendar.range(range);
  // The period and its days from one read of the payments, so the days add up to it.
  const [services, uncounted] = await Promise.all([
    loadCounted(db, clubId, [whole, ...listed.map((date) => calendar.range({ from: date, to: date }))], calendar, source),
    loadUncounted(db, clubId, [whole], source),
  ]);
  const firstDate = services.map((service) => service.firstDate).filter((date) => date !== null).sort()[0];
  return {
    payments: { services: services.map((service) => ({ ...service, totals: service.totals.slice(0, 1) })), ...uncounted, closes: [calendar.close(range.to)] },
    ...whole,
    days: listed.map((date, index) => ({ date, close: calendar.close(date), ...addPaymentTotals(services.map(({ totals }) => totals[index + 1])) })),
    unclosed: firstDate === undefined ? [] : dates.filter((date) => {
      const { at, kind } = calendar.close(date);
      return date >= firstDate && at <= now && kind !== 'closed';
    }),
    startTime: `${String(startHour).padStart(2, '0')}:00`,
  };
}

function datesOf({ from, to }: BusinessDateRange): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = shiftPaymentDate(date, 1)) dates.push(date);
  return dates;
}

/** One day's payments, one range, and the moments they were counted from and up to. */
export interface PaymentsUntil {
  payments: OnlinePayments;
  from: Date;
  until: Date;
}

/** A one-range answer's services as the counts and the group's messages keep them. */
export const serviceTotals = ({ services }: OnlinePayments) => services.map(({ name, totals: [{ count, total }] }) => ({ name, count, total }));

interface DayOptions {
  /** The business date. */
  date: string;
  startHour: number;
  now: Date;
}

/**
 * A new count of the day: its payments up to now, or up to where the day has to
 * end (`newCount`). Null for a day that has not started.
 */
export async function countOnlinePayments(db: SupabaseClient, clubId: string, { date, startHour, now }: DayOptions): Promise<PaymentsUntil | null> {
  const calendar = await loadCalendar(db, clubId, [{ from: date, to: date }], startHour);
  const range = calendar.newCount(date, now);
  return range && { payments: await load(db, clubId, [range], calendar), from: range.start, until: range.end };
}

/** The day's payments as they stand at this moment: up to where the day ends, or up to `now` before that. Null for a day that has not started. */
export async function loadOnlinePaymentsUntil(db: SupabaseClient, clubId: string, { date, startHour, now }: DayOptions): Promise<PaymentsUntil | null> {
  const calendar = await loadCalendar(db, clubId, [{ from: date, to: date }], startHour);
  const { start, end } = calendar.range({ from: date, to: date });
  if (now <= start) return null;
  const until = now < end ? now : end;
  return { payments: await load(db, clubId, [{ start, end: until }], calendar), from: start, until };
}

/** What each service has in each of these moments' ranges, whatever days they are now part of. */
export async function loadServiceTotalsBetween(db: SupabaseClient, clubId: string, ranges: readonly PaymentsRange[]): Promise<Array<ReturnType<typeof serviceTotals>>> {
  if (ranges.length === 0) return [];
  const { labels, rowsOf } = await loadLabelled(db, clubId, ranges);
  return ranges.map((_, place) => labels.map((name) => ({ name, ...totalsOfRange(rowsOf(name), place) })));
}

/**
 * The payments of groups no club is linked to yet. Only for the clubs that
 * have a report target (`TELEGRAM_REPORT_TARGET_ENV`), whose groups the bot
 * reads: null when none of `clubIds` is one, so no other owner ever sees them.
 */
export async function loadUnlinkedOnlinePayments(
  db: SupabaseClient,
  clubIds: readonly string[],
  { ranges, startHour }: LoadOptions,
): Promise<OnlinePayments | null> {
  if (!clubIds.some(isTelegramReportClub)) return null;
  // No club, so nobody closes their days: they end at the start hour.
  const calendar = paymentCalendar(startHour, { counts: [], saves: [] });
  return load(db, null, ranges.map(calendar.range), calendar);
}

/** The club's days around these ranges, read once however long they are. */
async function loadCalendar(db: SupabaseClient, clubId: string, ranges: readonly BusinessDateRange[], startHour: number): Promise<PaymentCalendar> {
  const from = ranges.map((range) => range.from).sort()[0];
  const to = ranges.map((range) => range.to).sort().at(-1) as string;
  return paymentCalendar(startHour, await fetchPaymentDayCloses(db, clubId, shiftPaymentDate(from, -CLOSE_REACH_DAYS), shiftPaymentDate(to, CLOSE_REACH_DAYS)));
}

interface LoadedParts {
  closes?: DayClose[];
  source?: string | null;
}

async function load(
  db: SupabaseClient,
  clubId: string | null,
  instants: InstantRange[],
  calendar: PaymentCalendar,
  { closes = [], source = null }: LoadedParts = {},
): Promise<OnlinePayments> {
  const [services, uncounted] = await Promise.all([
    clubId === null ? [] : loadCounted(db, clubId, instants, calendar, source),
    loadUncounted(db, clubId, instants, source),
  ]);
  return { services, ...uncounted, closes };
}

/** What is in no total: the held services' payments and the flagged messages. Neither has a source, so for one source there are none. */
async function loadUncounted(
  db: SupabaseClient,
  clubId: string | null,
  instants: InstantRange[],
  source: string | null,
): Promise<Pick<OnlinePayments, 'unapproved' | 'flags'>> {
  if (source !== null) return { unapproved: [], flags: instants.map(() => 0) };
  const [held, flags] = await Promise.all([
    Promise.all(instants.map((range) => fetchHeldPayments(db, clubId, range))),
    fetchPaymentFlags(db, clubId, coveringRange(instants)),
  ]);
  const names = new Map(held.flat().map((row) => [Number(row.service_id), row.name]));
  const unapproved = [...names].map(([id, name]): HeldServicePayments => ({
    name,
    totals: held.map((rows) => {
      const row = rows.find(({ service_id: service }) => Number(service) === id);
      return { count: row?.payment_count ?? 0, total: Number(row?.total ?? 0) };
    }),
  }));
  return { unapproved, flags: instants.map((range) => countPaymentFlags(flags, range)) };
}

async function loadCounted(
  db: SupabaseClient,
  clubId: string,
  instants: InstantRange[],
  calendar: PaymentCalendar,
  source: string | null,
): Promise<ServicePayments[]> {
  const { labels, rowsOf } = await loadLabelled(db, clubId, instants);
  return Promise.all(labels.filter((name) => source === null || name.toLowerCase() === source.toLowerCase()).map(async (name): Promise<ServicePayments> => {
    const first = await fetchFirstPaymentAt(db, clubId, name);
    return {
      name,
      totals: instants.map((_, place) => totalsOfRange(rowsOf(name), place)),
      firstDate: first === null ? null : calendar.dateOf(new Date(first)),
      mixedNumbers: mixedServiceNumbers(rowsOf(name)),
    };
  }));
}

/** The payments of these ranges, read once for all of them, and the labels to show them under, in order. */
async function loadLabelled(db: SupabaseClient, clubId: string, ranges: readonly PaymentsRange[]) {
  const [sources, rows] = await Promise.all([fetchPaymentSources(db, clubId), fetchOnlinePaymentTotals(db, clubId, ranges)]);
  return {
    // A label the group had before stays with the payments counted under it.
    labels: [...new Set([...sources, ...rows.map(({ source }) => source)])],
    rowsOf: (name: string) => rows.filter(({ source }) => source === name),
  };
}
