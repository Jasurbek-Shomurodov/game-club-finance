import type { SupabaseClient } from '@supabase/supabase-js';

/** An AI app the person allowed on /oauth/consent. */
export interface ConnectedApp {
  /** The OAuth client's id, which disconnecting takes. */
  id: string;
  /** As the app registered itself; can be empty. */
  name: string;
  connectedAt: string;
}

export interface ConnectedAppsResult {
  /** False while Supabase's OAuth server is off: there is nothing to connect to yet. */
  available: boolean;
  apps: ConnectedApp[];
}

/** Statuses that say nothing about the OAuth server: the session, or too many requests. */
const NOT_ABOUT_THE_SERVER = [401, 403, 408, 429];

/**
 * The apps this person connected, newest first, from Supabase Auth. With the
 * OAuth server off Auth refuses the address itself (a 4xx), which is not a
 * failure to show; anything else is thrown.
 */
export async function fetchConnectedApps(supabase: SupabaseClient): Promise<ConnectedAppsResult> {
  const { data, error } = await supabase.auth.oauth.listGrants();
  if (error) {
    const status = error.status ?? 0;
    if (status >= 400 && status < 500 && !NOT_ABOUT_THE_SERVER.includes(status)) return { available: false, apps: [] };
    throw error;
  }
  const apps = (data ?? []).map((grant) => ({ id: grant.client.id, name: grant.client.name?.trim() ?? '', connectedAt: grant.granted_at }));
  return { available: true, apps: apps.sort((a, b) => b.connectedAt.localeCompare(a.connectedAt)) };
}

/** Ends an app's access: Auth deletes its sessions, so its next question is refused. */
export async function disconnectApp(supabase: SupabaseClient, clientId: string): Promise<void> {
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId });
  if (error) throw error;
}

/**
 * Ends every app this person connected and withdraws what they allowed
 * (migration 254), for signing out. Before 254 the function is missing, which
 * is thrown like any other failure.
 */
export async function disconnectAllApps(supabase: SupabaseClient): Promise<void> {
  const { error } = await supabase.rpc('disconnect_my_agents');
  if (error) throw error;
}
