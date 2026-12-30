import 'server-only';

import { createHash, createHmac } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseFunction } from './errors';
import { createServiceClient } from './service';

/**
 * The database side of the MCP server (/api/mcp, migration 253): the client
 * that asks with an agent's own token, and the secret that proves to the
 * database that the request comes from this server.
 */

/**
 * The secret this server adds to an agent's database requests, derived from
 * the service role key, so there is no extra key to keep. The database stores
 * only its hash. '' without the key, which the database never accepts.
 */
export function agentGatewaySecret(env: Record<string, string | undefined> = process.env): string {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createHmac('sha256', key).update('game-club-agent-gateway').digest('hex') : '';
}

/** A client that asks as the agent's member: RLS and every RPC's own checks decide each row. */
export function createAgentClient(token: string): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}`, 'x-agent-gateway': agentGatewaySecret() } },
  });
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Whether this server may set the database's secret. One secret is accepted at
 * a time, so only production's own deployment replaces it, and any server
 * whose database is on this computer: never a preview, nor a dev server that
 * reads the production database, even with production's variables pulled.
 */
function mayRegisterGateway(): boolean {
  if (process.env.VERCEL_ENV === 'production' && process.env.NODE_ENV !== 'development') return true;
  try {
    return LOCAL_HOSTS.includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname);
  } catch {
    return false;
  }
}

/**
 * Tells the database which secret to accept: the MCP server's only use of the
 * service role. A server that may not (`mayRegisterGateway`) leaves the stored
 * hash alone and still works when it is its own: the same service role key
 * gives the same secret. A database before 253 has nothing to tell;
 * `agentTokenIsReadOnly` then says no.
 */
export async function registerAgentGateway(): Promise<void> {
  if (!mayRegisterGateway()) return;
  const { error } = await createServiceClient().rpc('register_agent_gateway', {
    p_secret_hash: createHash('sha256').update(agentGatewaySecret()).digest('hex'),
  });
  if (error && !isMissingDatabaseFunction(error, 'register_agent_gateway')) throw error;
}

/** Whether the database keeps this client's requests read-only (253; all but the one that records a delivery, 258); false before 253. A failed read, a refused secret (42501) included, is thrown. */
export async function agentTokenIsReadOnly(db: SupabaseClient): Promise<boolean> {
  const { data, error } = await db.rpc('agent_token_is_read_only');
  if (error && !isMissingDatabaseFunction(error, 'agent_token_is_read_only')) throw error;
  return !error && data === true;
}

/**
 * Whether the person lets this agent record bar purchases (migration 259): off until they turn it on for
 * the app in Settings. Only for a better message: the database asks the same itself before it saves.
 */
export async function agentMayRecordPurchases(db: SupabaseClient): Promise<boolean> {
  const { data, error } = await db.rpc('agent_may_record_purchases');
  if (error && !isMissingDatabaseFunction(error, 'agent_may_record_purchases')) throw error;
  return !error && data === true;
}
