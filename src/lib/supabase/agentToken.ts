import { AuthSessionMissingError, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The OAuth client an access token was issued to: an outside AI agent
 * connected to /api/mcp. '' for the app's own sessions. The claim is part of
 * the signed token, so removing it makes the token invalid; whether the token
 * is genuine is still `auth.getUser()`'s to say.
 */
export function agentClientId(token: string | null | undefined): string {
  try {
    const claims = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')) as { client_id?: unknown };
    return String(claims.client_id ?? '');
  } catch {
    return '';
  }
}

type SessionClient = { auth: Pick<SupabaseClient['auth'], 'getSession' | 'getUser'> };

/**
 * Makes a server client treat an agent's token as signed out. Put into the
 * session cookie it would pass `auth.getUser()`, and some routes then write
 * with the service client, which the database's read-only guard (migration
 * 253) does not limit. `getUser` validates exactly the token that was checked,
 * so a refresh between the two cannot swap in another one.
 */
export function refuseAgentSessions<T extends SessionClient>(client: T): T {
  const { auth } = client;
  const readSession = auth.getSession.bind(auth);
  const readUser = auth.getUser.bind(auth);

  auth.getSession = async () => {
    const result = await readSession();
    return agentClientId(result.data.session?.access_token) ? { data: { session: null }, error: null } : result;
  };
  auth.getUser = async (jwt?: string) => {
    let token = jwt;
    if (!token) {
      const { data, error } = await readSession();
      token = data.session?.access_token;
      if (!token) return { data: { user: null }, error: error ?? new AuthSessionMissingError() };
    }
    if (agentClientId(token)) return { data: { user: null }, error: new AuthSessionMissingError() };
    return readUser(token);
  };
  return client;
}
