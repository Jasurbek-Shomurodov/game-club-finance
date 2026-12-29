import type { SupabaseClient } from '@supabase/supabase-js';
import { loadUserMemberships } from '@/lib/supabase/memberships';
import { agentAddressHost, authorizationIdParam, isKnownAgentAddress } from './agentAddress';
import { agentClubLabel, agentClubs } from './clubs';

/**
 * What /oauth/consent does, without its looks: Supabase's OAuth server sends
 * the browser there when an agent asks to connect to /api/mcp. Runs in the
 * browser with the person's own session.
 */

/** What the person is asked to allow. */
export interface ConsentRequest {
  authorizationId: string;
  /** As the agent registered itself: any name is possible, so the address is what counts. */
  agentName: string;
  email: string;
  /** "Name, address" of each club the agent would reach. */
  clubs: string[];
  /** The host the answer goes to. */
  returnsTo: string;
  /** The answer may go there (`isKnownAgentAddress`); without it nothing can be allowed. */
  known: boolean;
}

export type ConsentState =
  | { kind: 'loading' }
  | { kind: 'signedOut' }
  | { kind: 'noAccess'; email: string }
  | { kind: 'ask'; request: ConsentRequest }
  /** Leave for the agent's address, already checked. */
  | { kind: 'return'; url: string }
  | { kind: 'denied' }
  | { kind: 'missing' | 'failed' | 'unknownAddress' };

/** The way back to the agent, only when it leads to a known address. */
const wayBack = (url: string): ConsentState => (isKnownAgentAddress(url) ? { kind: 'return', url } : { kind: 'unknownAddress' });

export async function loadConsent(supabase: SupabaseClient, authorizationIdValue: string | null): Promise<ConsentState> {
  const authorizationId = authorizationIdParam(authorizationIdValue);
  if (!authorizationId) return { kind: 'missing' };
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (!user) return userError?.status && userError.status >= 400 && userError.status < 500 && userError.status !== 429 ? { kind: 'signedOut' } : { kind: 'failed' };
    const email = user.email ?? '';
    const clubs = agentClubs(await loadUserMemberships(supabase, user.id));
    if (clubs.length === 0) return { kind: 'noAccess', email };

    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
    if (error || !data) return { kind: 'failed' };
    // Allowed before: Supabase answers with the way back at once. It remembers the agent, not its
    // address, so the address is checked here too.
    if ('redirect_url' in data) return wayBack(data.redirect_url);
    return {
      kind: 'ask',
      request: {
        authorizationId,
        agentName: data.client?.name?.trim() ?? '',
        email,
        clubs: clubs.map(({ club }) => agentClubLabel(club)),
        returnsTo: agentAddressHost(data.redirect_uri),
        known: isKnownAgentAddress(data.redirect_uri),
      },
    };
  } catch {
    return { kind: 'failed' };
  }
}

export async function decideConsent(supabase: SupabaseClient, request: ConsentRequest, decision: 'allow' | 'deny'): Promise<ConsentState> {
  if (decision === 'allow' && !request.known) return { kind: 'unknownAddress' };
  const { oauth } = supabase.auth;
  try {
    const { data, error } = decision === 'allow'
      ? await oauth.approveAuthorization(request.authorizationId, { skipBrowserRedirect: true })
      : await oauth.denyAuthorization(request.authorizationId, { skipBrowserRedirect: true });
    if (error || !data) return { kind: 'failed' };
    if (decision === 'allow') return wayBack(data.redirect_url);
    // A refusal is over either way; the browser still only follows a known address.
    return isKnownAgentAddress(data.redirect_url) ? { kind: 'return', url: data.redirect_url } : { kind: 'denied' };
  } catch {
    return { kind: 'failed' };
  }
}

/** The login page, coming back to this request. */
export function consentLoginHref(authorizationIdValue: string | null): string {
  const authorizationId = authorizationIdParam(authorizationIdValue);
  const next = `/oauth/consent${authorizationId ? `?authorization_id=${encodeURIComponent(authorizationId)}` : ''}`;
  return `/login?next=${encodeURIComponent(next)}`;
}
