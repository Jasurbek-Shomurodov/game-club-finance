import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { fetchPaymentSources } from '@/lib/repositories/onlinePayments';
import {
  hasOnlinePayments,
  loadCurrentPaymentDay,
  loadOnlinePaymentsPeriod,
  loadRecentOnlinePayments,
  loadUnlinkedOnlinePayments,
  recentRanges,
  type BusinessDateRange,
  type RecentPayments,
  type RecentRanges,
} from '@/lib/usecases/onlinePayments';
import { serverTodayIso } from '@/lib/utils';
import { isTelegramReportClub } from '../clubChat';
import { foldClubName, loadNamedClubs, matchClub, type NamedClub } from '../clubWords';
import { addDaysIso } from '../sendDailyFinanceReport';
import type { OwnerBotClub } from './accounts';
import { MAX_LISTED_DAYS, periodPaymentsText, type ClubPeriod } from './paymentsPeriodText';
import { paymentsWords, periodRange, type PaymentsWords, type PeriodProblem, type WrittenPeriod } from './paymentsRequest';
import {
  clubPaymentsText,
  combinedPaymentsText,
  paymentsHelpText,
  paymentsUnavailableText,
  unlinkedPaymentsText,
} from './paymentsText';

/**
 * `/payments [club] [source] [period]`: the online payments the payments bot
 * saved, per owned club for its own days. "Today" is each club's current
 * payment day, the one it has not closed yet. Without a period: today,
 * yesterday and the month so far (`loadRecentOnlinePayments`), a message per club,
 * then all clubs together when there are two or more. With one
 * (`paymentsRequest.ts`): one message for the whole period
 * (`loadOnlinePaymentsPeriod`). Then the groups no club is linked to, when
 * neither a club nor a source was named. `clubs` are the clubs the asker owns,
 * never taken from the message; the words only pick among them.
 */

type ClubRead = { club: NamedClub; read: (RecentPayments & { startHour: number }) | null };

/** A PostgREST error is a plain object: its message, not "[object Object]". */
const describe = (error: unknown) => (error as { message?: unknown } | null)?.message ?? error;
const unavailable = (club: NamedClub, error: unknown) => {
  console.error('[telegram/owner-bot] online payments unavailable for a club:', club.id, describe(error));
};

/** What was asked for: these clubs, one source or all, and a period or the usual days. */
interface Request {
  clubs: NamedClub[];
  /** A club was named. */
  oneClub: boolean;
  source: string | null;
  period: WrittenPeriod | null;
}

export async function ownerBotPaymentsReplies(
  supabase: SupabaseClient,
  clubs: readonly OwnerBotClub[],
  words: string | null,
  now: Date,
): Promise<string[]> {
  const named = await loadNamedClubs(supabase, clubs);
  const request = await readRequest(named, words, ({ id }) => fetchPaymentSources(supabase, id));
  if (!request) return [paymentsHelpText(words ?? '', 'unknown', named)];
  if (request.period) return periodReplies(supabase, named, { ...request, period: request.period }, words ?? '', now);

  // Each club is read on its own, scoped to its id; one failing club does not hide the others.
  const clubReads = await Promise.all(request.clubs.map(async (club): Promise<ClubRead> => {
    try {
      const startHour = await fetchClubBusinessDayStartHour(supabase, club.id);
      return { club, read: { startHour, ...await loadRecentOnlinePayments(supabase, club.id, { startHour, now, source: request.source }) } };
    } catch (error) {
      unavailable(club, error);
      return { club, read: null };
    }
  }));
  const texts = clubReads.map(({ club, read }) => (read ? clubPaymentsText(club.label, read) : paymentsUnavailableText(club.label)));
  if (request.oneClub) return texts;
  if (clubReads.length > 1) texts.push(combinedPaymentsText(clubReads.flatMap(({ read }) => (read ? [read] : [])), clubReads.length));
  if (request.source !== null) return texts;
  const hours = clubReads.map(({ club, read }) => ({ club, startHour: read?.startHour ?? null }));
  // Nobody closes the days of groups without a club: theirs change at the start hour.
  const unlinked = await unlinkedText(supabase, hours, (startHour) => recentRanges(serverTodayIso(now, startHour)), now);
  return unlinked ? [...texts, unlinked] : texts;
}

type SourcesOf = (club: NamedClub) => Promise<string[]>;

/** Null when a word is neither one of these clubs, nor a source of theirs, nor part of a period. */
export async function readRequest(named: NamedClub[], words: string | null, sourcesOf: SourcesOf): Promise<Request | null> {
  if (words === null) return { clubs: named, oneClub: false, source: null, period: null };
  // First as a whole: a club's name may have a number or a sign in it.
  const whole = matchClub(named, words);
  if (whole) return { clubs: [whole], oneClub: true, source: null, period: null };
  const written = paymentsWords(words);
  if (!written) return null;
  const { period } = written;
  if (written.names.length === 0) return { clubs: named, oneClub: false, source: null, period };
  const club = matchClub(named, written.names.join(' '));
  if (club) return { clubs: [club], oneClub: true, source: null, period };
  return readSource(named, written, sourcesOf);
}

