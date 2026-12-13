import type { SupabaseClient, User } from '@supabase/supabase-js';
import { fetchProfileFullNameLenient } from '@/lib/supabase/profileNames';

/**
 * Name shown as "added by" in club Telegram notifications: profile name, then
 * the auth metadata name, then email, then the user id. A failed profile read
 * falls back silently because notifications are best-effort
 * (`fetchProfileFullNameLenient`).
 */
export async function actorName(supabase: SupabaseClient, user: User): Promise<string> {
  const profileName = (await fetchProfileFullNameLenient(supabase, user.id))?.trim() ?? '';
  const metadataName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
  return profileName || metadataName || user.email || user.id;
}
