import type { SupabaseClient } from '@supabase/supabase-js';
import { ownGroupOf } from '../clubChat';
import { fetchOwnerBotClubs, isOwnerBotTelegramLinked } from '../ownerBot/accounts';
import { foldClubName, loadNamedClubs, matchClub, type NamedClub } from '../clubWords';
import { PAYMENTS_BOT_USERNAME, paymentsAdminUserId } from './config';
import { clubsOwnGroupText, groupNotLinkedAccountText, groupNotOwnerText, invalidSourceText, linkedGroupText, refusedLinkText, unknownClubText } from './texts';
import type { LinkCommand } from './update';

/** What payments_bot_link_group (238) answers: the first three link the group, the others change nothing. */
const LINK_STATUSES = ['linked', 'unchanged', 'changed'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];
const REFUSALS = ['ambiguous', 'contradiction', 'source_needed'] as const;
export type LinkRefusal = (typeof REFUSALS)[number];

/** What the admin is told: `linked` when the group is linked to the club, now or already; otherwise nothing was changed and the text says why. */
export interface LinkAnswer {
  linked: boolean;
  text: string;
}

const nothingLinked = (text: string): LinkAnswer => ({ linked: false, text });

/** A source: one new word of 2 to 20 letters or digits, no fixed list. */
const SOURCE_WORD = /^[\p{L}\p{N}]{2,20}$/u;

/**
 * "<club> [source]" in either order: the longest part at the beginning or the
 * end that names a club, so "pixel square" is the club and not a source
 * "pixel", and what is left of it. Null when no part does, or when the rest names a club too.
 */
function readArguments(clubs: readonly NamedClub[], text: string): { club: NamedClub; rest: string } | null {
  const words = text.split(' ');
  for (let count = words.length; count > 0; count -= 1) {
    for (const start of new Set([0, words.length - count])) {
      const part = words.slice(start, start + count);
      // Matching ignores punctuation, so a word of nothing else must not pass as part of a name.
      const club = part.every(foldClubName) ? matchClub(clubs, part.join(' ')) : null;
      if (!club) continue;
      const rest = [...words.slice(0, start), ...words.slice(start + count)].join(' ');
      return matchClub(clubs, rest) ? null : { club, rest };
    }
  }
  return null;
}

/** How a source is shown: "beepul" and "BEEPUL" are "Beepul". */
function sourceLabel(word: string): string {
  const [first, ...rest] = Array.from(word);
  return first.toUpperCase() + rest.join('');
}

/**
 * `/start <club> [source]` in a group: links the group to that club and to the
 * one payment service whose bot's name contains the word, already seen there
 * or posting later. Only the person named in the environment may, and only for
 * a club they own through their linked Telegram account, never one of the
 * clubs' own groups; the database checks
 * the ownership again (`payments_bot_link_group`, 238). That person always
 * gets an answer; null, for silence, is for a command for another bot and for
 * anyone else. Throws when the database fails.
 */
export async function handleLinkCommand(db: SupabaseClient, command: LinkCommand): Promise<LinkAnswer | null> {
  if (command.botName !== null && command.botName !== PAYMENTS_BOT_USERNAME) return null;
  const admin = paymentsAdminUserId();
  if (admin === null) {
    console.warn('[telegram/payments-bot] a group was not linked: TELEGRAM_PAYMENTS_ADMIN_USER_ID is not set');
    return null;
  }
  if (command.telegramUserId !== admin) return null;
  const own = ownGroupOf(command.chatId);
  if (own) return nothingLinked(clubsOwnGroupText(command.chatTitle, own.clubId !== null));
  if (!await isOwnerBotTelegramLinked(db, command.telegramUserId)) return nothingLinked(groupNotLinkedAccountText(command.chatTitle));
  const owned = await fetchOwnerBotClubs(db, command.telegramUserId);
  if (owned.length === 0) return nothingLinked(groupNotOwnerText(command.chatTitle, null));

  const clubs = await loadNamedClubs(db, owned);
  const wanted = readArguments(clubs, command.words);
  if (!wanted) return nothingLinked(unknownClubText(command.words, clubs));
  const { club, rest } = wanted;
  const word = rest.normalize('NFC').toLowerCase() || null;
  if (word !== null && !SOURCE_WORD.test(word)) return nothingLinked(invalidSourceText(club));

  const { data, error } = await db.rpc('payments_bot_link_group', {
    p_chat_id: command.chatId,
    p_telegram_user_id: command.telegramUserId,
    p_club_id: club.id,
    p_word: word,
    p_label: word && sourceLabel(word),
  });
  if (error) {
    // Unlinked, or no longer an owner, since the checks above (`owner_bot_act_as`, 192).
    if (error.hint === 'owner_bot_not_linked') return nothingLinked(groupNotLinkedAccountText(command.chatTitle));
    if (error.hint === 'owner_bot_not_owner') return nothingLinked(groupNotOwnerText(command.chatTitle, club.label));
    throw error;
  }
  const row = (Array.isArray(data) ? data[0] : data) as {
    status?: unknown; source?: unknown; bot_found?: unknown; previous_club_id?: unknown; counted_payments?: unknown; service_names?: unknown;
  } | null;
  const refusal = REFUSALS.find((known) => known === row?.status);
  if (row && refusal) {
    const services = Array.isArray(row.service_names) ? row.service_names.map(String) : [];
    return nothingLinked(refusedLinkText(refusal, { title: command.chatTitle, club, source: word && sourceLabel(word), services }));
  }
  const status = LINK_STATUSES.find((known) => known === row?.status);
  if (!row || !status) throw new Error('payments_bot_link_group returned an unknown status');
  const [botName, botUsername = null] = Array.isArray(row.service_names) ? row.service_names.map(String) : [];
  const text = linkedGroupText(status, {
    title: command.chatTitle,
    club: club.label,
    // The earlier club is named only when this person owns it too.
    previousClub: clubs.find(({ id }) => id === row.previous_club_id)?.label ?? null,
    source: String(row.source ?? ''),
    bot: row.bot_found === true ? { name: botName ?? String(row.source ?? ''), username: botUsername } : null,
    countedPayments: Number(row.counted_payments ?? 0),
  });
  return { linked: true, text };
}
