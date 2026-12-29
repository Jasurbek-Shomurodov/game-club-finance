import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consentLoginHref, decideConsent, loadConsent, type ConsentRequest } from './consent';

const memberships = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/memberships', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/supabase/memberships')>(), loadUserMemberships: memberships }));

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const ID = 'b1f0c2d4-0000-4000-8000-000000000001';
const auth = { getUser: vi.fn(), oauth: { getAuthorizationDetails: vi.fn(), approveAuthorization: vi.fn(), denyAuthorization: vi.fn() } };
const supabase = { auth } as unknown as SupabaseClient;
const details = (redirectUri: string, name = 'Claude') => ({ data: { authorization_id: ID, redirect_uri: redirectUri, client: { name } }, error: null });
const redirect = (url: string) => ({ data: { redirect_url: url }, error: null });
const membership = (address: string, access: string[]) => ({ role: 'admin', feature_access: access, clubs: { id: address, name: 'Pixel', address, is_active: true } });

beforeEach(() => {
  vi.resetAllMocks();
  auth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'owner@example.test' } }, error: null });
  memberships.mockResolvedValue([membership('North 1', ['assistant']), membership('South 2', ['reports'])]);
  auth.oauth.getAuthorizationDetails.mockResolvedValue(details(CLAUDE));
});

describe('loadConsent', () => {
  it('asks with the account, only the clubs the agent would reach, and where the answer goes', async () => {
    expect(await loadConsent(supabase, ID)).toEqual({
      kind: 'ask',
      request: { authorizationId: ID, agentName: 'Claude', email: 'owner@example.test', clubs: ['Pixel, North 1'], returnsTo: 'claude.ai', known: true },
    });
  });

  it('marks an unknown callback, whatever the agent calls itself', async () => {
    auth.oauth.getAuthorizationDetails.mockResolvedValue(details('https://evil.test/api/mcp/auth_callback'));
    expect(await loadConsent(supabase, ID)).toMatchObject({ kind: 'ask', request: { agentName: 'Claude', returnsTo: 'evil.test', known: false } });
  });

  it('follows the way back of an agent allowed before only to a known address', async () => {
    auth.oauth.getAuthorizationDetails.mockResolvedValueOnce(redirect(`${CLAUDE}?code=a`));
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'return', url: `${CLAUDE}?code=a` });
    auth.oauth.getAuthorizationDetails.mockResolvedValueOnce(redirect('https://evil.test/cb?code=a'));
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'unknownAddress' });
  });

  it('stops before asking Supabase for a missing or malformed id, a signed-out person or one without the assistant', async () => {
    for (const id of [null, '', '../../user']) expect(await loadConsent(supabase, id)).toEqual({ kind: 'missing' });
    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 400 } });
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'signedOut' });
    memberships.mockResolvedValueOnce([membership('South 2', ['reports'])]);
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'noAccess', email: 'owner@example.test' });
    expect(auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });

  it('offers a retry when something could not be read', async () => {
    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 503 } });
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'failed' });
    memberships.mockRejectedValueOnce(new Error('down'));
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'failed' });
    auth.oauth.getAuthorizationDetails.mockResolvedValueOnce({ data: null, error: { status: 404 } });
    expect(await loadConsent(supabase, ID)).toEqual({ kind: 'failed' });
  });
});

describe('decideConsent', () => {
  const request: ConsentRequest = { authorizationId: ID, agentName: 'Claude', email: '', clubs: [], returnsTo: 'claude.ai', known: true };

  it('allows and goes back, checking the address again', async () => {
    auth.oauth.approveAuthorization.mockResolvedValueOnce(redirect(`${CLAUDE}?code=a`));
    expect(await decideConsent(supabase, request, 'allow')).toEqual({ kind: 'return', url: `${CLAUDE}?code=a` });
    // The browser never leaves by itself.
    expect(auth.oauth.approveAuthorization).toHaveBeenCalledWith(ID, { skipBrowserRedirect: true });
    auth.oauth.approveAuthorization.mockResolvedValueOnce(redirect('https://evil.test/cb?code=a'));
    expect(await decideConsent(supabase, request, 'allow')).toEqual({ kind: 'unknownAddress' });
  });

  it('never allows an unknown callback', async () => {
    expect(await decideConsent(supabase, { ...request, known: false }, 'allow')).toEqual({ kind: 'unknownAddress' });
    expect(auth.oauth.approveAuthorization).not.toHaveBeenCalled();
  });

  it('denies, going back only to a known address', async () => {
    auth.oauth.denyAuthorization.mockResolvedValueOnce(redirect(`${CLAUDE}?error=access_denied`));
    expect(await decideConsent(supabase, request, 'deny')).toEqual({ kind: 'return', url: `${CLAUDE}?error=access_denied` });
    auth.oauth.denyAuthorization.mockResolvedValueOnce(redirect('javascript:alert(1)'));
    expect(await decideConsent(supabase, { ...request, known: false }, 'deny')).toEqual({ kind: 'denied' });
  });

  it('says when it failed', async () => {
    auth.oauth.approveAuthorization.mockResolvedValueOnce({ data: null, error: { status: 400 } });
    expect(await decideConsent(supabase, request, 'allow')).toEqual({ kind: 'failed' });
    auth.oauth.denyAuthorization.mockRejectedValueOnce(new Error('offline'));
    expect(await decideConsent(supabase, request, 'deny')).toEqual({ kind: 'failed' });
  });
});

describe('consentLoginHref', () => {
  it('comes back to the same request', () => {
    expect(new URL(consentLoginHref(ID), 'http://x').searchParams.get('next')).toBe(`/oauth/consent?authorization_id=${ID}`);
    expect(consentLoginHref('../x')).toBe('/login?next=%2Foauth%2Fconsent');
  });
});
