import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseFunction } from '../supabase/errors';

/**
 * The owner money bot's account reads (docs/runbooks/owner-money-bot.md):
 * who a Telegram account is, which clubs it owns, and who owns a club. All
 * through the service role, keyed by the Telegram id or the club id, never by
 * anything the message says. Nothing here writes: linking
 * (`owner_bot_redeem_link_code_limited`), the day's marks and the morning
 * message's claims stay with their callers. Moved from
 * `telegram/ownerBot/accounts.ts` and `morning.ts` without a change
 * (docs/plans/unified-repositories-use-cases.md, slice 8b).
 */
export type OwnerBotDb = Pick<SupabaseClient, 'from' | 'rpc'>;

/** A club as the bot lists it: its id and name ("—" when it has none). */
export interface OwnerBotClubRow {
  id: string;
  name: string;
}

/** Whether this Telegram account is linked to an app user (owner_telegram_links, 190). Throws on a failed read. */
export async function fetchOwnerTelegramLinked(db: OwnerBotDb, telegramUserId: number): Promise<boolean> {
  const { data, error } = await db
    .from('owner_telegram_links')
    .select('user_id')
    .eq('telegram_user_id', telegramUserId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** The active clubs the user linked to this Telegram account owns, by name (`owner_bot_owner_clubs`, 190). Throws on a failed read. */
export async function fetchOwnerTelegramClubs(db: OwnerBotDb, telegramUserId: number): Promise<OwnerBotClubRow[]> {
  const { data, error } = await db.rpc('owner_bot_owner_clubs', { p_telegram_user_id: telegramUserId });
  if (error) throw error;
  return ((data ?? []) as Array<{ id: unknown; name: unknown }>)
    .filter((row) => typeof row.id === 'string')
    .map((row) => ({ id: row.id as string, name: typeof row.name === 'string' && row.name ? row.name : '—' }));
}

/** The ids in the rows of a function that returns `telegram_user_id`. */
function telegramIds(data: unknown): number[] {
  return ((data ?? []) as Array<{ telegram_user_id: unknown } | number>)
    .map((row) => Number(typeof row === 'object' && row !== null ? row.telegram_user_id : row))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** The Telegram ids of the club's owners who linked the bot (`owner_bot_club_owner_telegram_ids`, 193). Throws on a failed read. */
export async function fetchClubOwnerTelegramIds(db: OwnerBotDb, clubId: string): Promise<number[]> {
  const { data, error } = await db.rpc('owner_bot_club_owner_telegram_ids', { p_club_id: clubId });
  if (error) throw error;
  return telegramIds(data);
}

/**
 * Those of them who switched on messages about failed pages
 * (`page_failure_telegram_ids`); none before its migration. Throws on any other failed read.
 */
export async function fetchPageFailureTelegramIds(db: OwnerBotDb, clubId: string): Promise<number[]> {
  const { data, error } = await db.rpc('page_failure_telegram_ids', { p_club_id: clubId });
  if (error && !isMissingDatabaseFunction(error, 'page_failure_telegram_ids')) throw error;
  return telegramIds(data);
}
