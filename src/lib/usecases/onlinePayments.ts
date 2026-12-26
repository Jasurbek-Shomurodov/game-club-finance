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
import { qrIncomeOf } from '@/lib/calculations/qrMoney';
import type { NotCounted } from '@/lib/onlinePaymentsCount';
import { fetchDailyCashGlanceRows } from '@/lib/repositories/dailyCash';
import { arePaymentsKnown, CLOSE_REACH_DAYS, paymentCalendar, qrDay, shiftPaymentDate, type QrDay, type SavedDay, type CountBlock, type CurrentPaymentDay, type DayClose, type PaymentCalendar } from '@/lib/calculations/paymentDays';
import {
  fetchFirstPaymentAt,
  fetchHeldPayments,
  fetchLinkTimes,
  fetchOnlinePaymentTotals,
  fetchOnlinePaymentsUse,
  fetchPaymentDayCloses,
  fetchPaymentFlags,
  fetchPaymentSources,
  fetchQrIncomeFrom,
  type OnlinePaymentsUse,
  type PaymentsRange,
} from '@/lib/repositories/onlinePayments';
import { isTelegramReportClub } from '@/lib/telegram/clubChat';
import { businessRangeInstants, serverTodayIso } from '@/lib/utils';

/**
 * The online payments the payments bot saved, totalled per source (Click, Payme):
 * the one use case behind the owner bot's /payments, the 08:00 report's line,
 * the count and the card on Daily Cash and the club group's message about it
 * (docs/plans/click-payments-bot.md). A day runs from the close of the day before
 * it to its own (`calculations/paymentDays.ts`), for every one of them, and
 * "today" is the day that is not closed yet (`current` there). Before a club's QR
 * field (`qrIncomeFrom`) they are for checking only; from then on the database
 * puts a day's payments into its QR income when its entry is first saved (243),
 * over the same time as here. Every function throws when a part cannot be read,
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
  /** The date from which the club's payments are income, in its QR field; absent or null: they are for checking only. */
  qrIncomeFrom?: string | null;
  /** Whether all or only some of the ranges' days with the QR field have it typed by hand, so that these payments are not in it; absent when none has. */
  typedQr?: 'all' | 'some';
}

