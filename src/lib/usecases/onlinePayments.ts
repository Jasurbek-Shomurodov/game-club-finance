import type { SupabaseClient } from '@supabase/supabase-js';
import {
  countPaymentFlags,
  coveringRange,
  mixedServiceNumbers,
  sumMonitoredPayments,
  type InstantRange,
  type PaymentTotals,
} from '@/lib/calculations/onlinePayments';
import { CLOSE_REACH_DAYS, paymentCalendar, shiftPaymentDate, type DayClose, type PaymentCalendar } from '@/lib/calculations/paymentDays';
import {
  fetchFirstPaymentAt,
  fetchHeldPayments,
  fetchMonitoredPayments,
  fetchPaymentDayCloses,
  fetchPaymentFlags,
  fetchPaymentSources,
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
}

/** Whether there is anything to show: a payment or a flagged message in any of the ranges. */
export function hasOnlinePayments(payments: OnlinePayments | null): boolean {
  if (!payments) return false;
  return [...payments.services, ...payments.unapproved].some(({ totals }) => totals.some(({ count }) => count > 0))
    || payments.flags.some((count) => count > 0);
}

/** The club's online payments. Never includes a group that is not linked to it. */
export async function loadOnlinePayments(db: SupabaseClient, clubId: string, { ranges, startHour }: LoadOptions): Promise<OnlinePayments> {
  const calendar = await loadCalendar(db, clubId, ranges, startHour);
  return load(db, clubId, ranges.map(calendar.range), calendar, ranges.map(({ to }) => calendar.close(to)));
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
export async function loadServiceTotalsBetween(db: SupabaseClient, clubId: string, ranges: readonly InstantRange[]): Promise<Array<ReturnType<typeof serviceTotals>>> {
  if (ranges.length === 0) return [];
  const { labels, payments } = await loadLabelled(db, clubId, coveringRange(ranges));
  return ranges.map((range) => labels.map((name) => ({ name, ...sumMonitoredPayments(payments.filter(({ source }) => source === name), range) })));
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

async function load(
  db: SupabaseClient,
  clubId: string | null,
  instants: InstantRange[],
  calendar: PaymentCalendar,
  closes: DayClose[] = [],
): Promise<OnlinePayments> {
  // Read once over all the ranges, so a payment saved meanwhile cannot be in one of them only.
  const window = coveringRange(instants);
  const [services, held, flags] = await Promise.all([
    clubId === null ? [] : loadCounted(db, clubId, { instants, window, dateOf: calendar.dateOf }),
    Promise.all(instants.map((range) => fetchHeldPayments(db, clubId, range))),
    fetchPaymentFlags(db, clubId, window),
  ]);

  const names = new Map(held.flat().map((row) => [Number(row.service_id), row.name]));
  const unapproved = [...names].map(([id, name]): HeldServicePayments => ({
    name,
    totals: held.map((rows) => {
      const row = rows.find(({ service_id: service }) => Number(service) === id);
      return { count: row?.payment_count ?? 0, total: Number(row?.total ?? 0) };
    }),
  }));
  return { services, unapproved, flags: instants.map((range) => countPaymentFlags(flags, range)), closes };
}

async function loadCounted(
  db: SupabaseClient,
  clubId: string,
  { instants, window, dateOf }: { instants: InstantRange[]; window: InstantRange; dateOf: (at: Date) => string },
): Promise<ServicePayments[]> {
  const { labels, payments } = await loadLabelled(db, clubId, window);
  return Promise.all(labels.map(async (name): Promise<ServicePayments> => {
    const rows = payments.filter(({ source }) => source === name);
    const first = await fetchFirstPaymentAt(db, clubId, name);
    return {
      name,
      totals: instants.map((range) => sumMonitoredPayments(rows, range)),
      firstDate: first === null ? null : dateOf(new Date(first)),
      mixedNumbers: mixedServiceNumbers(rows),
    };
  }));
}

/** The payments of these moments, and the labels to show them under, in order. */
async function loadLabelled(db: SupabaseClient, clubId: string, window: InstantRange) {
  const [sources, payments] = await Promise.all([fetchPaymentSources(db, clubId), fetchMonitoredPayments(db, clubId, window)]);
  // A label the group had before stays with the payments counted under it.
  return { labels: [...new Set([...sources, ...payments.map(({ source }) => source)])], payments };
}