/** A source of the asker's clubs, alone or beside a club. Without a club: the clubs that have it. */
async function readSource(named: NamedClub[], { names, period }: PaymentsWords, sourcesOf: SourcesOf): Promise<Request | null> {
  const sources = await Promise.all(named.map(async (club) => ({ club, labels: await sourcesOf(club) })));
  for (let start = 0; start < names.length; start += 1) {
    for (let end = names.length; end > start; end -= 1) {
      const wanted = foldClubName(names.slice(start, end).join(' '));
      const having = sources.filter(({ labels }) => labels.some((label) => foldClubName(label) === wanted));
      if (!wanted || having.length === 0) continue;
      const others = [...names.slice(0, start), ...names.slice(end)].join(' ');
      const club = others ? matchClub(named, others) : null;
      if (others && !club) continue;
      const source = having[0].labels.find((label) => foldClubName(label) === wanted)!;
      return { clubs: club ? [club] : having.map((item) => item.club), oneClub: club !== null, source, period };
    }
  }
  return null;
}

/** A club's day of online payments now, and its business date, which is a day further while the one before it is not closed. */
export async function readClubDay(supabase: SupabaseClient, clubId: string, now: Date) {
  const startHour = await fetchClubBusinessDayStartHour(supabase, clubId);
  return { startHour, businessDate: serverTodayIso(now, startHour), today: (await loadCurrentPaymentDay(supabase, clubId, { startHour, now })).date };
}

/** The period's dates by the current day of each club that is asked about, or why it has none. */
export function periodRanges(period: WrittenPeriod, days: ReadonlyArray<{ today: string; businessDate: string }>): { latest: BusinessDateRange; of: (today: string) => BusinessDateRange } | PeriodProblem {
  // The day of the club that is furthest: one that has begun in one of them is not in the future, and neither is the
  // business date, though it has nothing while the day before it is not closed.
  const furthest = days.flatMap(({ today, businessDate }) => [today, businessDate]).sort().at(-1)!;
  const latest = periodRange(period, furthest);
  if (typeof latest === 'string') return latest;
  return {
    latest,
    of(today) {
      const range = periodRange(period, today, furthest);
      return typeof range === 'string' ? latest : range;
    },
  };
}

/** Whether the period is short enough to show its days one by one. */
export const listsDays = ({ from, to }: BusinessDateRange) => from !== to && to < addDaysIso(from, MAX_LISTED_DAYS);

/** One message for the period, in each club's own days; the forms that work when the period cannot be one. */
async function periodReplies(
  supabase: SupabaseClient,
  named: NamedClub[],
  { clubs, oneClub, source, period }: Request & { period: WrittenPeriod },
  words: string,
  now: Date,
): Promise<string[]> {
  const days = await Promise.all(clubs.map(async (club) => {
    try {
      return { club, ...await readClubDay(supabase, club.id, now) };
    } catch (error) {
      unavailable(club, error);
      const today = serverTodayIso(now, 0);
      return { club, startHour: null, businessDate: today, today };
    }
  }));
  const ranges = periodRanges(period, days);
  if (typeof ranges === 'string') return [paymentsHelpText(words, ranges, named)];

  const read = await Promise.all(days.map(async ({ club, startHour, today }): Promise<ClubPeriod> => {
    if (startHour === null) return { club: club.label, read: null };
    const range = ranges.of(today);
    try {
      return { club: club.label, read: { range, period: await loadOnlinePaymentsPeriod(supabase, club.id, { range, startHour, now, listDays: listsDays(range), source }) } };
    } catch (error) {
      unavailable(club, error);
      return { club: club.label, read: null };
    }
  }));
  const text = periodPaymentsText(read, ranges.latest, now);
  if (oneClub || source !== null) return [text];
  const unlinked = await unlinkedText(supabase, days, (startHour) => [ranges.of(serverTodayIso(now, startHour))], now);
  return unlinked ? [text, unlinked] : [text];
}

/**
 * In the asker's own business days when their report clubs share a start hour,
 * else in calendar days. Null when there is nothing to show, when the asker
 * owns no club whose groups the bot reads, or when it could not be read.
 */
async function unlinkedText(
  supabase: SupabaseClient,
  read: ReadonlyArray<{ club: NamedClub; startHour: number | null }>,
  rangesOf: (startHour: number) => RecentRanges | readonly [BusinessDateRange],
  now: Date,
): Promise<string | null> {
  const targets = read.filter(({ club }) => isTelegramReportClub(club.id));
  const [startHour, ...others] = new Set(targets.map((item) => item.startHour));
  const shared = others.length === 0 && typeof startHour === 'number' ? startHour : null;
  const ranges = rangesOf(shared ?? 0);
  try {
    const payments = await loadUnlinkedOnlinePayments(supabase, targets.map(({ club }) => club.id), { ranges, startHour: shared ?? 0, now });
    return payments && hasOnlinePayments(payments) ? unlinkedPaymentsText(payments, ranges, shared === null) : null;
  } catch (error) {
    console.error('[telegram/owner-bot] online payments of unlinked groups unavailable:', describe(error));
    return null;
  }
}
