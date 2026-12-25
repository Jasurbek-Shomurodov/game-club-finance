import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { hasOnlinePayments, loadOnlinePayments, loadUnlinkedOnlinePayments, type OnlinePayments } from '@/lib/usecases/onlinePayments';
import { serverTodayIso } from '@/lib/utils';
import { isTelegramReportClub } from '../clubChat';
import { loadNamedClubs, matchClub, type NamedClub } from '../clubWords';
import { addDaysIso } from '../sendDailyFinanceReport';
import type { OwnerBotClub } from './accounts';
import {
  clubPaymentsText,
  combinedPaymentsText,
  paymentsUnavailableText,
  paymentsUnknownClubText,
  unlinkedPaymentsText,
  type PaymentsRanges,
} from './paymentsText';

/**
 * `/payments [club]`: the online payments the payments bot saved
 * (`loadOnlinePayments`), per owned club for its own business days, then all
 * clubs together when there are two or more, then the groups no club is
 * linked to. `clubs` are the clubs the asker owns, never taken from the
 * message; the word only picks one of them.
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

export async function ownerBotPaymentsReplies(
  supabase: SupabaseClient,
  clubs: readonly OwnerBotClub[],
  word: string | null,
  now: Date,
): Promise<string[]> {
  const named = await loadNamedClubs(supabase, clubs);
  const chosen = word === null ? null : matchClub(named, word);
  if (word !== null && !chosen) return [paymentsUnknownClubText(word, named)];

  // Each club is read on its own, scoped to its id; one failing club does not hide the others.
  const read = await Promise.all((chosen ? [chosen] : named).map(async (club): Promise<ClubRead> => {
    try {
      const startHour = await fetchClubBusinessDayStartHour(supabase, club.id);
      const ranges = paymentsRanges(now, startHour);
      return { club, startHour, ranges, payments: await loadOnlinePayments(supabase, club.id, { ranges, startHour }) };
    } catch (error) {
      console.error('[telegram/owner-bot] online payments unavailable for a club:', club.id, describe(error));
      return { club, payments: null };
    }
  }));
  const texts = read.map((item) => (item.payments ? clubPaymentsText(item.club.label, item.payments, item.ranges) : paymentsUnavailableText(item.club.label)));
  if (chosen) return texts;
  if (read.length > 1) texts.push(combinedPaymentsText(read.filter((item): item is ClubPayments => item.payments !== null), read.length));
  const unlinked = await unlinkedText(supabase, read, now);
  return unlinked ? [...texts, unlinked] : texts;
}

/**
 * In the asker's own business days when their report clubs share a start hour,
 * else in calendar days. Null when there is nothing to show, when the asker
 * owns no club whose groups the bot reads, or when it could not be read.
 */
async function unlinkedText(supabase: SupabaseClient, read: readonly ClubRead[], now: Date): Promise<string | null> {
  const targets = read.filter(({ club }) => isTelegramReportClub(club.id));
  const [startHour, ...others] = new Set(targets.map((item) => (item.payments ? item.startHour : null)));
  const shared = others.length === 0 && typeof startHour === 'number' ? startHour : null;
  const ranges = paymentsRanges(now, shared ?? 0);
  try {
    const payments = await loadUnlinkedOnlinePayments(supabase, targets.map(({ club }) => club.id), { ranges, startHour: shared ?? 0 });
    return payments && hasOnlinePayments(payments) ? unlinkedPaymentsText(payments, ranges, shared === null) : null;
  } catch (error) {
    console.error('[telegram/owner-bot] online payments of unlinked groups unavailable:', describe(error));
    return null;
  }
}
