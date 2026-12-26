import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchClubName } from '@/lib/repositories/clubs';
import { fetchHasPaymentGroups, fetchLinkedPaymentGroup, fetchPaymentSources } from '@/lib/repositories/onlinePayments';
import { loadOnlinePaymentsPeriod } from '@/lib/usecases/onlinePayments';
import { ownGroupOf } from '../clubChat';
import { loadNamedClubs, type NamedClub } from '../clubWords';
import { parseOwnerBotCommand } from '../ownerBot/commands';
import { listsDays, periodRanges, readClubDay, readRequest } from '../ownerBot/payments';
import { groupPeriodText } from '../ownerBot/paymentsPeriodText';
import type { WrittenPeriod } from '../ownerBot/paymentsRequest';
import { paymentsUnavailableText } from '../ownerBot/paymentsText';
import { PAYMENTS_BOT_USERNAME, paymentsAdminUserId } from './config';
import { errorCode, isWrittenByGroupAdmin, REACTION_TIMEOUT_MS, reactInGroup, replyInGroup } from './notices';
import { answerAsInPrivate, canAnswer } from './privateChat';
import { groupHelpText, noPaymentGroupsText } from './texts';
import type { GroupPaymentsCommand } from './update';

/**
 * `/payments` written in a group (docs/plans/payments-bot-one-bot.md, slices 3
 * to 5). The group alone says what may be shown there, never the message: a
 * payment group its own source in its own club, a club's own group every source
 * of that club.
 */

interface AskedGroup {
  clubId: string;
  /** The one source a payment group is about; null in a club's own group. */
  source: string | null;
}

/** The club's current payment day, up to now. */
const TODAY: WrittenPeriod = { kind: 'between', from: 'today', to: 'today' };

/** Null, for silence, when no one club's payments can be shown in the group. Throws when the database fails. */
async function askedGroup(db: SupabaseClient, chatId: number): Promise<AskedGroup | null> {
  const own = ownGroupOf(chatId);
  if (!own) return fetchLinkedPaymentGroup(db, chatId);
  if (own.clubId !== null) return { clubId: own.clubId, source: null };
  if (own.reason === 'several_clubs') console.warn('[telegram/payments-bot] /payments not answered: the group is not set up for exactly one club');
  return null;
}

/**
 * Whether the group may get an answer now: the same question once in 30
 * seconds and 6 answers a minute, counted in the database (242) for every
 * server instance. Of the question only a mark too short to tell what was
 * written is kept there. Throws when it cannot be counted, also before 242.
 */
async function claimReply(db: SupabaseClient, chatId: number, words: string | null): Promise<boolean> {
  const question = createHash('sha256').update((words ?? '').normalize('NFC').toLowerCase()).digest('hex').slice(0, 4);
  const { data, error } = await db.rpc('payments_bot_claim_group_reply', { p_chat_id: chatId, p_question: question });
  if (error) throw error;
  return data === true;
}

async function replyText(db: SupabaseClient, club: NamedClub, source: string | null, words: string | null, now: Date): Promise<string> {
  const hasNoGroups = async () => source === null && !await fetchHasPaymentGroups(db, club.id);
  // In a payment group only its own club and source have a name; any other gets the same help as a word that means nothing.
  const request = await readRequest([club], words, async ({ id }) => (source === null ? fetchPaymentSources(db, id) : [source]));
  if (!request) return await hasNoGroups() ? noPaymentGroupsText(club.label) : groupHelpText('unknown');
  const day = await readClubDay(db, club.id, now);
  const ranges = periodRanges(request.period ?? TODAY, [day]);
  if (typeof ranges === 'string') return groupHelpText(ranges);
  const range = ranges.of(day.today);
  const period = await loadOnlinePaymentsPeriod(db, club.id, {
    range, startHour: day.startHour, now, listDays: source === null && listsDays(range), source: source ?? request.source,
  });
  if (period.payments.services.length === 0 && await hasNoGroups()) return noPaymentGroupsText(club.label);
  return groupPeriodText(club.label, { range, period }, source, now);
}

/** The answer in the group itself, for its administrators only. Never throws. */
async function answerInGroup(db: SupabaseClient, command: GroupPaymentsCommand, { clubId, source }: AskedGroup, deadlineAt: number): Promise<void> {
  if (!await isWrittenByGroupAdmin(command, deadlineAt)) return;
  const asked = parseOwnerBotCommand(command.text);
  const words = asked.kind === 'payments' ? asked.words : null;
  let text: string;
  try {
    if (!await claimReply(db, command.chatId, words)) return;
    const [club] = await loadNamedClubs(db, [await fetchClubName(db, clubId)]);
    text = await replyText(db, club, source, words, new Date()).catch((error) => {
      console.error('[telegram/payments-bot] online payments unavailable for a group:', errorCode(error));
      return paymentsUnavailableText(club.label);
    });
  } catch (error) {
    console.error('[telegram/payments-bot] group not answered:', errorCode(error));
    return;
  }
  await replyInGroup(command, text, deadlineAt);
}

/** The whole answer in the admin's private chat, then 👍 on the command, 👎 when it was not delivered. Never throws. */
async function answerAdmin(db: SupabaseClient, command: GroupPaymentsCommand, telegramUserId: number, deadlineAt: number): Promise<void> {
  // The reaction comes after the answer, so its time is kept free.
  const delivered = await answerAsInPrivate(db, telegramUserId, command.text, deadlineAt - REACTION_TIMEOUT_MS);
  await reactInGroup(command, delivered, deadlineAt);
}

/**
 * Answers `/payments` in a linked payment group and in a club's own group: in
 * the group when one of its administrators wrote it, and to the payments admin
 * also in private when they wrote it in a payment group. The two do not wait
 * for each other. Any other group, another bot's command and ordinary members
 * get silence. Never throws: Telegram would send the update again and hold
 * back the payments after it.
 */
export async function answerGroupPayments(db: SupabaseClient, command: GroupPaymentsCommand, deadlineAt: number): Promise<void> {
  const { chatId, telegramUserId, botName } = command;
  if ((botName !== null && botName !== PAYMENTS_BOT_USERNAME) || !canAnswer()) return;
  let group: AskedGroup | null;
  try {
    group = await askedGroup(db, chatId);
  } catch (error) {
    console.error('[telegram/payments-bot] command not handled:', errorCode(error));
    return;
  }
  if (!group) return;
  const isAdminInPaymentGroup = group.source !== null && telegramUserId !== null && telegramUserId === paymentsAdminUserId();
  await Promise.all([
    answerInGroup(db, command, group, deadlineAt),
    isAdminInPaymentGroup && answerAdmin(db, command, telegramUserId, deadlineAt),
  ]);
}
