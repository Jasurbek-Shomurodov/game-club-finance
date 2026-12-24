import { createClient } from '@/lib/supabase/server';

export const NO_STORE = { 'Cache-Control': 'no-store' };

export const fail = (failure: string, status: number) => Response.json({ failure }, { status, headers: NO_STORE });

/** The user's role in each of their clubs, none while a sign-up waits for approval; null when the check itself failed. */
async function clubRoles(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<(string | null)[] | null> {
  const { data, error } = await supabase.from('club_memberships').select('role').eq('user_id', userId);
  if (error) {
    // The code alone: the message of a request that could not be made may repeat its headers.
    console.error('[bar-product-images] membership check failed', { code: error.code });
    return null;
  }
  return ((data ?? []) as { role: string | null }[]).map((membership) => membership.role);
}

/**
 * Who may use the picture routes: a signed-in member of at least one club.
 * Gives the answer to refuse with (401 signed out, 403 no club), or the
 * member's roles; null roles mean the membership check itself failed, which the
 * reads let pass and an upload does not.
 */
export async function pictureAccess(): Promise<
  { refusal: Response; roles?: undefined } | { refusal?: undefined; roles: (string | null)[] | null }
> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { refusal: fail('unauthorized', 401) };
  const roles = await clubRoles(supabase, user.id);
  return roles?.length === 0 ? { refusal: fail('forbidden', 403) } : { roles };
}