interface LoadOptions {
  ranges: readonly BusinessDateRange[];
  /** The club's own business-day start hour. */
  startHour: number;
  now: Date;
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
export async function loadOnlinePayments(db: SupabaseClient, clubId: string, { ranges, startHour, now, source = null }: LoadOptions): Promise<OnlinePayments> {
  const calendar = await loadCalendar(db, clubId, ranges, startHour, now);
  return withTypedQr(db, clubId, { ranges, startHour, calendar }, load(db, clubId, ranges.map(calendar.range), calendar, { closes: ranges.map(({ to }) => calendar.close(to)), source }));
}

/** The club's payment day at this moment. */
export async function loadCurrentPaymentDay(db: SupabaseClient, clubId: string, { startHour, now }: Pick<DayOptions, 'startHour' | 'now'>): Promise<CurrentPaymentDay> {
  const today = serverTodayIso(now, startHour);
  return (await loadCalendar(db, clubId, [{ from: today, to: today }], startHour, now)).current();
}

/** Today, yesterday and the month so far, in this order. */
export type RecentRanges = readonly [today: BusinessDateRange, yesterday: BusinessDateRange, month: BusinessDateRange];

export function recentRanges(today: string): RecentRanges {
  const yesterday = shiftPaymentDate(today, -1);
  return [{ from: today, to: today }, { from: yesterday, to: yesterday }, { from: `${today.slice(0, 7)}-01`, to: today }];
}

export interface RecentPayments {
  /** One total per range. */
  payments: OnlinePayments;
  ranges: RecentRanges;
  /** Since when today counts. */
  since: DayClose;
}

/** The club's payments of its current payment day, the day before it and the month up to it, all by one read of its closings. */
export async function loadRecentOnlinePayments(
  db: SupabaseClient,
  clubId: string,
  { startHour, now, source = null }: Pick<PeriodOptions, 'startHour' | 'now' | 'source'>,
): Promise<RecentPayments> {
  const today = serverTodayIso(now, startHour);
  // While yesterday waits to be closed it is today here, and the day before it is yesterday, which can be in an earlier month.
  const from = [`${shiftPaymentDate(today, -1).slice(0, 7)}-01`, shiftPaymentDate(today, -2)].sort()[0];
  const calendar = await loadCalendar(db, clubId, [{ from, to: shiftPaymentDate(today, 1) }], startHour, now);
  const { date, since } = calendar.current();
  const ranges = recentRanges(date);
  const payments = load(db, clubId, ranges.map(calendar.range), calendar, { closes: ranges.map(({ to }) => calendar.close(to)), source });
  return { payments: await withTypedQr(db, clubId, { ranges, startHour, calendar }, payments), ranges, since };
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
  /** The day before the period while it is not closed and takes its payments: the period has not begun. */
  waitingFor: string | null;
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
  options: PeriodOptions,
): Promise<PaymentsPeriod> {
  const calendar = await loadCalendar(db, clubId, [options.range], options.startHour, options.now);
  const period = await loadPeriod(db, clubId, calendar, options);
  return { ...period, payments: await withTypedQr(db, clubId, { ranges: [options.range], startHour: options.startHour, calendar }, period.payments) };
}

/** The payments with which of the ranges' days are typed by hand. A club without the QR field in them is not read for it. */
async function withTypedQr(
  db: SupabaseClient,
  clubId: string,
  { ranges, startHour, calendar }: { ranges: readonly BusinessDateRange[]; startHour: number; calendar: LoadedCalendar },
  loading: OnlinePayments | Promise<OnlinePayments>,
): Promise<OnlinePayments> {
  const startsOn = calendar.qrIncomeFrom;
  const dates = startsOn === null ? [] : [...new Set(ranges.flatMap(datesOf))].filter((date) => date >= startsOn);
  if (dates.length === 0) return loading;
  const [payments, linkedAt] = await Promise.all([loading, fetchLinkTimes(db, clubId)]);
  const fields = dates.flatMap((date) => qrDay(date, { entry: calendar.entryOf(date), startsOn, isCounted: arePaymentsKnown(linkedAt, startOfDay(date, startHour)), now: { count: 0, total: 0 } }) ?? []);
  const typed = fields.filter(({ kind }) => kind === 'manual').length;
  return typed === 0 ? payments : { ...payments, typedQr: typed === fields.length ? 'all' : 'some' };
}

const startOfDay = (date: string, startHour: number) => businessRangeInstants({ from: date, to: date }, startHour).start;

async function loadPeriod(
  db: SupabaseClient,
  clubId: string,
  calendar: LoadedCalendar,
  { range, startHour, now, listDays, source = null }: PeriodOptions,
): Promise<PaymentsPeriod> {
  const dates = datesOf(range);
  const listed = listDays ? dates : [];
  const whole = calendar.range(range);
  // The period and its days from one read of the payments, so the days add up to it.
  const [services, uncounted] = await Promise.all([
    loadCounted(db, clubId, [whole, ...listed.map((date) => calendar.range({ from: date, to: date }))], calendar, source),
    loadUncounted(db, clubId, [whole], source),
  ]);
  const firstDate = firstPaymentDate(services);
  return {
    payments: { services: services.map((service) => ({ ...service, totals: service.totals.slice(0, 1) })), ...uncounted, closes: [calendar.close(range.to)], ...(calendar.qrIncomeFrom === null ? {} : { qrIncomeFrom: calendar.qrIncomeFrom }) },
    ...whole,
    days: listed.map((date, index) => ({ date, close: calendar.close(date), ...addPaymentTotals(services.map(({ totals }) => totals[index + 1])) })),
    unclosed: firstDate === null ? [] : dates.filter((date) => {
      const { at, kind } = calendar.close(date);
      return date >= firstDate && at <= now && (kind === 'open' || kind === 'later');
    }),
    startTime: `${String(startHour).padStart(2, '0')}:00`,
    waitingFor: calendar.waiting !== null && calendar.waiting < range.from ? calendar.waiting : null,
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

/** What a one-range answer leaves out of its totals. */
export const notCounted = ({ flags, unapproved }: OnlinePayments): NotCounted => ({
  flags: flags[0],
  unapproved: unapproved.map(({ name, totals: [{ count, total }] }) => ({ name, count, total })).filter(({ count }) => count > 0),
});

interface DayOptions {
  /** The business date. */
  date: string;
  startHour: number;
  now: Date;
}

/**
 * A new count of the day: its payments up to now, or up to where the day has to
 * end (`newCount`). A block, with nothing read, when the day before it has to be
 * closed or counted first. Null for a day that has not started.
 */
export async function countOnlinePayments(db: SupabaseClient, clubId: string, { date, startHour, now }: DayOptions): Promise<PaymentsUntil | CountBlock | null> {
  const calendar = await loadCalendar(db, clubId, [{ from: date, to: date }], startHour, now);
  const range = calendar.newCount(date);
  if (range === null || 'why' in range) return range;
  return { payments: await load(db, clubId, [range], calendar), from: range.start, until: range.end };
}

/** The day's payments as they stand at this moment: up to where the day ends, or up to `now` before that. Null for a day that has not started. */
export async function loadOnlinePaymentsUntil(db: SupabaseClient, clubId: string, options: DayOptions): Promise<PaymentsUntil | null> {
  const { date, startHour, now } = options;
  return loadUntil(db, clubId, await loadCalendar(db, clubId, [{ from: date, to: date }], startHour, now), options);
}

async function loadUntil(db: SupabaseClient, clubId: string, calendar: LoadedCalendar, { date, now }: Pick<DayOptions, 'date' | 'now'>, range = calendar.range({ from: date, to: date })): Promise<PaymentsUntil | null> {
  const { start, end } = range;
  if (now <= start) return null;
  const until = now < end ? now : end;
  return { payments: await load(db, clubId, [{ start, end: until }], calendar, { closes: [calendar.close(date)] }), from: start, until };
}

/** A day's online payments as Daily Cash shows them: totals only, never a payment. */
export interface OnlinePaymentsDay extends NotCounted, PaymentTotals {
  /** The club's, whatever the day: with `none` there is nothing to show on any day. */
  use: OnlinePaymentsUse;
  date: string;
  /** The payments counted: from this moment on, and before the other. Null for a day that has only just begun. */
  range: { from: string; until: string } | null;
  /** `open`: up to now. `closed`: up to its close. `cutoff`: up to the club's start hour, as nothing tells when it was closed. */
  end: 'open' | 'closed' | 'cutoff';
  /** Every source, those without payments too. */
  services: Array<PaymentTotals & { name: string; firstDate: string | null }>;
  /** The day before it while that is not closed and takes this day's payments: this one has none yet. */
  waitingFor: string | null;
  /** Once the day is closed and the next one is current: that date, and its payments from the closing (`from`) up to now. */
  next: (PaymentTotals & { date: string; from: string }) | null;
  /**
   * The day's QR field (243), or null when it has none; absent for a club that
   * never had the field. For an automatic day without an entry the figures here
   * are exactly what a save now would put into it; for a saved one they are the
   * payments of the same time as they are now.
   */
  qr?: QrDay | null;
}

/** The day for looking at, up to the same moments as `loadOnlinePaymentsUntil`. */
export async function loadOnlinePaymentsDay(db: SupabaseClient, clubId: string, options: DayOptions): Promise<OnlinePaymentsDay> {
  const { date, startHour, now } = options;
  const [use, calendar] = await Promise.all([
    fetchOnlinePaymentsUse(db, clubId),
    loadCalendar(db, clubId, [{ from: date, to: date }], startHour, now),
  ]);
  const entry = calendar.entryOf(date);
  const hasField = entry === null && calendar.qrIncomeFrom !== null && date >= calendar.qrIncomeFrom;
  const isCounted = hasField && use === 'linked' && arePaymentsKnown(await fetchLinkTimes(db, clubId), startOfDay(date, startHour));
  const qrOf = (totals: PaymentTotals) => (calendar.qrIncomeFrom === null && !entry?.qr_kind ? {} : { qr: qrDay(date, { entry, startsOn: calendar.qrIncomeFrom, isCounted, now: totals }) });
  const nothing = { count: 0, total: 0 };
  const empty = { use, date, range: null, end: 'open' as const, services: [], ...nothing, flags: 0, unapproved: [], waitingFor: null, next: null, ...qrOf(nothing) };
  if (use === 'none') return empty;
  const close = calendar.close(date);
  const following = shiftPaymentDate(date, 1);
  const isNextCurrent = close.kind === 'closed' && calendar.current().date === following;
  const waitingFor = calendar.waiting === shiftPaymentDate(date, -1) ? calendar.waiting : null;
  const [day, [since = null]] = await Promise.all([
    // Before its first save an automatic day shows what the save would count, also while the day before it is not saved.
    loadUntil(db, clubId, calendar, options, isCounted ? calendar.saveRange(date) : undefined),
    loadServiceTotalsBetween(db, clubId, isNextCurrent ? [{ start: close.at, end: now }] : []),
  ]);
  if (!day) return { ...empty, waitingFor };
  const { payments, from, until } = day;
  const totals = addPaymentTotals(serviceTotals(payments));
  return {
    use,
    date,
    range: { from: from.toISOString(), until: until.toISOString() },
    end: close.at > now || close.kind === 'waiting' ? 'open' : close.kind === 'closed' ? 'closed' : 'cutoff',
    services: payments.services.map(({ name, firstDate, totals: [totals] }) => ({ name, firstDate, ...totals })),
    ...totals,
    ...notCounted(payments),
    waitingFor,
    next: since && { date: following, from: close.at.toISOString(), ...addPaymentTotals(since) },
    ...qrOf(totals),
  };
}

/**
 * A month's days as Daily Cash shows them, with each day's saved Terminal amount
 * (null without an entry) and, on a day with the QR field, its QR amount: null
 * while its payments are not counted. `qr` is absent on every other day.
 */
export interface OnlinePaymentsMonth extends PaymentTotals {
  range: BusinessDateRange;
  /** The business date of the first payment ever, or null when there is none. */
  firstDate: string | null;
  days: Array<PaymentTotals & { date: string; terminal: number | null; qr?: number | null }>;
}

/** The days of a calendar month (`range`: its first and last date) that has begun, up to the club's current payment day, by the period `/payments` shows. A month whose day before it is not closed yet has its first day only, still empty. */
export async function loadOnlinePaymentsMonth(db: SupabaseClient, clubId: string, { range: month, startHour, now }: Omit<PeriodOptions, 'listDays' | 'source'>): Promise<OnlinePaymentsMonth> {
  const today = serverTodayIso(now, startHour);
  const running = month.to >= today;
  const calendar = await loadCalendar(db, clubId, [running ? { from: month.from, to: shiftPaymentDate(today, 1) } : month], startHour, now);
  const current = running ? calendar.current().date : month.to;
  const range = { from: month.from, to: [month.from, current < month.to ? current : month.to].sort()[1] };
  const [{ payments, days }, entries] = await Promise.all([
    loadPeriod(db, clubId, calendar, { range, startHour, now, listDays: true }),
    fetchDailyCashGlanceRows(db, clubId, range.from, range.to),
  ]);
  const entryOf = new Map(entries.map((entry) => [entry.date.slice(0, 10), entry]));
  return {
    range,
    ...addPaymentTotals(serviceTotals(payments)),
    firstDate: firstPaymentDate(payments.services),
    days: days.map(({ date, count, total }) => {
      const entry = entryOf.get(date);
      return { date, count, total, terminal: entry ? Number(entry.terminal_income ?? 0) : null, ...(entry?.qr_kind ? { qr: qrIncomeOf(entry) } : {}) };
    }),
  };
}

const firstPaymentDate = (services: readonly ServicePayments[]) => services.map(({ firstDate }) => firstDate).filter((date) => date !== null).sort()[0] ?? null;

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
  { ranges, startHour, now }: LoadOptions,
): Promise<OnlinePayments | null> {
  if (!clubIds.some(isTelegramReportClub)) return null;
  const calendar = await loadCalendar(db, null, ranges, startHour, now);
  return load(db, null, ranges.map(calendar.range), calendar);
}

interface LoadedCalendar extends PaymentCalendar {
  /** The day of a payment made at any moment, with the closings around it read when they are not among the calendar's own. */
  dateOfAny(at: Date): Promise<string>;
  /** From when the club's Daily Cash has the QR field, or null. */
  qrIncomeFrom: string | null;
  /** The date's cash entry as far as its payments go, for the dates it was loaded for. */
  entryOf(date: string): SavedDay | null;
}

/** The club's days around these ranges, read once however long they are. Without a club nobody closes the days: they end at the start hour. */
async function loadCalendar(db: SupabaseClient, clubId: string | null, ranges: readonly BusinessDateRange[], startHour: number, now: Date): Promise<LoadedCalendar> {
  const from = ranges.map((range) => range.from).sort()[0];
  const to = ranges.map((range) => range.to).sort().at(-1) as string;
  const [closes, qrIncomeFrom] = clubId === null ? [null, null] : await Promise.all([
    fetchPaymentDayCloses(db, clubId, shiftPaymentDate(from, -CLOSE_REACH_DAYS), shiftPaymentDate(to, CLOSE_REACH_DAYS)),
    fetchQrIncomeFrom(db, clubId),
  ]);
  const calendar = paymentCalendar(startHour, closes, now);
  return {
    ...calendar,
    qrIncomeFrom,
    entryOf: (date) => closes?.saves.find((save) => save.date.slice(0, 10) === date) ?? null,
    async dateOfAny(at) {
      const date = serverTodayIso(at, startHour);
      const around = { from: shiftPaymentDate(date, -1), to: date };
      const known = clubId === null || (from <= around.from && around.to <= to);
      return (known ? calendar : await loadCalendar(db, clubId, [around], startHour, now)).dateOf(at);
    },
  };
}

interface LoadedParts {
  closes?: DayClose[];
  source?: string | null;
}

async function load(
  db: SupabaseClient,
  clubId: string | null,
  instants: InstantRange[],
  calendar: LoadedCalendar,
  { closes = [], source = null }: LoadedParts = {},
): Promise<OnlinePayments> {
  const [services, uncounted] = await Promise.all([
    clubId === null ? [] : loadCounted(db, clubId, instants, calendar, source),
    loadUncounted(db, clubId, instants, source),
  ]);
  return { services, ...uncounted, closes, ...(calendar.qrIncomeFrom === null ? {} : { qrIncomeFrom: calendar.qrIncomeFrom }) };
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
  calendar: LoadedCalendar,
  source: string | null,
): Promise<ServicePayments[]> {
  const { labels, rowsOf } = await loadLabelled(db, clubId, instants);
  return Promise.all(labels.filter((name) => source === null || name.toLowerCase() === source.toLowerCase()).map(async (name): Promise<ServicePayments> => {
    const first = await fetchFirstPaymentAt(db, clubId, name);
    return {
      name,
      totals: instants.map((_, place) => totalsOfRange(rowsOf(name), place)),
      firstDate: first === null ? null : await calendar.dateOfAny(new Date(first)),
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
