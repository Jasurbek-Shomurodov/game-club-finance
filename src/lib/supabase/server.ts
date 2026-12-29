import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { refuseAgentSessions } from './agentToken';

/**
 * The signed-in member's client, the one place every page and API route gets
 * it from. An outside agent's token in the session cookie counts as signed
 * out (`refuseAgentSessions`): agents only read, through /api/mcp.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return refuseAgentSessions(createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Component — handled by middleware
          }
        },
      },
    }
  ));
}

