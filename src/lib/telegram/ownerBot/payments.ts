import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { fetchPaymentSources } from '@/lib/repositories/onlinePayments';
import {
  hasOnlinePayments,
  loadOnlinePayments,
  loadOnlinePaymentsPeriod,
  loadUnlinkedOnlinePayments,
  type BusinessDateRange,
  type OnlinePayments,
} from '@/lib/usecases/onlinePayments';
import { serverTodayIso } from '@/lib/utils';
import { isTelegramReportClub } from '../clubChat';
import { foldClubName, loadNamedClubs, matchClub, type NamedClub } from '../clubWords';
import { addDaysIso } from '../sendDailyFinanceReport';
import type { OwnerBotClub } from './accounts';
import { MAX_LISTED_DAYS, periodPaymentsText, type ClubPeriod } from './paymentsPeriodText';
import { paymentsWords, periodRange, type PaymentsWords, type WrittenPeriod } from './paymentsRequest';
import {
  clubPaymentsText,
  combinedPaymentsText,
  paymentsHelpText,
  paymentsUnavailableText,
  unlinkedPaymentsText,
  type PaymentsRanges,
} from './paymentsText';

/**
 * `/payments [club] [source] [period]`: the online payments the payments bot
 * saved, per owned club for its own business days. Without a period: today,
 * yesterday and the month so far (`loadOnlinePayments`), a message per club,
 * then all clubs together when there are two or more. With one
 * (`paymentsRequest.ts`): one message for the whole period
 * (`loadOnlinePaymentsPeriod`). Then the groups no club is linked to, when
 * neither a club nor a source was named. `clubs` are the clubs the asker owns,
 * never taken from the message; the words only pick among them.
 */

function paymentsRanges(now: Date, startHour: number): PaymentsRanges {
  const today = serverTodayIso(now, startHour);
  const yesterday = addDaysIso(today, -1);
  return [{ from: today, to: today }, { from: yesterday, to: yesterday }, { from: `${today.slice(0, 7)}-01`, to: today }];
}

interface ClubPayments {
  club: NamedClub;
  startHour: number;
  ranges: PaymentsRanges;
  payments: OnlinePayments;
}
type ClubRead = ClubPayments | { club: NamedClub; payments: null };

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
  const request = await readRequest(supabase, named, words);
  if (!request) return [paymentsHelpText(words ?? '', 'unknown', named)];
  if (request.period) return periodReplies(supabase, named, { ...request, period: request.period }, words ?? '', now);

  // Each club is read on its own, scoped to its id; one failing club does not hide the others.
  const read = await Promise.all(request.clubs.map(async (club): Promise<ClubRead> => {
    try {
      const startHour = await fetchClubBusinessDayStartHour(supabase, club.id);
      const ranges = paymentsRanges(now, startHour);
      return { club, startHour, ranges, payments: await loadOnlinePayments(supabase, club.id, { ranges, startHour, source: request.source }) };
    } catch (error) {
      unavailable(club, error);
      return { club, payments: null };
    }
  }));
  const texts = read.map((item) => (item.payments ? clubPaymentsText(item.club.label, item.payments, item.ranges) : paymentsUnavailableText(item.club.label)));
  if (request.oneClub) return texts;
  if (read.length > 1) texts.push(combinedPaymentsText(read.filter((item): item is ClubPayments => item.payments !== null), read.length));
  if (request.source !== null) return texts;
  const hours = read.map((item) => ({ club: item.club, startHour: item.payments ? item.startHour : null }));
  const unlinked = await unlinkedText(supabase, hours, (startHour) => paymentsRanges(now, startHour));
  return unlinked ? [...texts, unlinked] : texts;
}

/** Null when a word is neither a club of the asker's, nor a source of theirs, nor part of a period. */
async function readRequest(supabase: SupabaseClient, named: NamedClub[], words: string | null): Promise<Request | null> {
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
  return readSource(supabase, named, written);
}

/** A source of the asker's clubs, alone or beside a club. Without a club: the clubs that have it. */
async function readSource(supabase: SupabaseClient, named: NamedClub[], { names, period }: PaymentsWords): Promise<Request | null> {
  const sources = await Promise.all(named.map(async (club) => ({ club, labels: await fetchPaymentSources(supabase, club.id) })));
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

/** One message for the period, in each club's own days; the forms that work when the period cannot be one. */
async function periodReplies(
  supabase: SupabaseClient,
  named: NamedClub[],
  { clubs, oneClub, source, period }: Request & { period: WrittenPeriod },
  words: string,
  now: Date,
): Promise<string[]> {
  const hours = await Promise.all(clubs.map(async (club) => {
    try {
      return { club, startHour: await fetchClubBusinessDayStartHour(supabase, club.id) };
    } catch (error) {
      unavailable(club, error);
      return { club, startHour: null };
    }
  }));
  // The date of the club that is furthest: a day that has begun in one of them is not in the future.
  const latest = periodRange(period, serverTodayIso(now, Math.min(...hours.map(({ startHour }) => startHour ?? 0))));
  if (typeof latest === 'string') return [paymentsHelpText(words, latest, named)];
  const rangeOf = (startHour: number): BusinessDateRange => {
    const range = periodRange(period, serverTodayIso(now, startHour));
    return typeof range === 'string' ? latest : range;
  };

  const read = await Promise.all(hours.map(async ({ club, startHour }): Promise<ClubPeriod> => {
    if (startHour === null) return { club: club.label, read: null };
    const range = rangeOf(startHour);
    const listDays = range.from !== range.to && range.to < addDaysIso(range.from, MAX_LISTED_DAYS);
    try {
      return { club: club.label, read: { range, period: await loadOnlinePaymentsPeriod(supabase, club.id, { range, startHour, now, listDays, source }) } };
    } catch (error) {
      unavailable(club, error);
      return { club: club.label, read: null };
    }
  }));
  const text = periodPaymentsText(read, latest, now);
  if (oneClub || source !== null) return [text];
  const unlinked = await unlinkedText(supabase, hours, (startHour) => [rangeOf(startHour)]);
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
  rangesOf: (startHour: number) => PaymentsRanges | readonly [BusinessDateRange],
): Promise<string | null> {
  const targets = read.filter(({ club }) => isTelegramReportClub(club.id));
  const [startHour, ...others] = new Set(targets.map((item) => item.startHour));
  const shared = others.length === 0 && typeof startHour === 'number' ? startHour : null;
  const ranges = rangesOf(shared ?? 0);
  try {
    const payments = await loadUnlinkedOnlinePayments(supabase, targets.map(({ club }) => club.id), { ranges, startHour: shared ?? 0 });
    return payments && hasOnlinePayments(payments) ? unlinkedPaymentsText(payments, ranges, shared === null) : null;
  } catch (error) {
    console.error('[telegram/owner-bot] online payments of unlinked groups unavailable:', describe(error));
    return null;
  }
}
