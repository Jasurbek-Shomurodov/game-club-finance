'use client';

import { useCallback, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { disconnectAllApps } from '@/lib/supabase/connectedApps';

/** The longest signing out waits for the connected AI apps to be disconnected. */
export const DISCONNECT_TIMEOUT_MS = 2_000;

/** Best effort: a failure or a slow answer never keeps the person in the app. */
async function disconnectApps(supabase: ReturnType<typeof createClient>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, DISCONNECT_TIMEOUT_MS); });
  await Promise.race([disconnectAllApps(supabase).catch(() => undefined), timeout]);
  clearTimeout(timer);
}

/**
 * Disconnects the person's AI apps, signs out and hard-navigates to /login. A
 * full navigation (instead of router.push) drops the client router cache, so
 * Back cannot flash the previous user's cached dashboard totals.
 */
export function useSignOut() {
  const [signingOut, setSigningOut] = useState(false);

  const signOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const supabase = createClient();
      // While still signed in: it runs as this person. Signing out alone ends the apps' sessions but not what they were allowed.
      await disconnectApps(supabase);
      await supabase.auth.signOut();
    } catch {
      // Even if the network call fails, leave the app; the proxy re-checks the session.
    } finally {
      window.location.replace('/login');
    }
  }, [signingOut]);

  return { signOut, signingOut };
}
