import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseTable } from './errors';

/** An AI app the person allowed on /oauth/consent. */
export interface ConnectedApp {
  /** The OAuth client's id, which disconnecting takes. */
  id: string;
  /** As the app registered itself; can be empty. */
  name: string;
  connectedAt: string;
  /** Whether it can record bar purchases (migration 259); null when that is not known: a failed read, or a database without that switch. */
  purchases: boolean | null;
}

export interface ConnectedAppsResult {
  /** False while Supabase's OAuth server is off: there is nothing to connect to yet. */
  available: boolean;
  apps: ConnectedApp[];
}

/** Statuses that say nothing about the OAuth server: the session, or too many requests. */
const NOT_ABOUT_THE_SERVER = [401, 403, 408, 429];

/** When this person turned recording on, by app; null when it could not be read, which must not hide the apps and their Disconnect, or before migration 259. */
async function fetchPurchaseAccess(supabase: SupabaseClient): Promise<Map<string, string> | null> {
  const { data, error } = await supabase.from('agent_purchase_access').select('client_id, allowed_at');
  if (error) {
    if (!isMissingDatabaseTable(error, 'agent_purchase_access')) console.error('Failed to read what the connected apps can record', error);
    return null;
  }
  return new Map((data ?? []).map((row) => [row.client_id as string, row.allowed_at as string]));
}

/**
 * The apps this person connected, newest first, from Supabase Auth, each with
 * whether it can record bar purchases. As in the database, that ends with the
 * connection: turned on before the app was connected again, it is off. With the
 * OAuth server off Auth refuses the address itself (a 4xx), which is not a
 * failure to show; anything else is thrown.
 */
export async function fetchConnectedApps(supabase: SupabaseClient): Promise<ConnectedAppsResult> {
  const [{ data, error }, access] = await Promise.all([supabase.auth.oauth.listGrants(), fetchPurchaseAccess(supabase)]);
  if (error) {
    const status = error.status ?? 0;
    if (status >= 400 && status < 500 && !NOT_ABOUT_THE_SERVER.includes(status)) return { available: false, apps: [] };
    throw error;
  }
  const apps = (data ?? []).map((grant) => {
    const allowedAt = access?.get(grant.client.id);
    return {
      id: grant.client.id,
      name: grant.client.name?.trim() ?? '',
      connectedAt: grant.granted_at,
      purchases: access && (allowedAt !== undefined && Date.parse(allowedAt) >= Date.parse(grant.granted_at)),
    };
  });
  return { available: true, apps: apps.sort((a, b) => b.connectedAt.localeCompare(a.connectedAt)) };
}

/** Turns recording bar purchases on or off for one app of this person (migration 259). */
export async function setAppPurchases(supabase: SupabaseClient, clientId: string, allowed: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_agent_purchase_access', { p_client_id: clientId, p_allowed: allowed });
  if (error) throw error;
}

/**
 * Ends an app's access: Auth deletes its sessions, so its next question is
 * refused. Recording goes with it: the withdrawn consent already ends that in
 * the database, so failing to remove its row changes nothing.
 */
export async function disconnectApp(supabase: SupabaseClient, clientId: string): Promise<void> {
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId });
  if (error) throw error;
  await setAppPurchases(supabase, clientId, false).catch((failure: unknown) => console.error('Failed to clear an app\'s purchase access', failure));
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
