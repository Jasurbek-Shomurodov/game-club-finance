import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { isMissingDatabaseColumn } from '@/lib/supabase/errors';
import { normalizeBusinessDayStartHour } from '@/lib/utils';
import type { EntryPaymentMethod } from '@/types';

/**
 * The club row's settings as the server-side readers read them
 * (docs/plans/unified-repositories-use-cases.md, slice 8a): the Telegram
 * report, its cron route, the review-reply cron, the owner money bot and the
 * club-group notices. Each function sends the query its caller sent before the
 * move (13 December 2026, HEAD af742e9c), unchanged: one `clubs` row by id,
 * the same columns. The caller passes the client (the service role in the
 * crons and the bot). Nothing here writes; the settings page keeps its own
 * writes and reads its internet payment day through
 * `fetchClubInternetPaymentDaySetting` (slice 9).
 */
export type ClubsDb = Pick<SupabaseClient, 'from'>;

/** The club's configured business-day start hour (0 on pre-019 databases). Throws any other failed read. */
export async function fetchClubBusinessDayStartHour(db: ClubsDb, clubId: string): Promise<number> {
  const { data, error } = await db
    .from('clubs')
    .select('business_day_start_hour')
    .eq('id', clubId)
    .single();

  if (error) {
    if (isMissingDatabaseColumn(error, 'business_day_start_hour')) return 0;
    throw error;
  }
  if (!data) throw new Error('Club not found');
  return normalizeBusinessDayStartHour((data as { business_day_start_hour?: unknown }).business_day_start_hour);
}

/** From which business date the club's Terminal comes from approved report photos (265); null: it is typed. */
export async function fetchTerminalReportsFrom(db: ClubsDb, clubId: string): Promise<string | null> {
  const { data, error } = await db
    .from('clubs')
    .select('terminal_reports_from')
    .eq('id', clubId)
    .single();
  if (error) throw error;
  return data.terminal_reports_from;
}

/** The club's id and name. Throws a failed read, and when there is no such club. */
export async function fetchClubName(db: ClubsDb, clubId: string): Promise<{ id: string; name: string }> {
  const { data, error } = await db
    .from('clubs')
    .select('id,name')
    .eq('id', clubId)
    .single();

  if (error) throw error;
  if (!data) throw new Error('Club not found');
  return data as { id: string; name: string };
}

/**
 * The club's internet payment day (migration 087): a day of the month 1-31,
 * or null when unset or not a day. Throws a failed read (a database before
 * 087 has no column).
 */
export async function fetchClubInternetPaymentDay(db: ClubsDb, clubId: string): Promise<number | null> {
  const { data, error } = await db
    .from('clubs')
    .select('internet_payment_day')
    .eq('id', clubId)
    .single();
  if (error) throw error;
  const day = Number((data as { internet_payment_day?: unknown } | null)?.internet_payment_day);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

/**
 * The saved internet payment day as Settings shows it: the column as stored
 * (null when unset), or the read's error, which Settings tells apart itself (a
 * missing column before the migration hides the field; anything else is a
 * failure). Moved from `SettingsPageClient.tsx` without a change (slice 9).
 */
export async function fetchClubInternetPaymentDaySetting(
  db: ClubsDb,
  clubId: string,
): Promise<{ day: number | null; error: null } | { day: null; error: PostgrestError }> {
  const { data, error } = await db
    .from('clubs')
    .select('internet_payment_day')
    .eq('id', clubId)
    .single();
  if (error) return { day: null, error };
  return { day: (data as { internet_payment_day?: number | null }).internet_payment_day ?? null, error: null };
}

/** The club's enabled payment methods, normalised (`normalizePaymentMethods`). Throws a failed read. */
export async function fetchClubEnabledPaymentMethods(db: ClubsDb, clubId: string): Promise<EntryPaymentMethod[]> {
  const { data, error } = await db
    .from('clubs')
    .select('enabled_payment_methods')
    .eq('id', clubId)
    .single();
  if (error) throw error;
  return normalizePaymentMethods((data as { enabled_payment_methods?: unknown } | null)?.enabled_payment_methods);
}

/**
 * What a branch is called: its public page's translations and the club's
 * name, read together. Lenient: a failed read gives that part as absent
 * (undefined), as the notices that use it always read it.
 */
export async function fetchClubBranchNamesLenient(
  db: ClubsDb,
  clubId: string,
): Promise<{ translations: unknown; name: unknown }> {
  const [{ data: showcase }, { data: club }] = await Promise.all([
    db.from('club_showcases').select('translations').eq('club_id', clubId).maybeSingle(),
    db.from('clubs').select('name').eq('id', clubId).maybeSingle(),
  ]);
  return {
    translations: (showcase as { translations?: unknown } | null)?.translations,
    name: (club as { name?: unknown } | null)?.name,
  };
}

/** The names a club has on its public page: the translations and the address. Lenient like the read above. */
export async function fetchClubPageNamesLenient(db: ClubsDb, clubId: string): Promise<{ translations: unknown; slug: unknown }> {
  const { data } = await db.from('club_showcases').select('translations,slug').eq('club_id', clubId).maybeSingle();
  const page = data as { translations?: unknown; slug?: unknown } | null;
  return { translations: page?.translations, slug: page?.slug };
}
