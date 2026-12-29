import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The server client over the real @supabase/ssr and auth-js: a session cookie
 * holding an outside agent's token is signed out for every page and API route.
 */
const cookieJar = vi.hoisted(() => ({ all: [] as { name: string; value: string }[] }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => cookieJar.all, set: () => {} }) }));

import { agentClientId } from './agentToken';
import { createClient } from './server';

const jwt = (claims: Record<string, unknown>) => ['{"alg":"HS256"}', JSON.stringify(claims), 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.');
const USER = { id: 'u1', email: 'owner@example.test', aud: 'authenticated' };
const APP_TOKEN = jwt({ sub: 'u1', role: 'authenticated' });
const AGENT_TOKEN = jwt({ sub: 'u1', role: 'authenticated', client_id: 'claude' });

function signInWith(accessToken: string, { expiresIn = 3600 } = {}) {
  const session = { access_token: accessToken, refresh_token: 'refresh', token_type: 'bearer', expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn, user: USER };
  cookieJar.all = [{ name: 'sb-project-auth-token', value: `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}` }];
}

const requests: { url: string; authorization: string | null }[] = [];
/** Supabase Auth: every token is genuine, and a refresh gives `refreshed`. */
let refreshed = APP_TOKEN;

beforeEach(() => {
  cookieJar.all = [];
  requests.length = 0;
  refreshed = APP_TOKEN;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    requests.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    const body = url.includes('/token?grant_type=refresh_token')
      ? { access_token: refreshed, refresh_token: 'next', token_type: 'bearer', expires_in: 3600, user: USER }
      : url.includes('/auth/v1/user') ? USER : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});

describe('server client', () => {
  it('signs an app session in, validated by Supabase Auth', async () => {
    signInWith(APP_TOKEN);
    const supabase = await createClient();
    expect((await supabase.auth.getUser()).data.user?.id).toBe('u1');
    expect(requests).toEqual([{ url: 'https://project.supabase.co/auth/v1/user', authorization: `Bearer ${APP_TOKEN}` }]);
    expect((await supabase.auth.getSession()).data.session?.access_token).toBe(APP_TOKEN);
    await supabase.from('clubs').select('id');
    expect(requests.at(-1)?.authorization).toBe(`Bearer ${APP_TOKEN}`);
  });

  it("counts an agent's token in the cookie as signed out, and never sends it anywhere", async () => {
    signInWith(AGENT_TOKEN);
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    expect(data.user).toBeNull();
    expect(error?.name).toBe('AuthSessionMissingError');
    expect((await supabase.auth.getSession()).data.session).toBeNull();
    expect((await supabase.auth.getUser(AGENT_TOKEN)).data.user).toBeNull();
    await supabase.from('clubs').select('id');
    expect(requests).toEqual([{ url: expect.stringContaining('/rest/v1/clubs'), authorization: 'Bearer anon-key' }]);
  });

  it('is not fooled by an expired app token whose refresh gives an agent token', async () => {
    signInWith(APP_TOKEN, { expiresIn: -60 });
    refreshed = AGENT_TOKEN;
    const supabase = await createClient();
    expect((await supabase.auth.getUser()).data.user).toBeNull();
    expect(requests.filter(({ url }) => url.endsWith('/auth/v1/user'))).toEqual([]);
  });

  it('has no user without a cookie, without a request', async () => {
    const supabase = await createClient();
    expect((await supabase.auth.getUser()).data.user).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe('agentClientId', () => {
  it('reads the claim of an agent token and nothing from anything else', () => {
    expect(agentClientId(AGENT_TOKEN)).toBe('claude');
    for (const token of [APP_TOKEN, jwt({ client_id: '' }), jwt({ client_id: null }), 'cron-secret', '', 'a.b.c', null, undefined]) expect(agentClientId(token)).toBe('');
  });
});

describe('no route takes a session another way', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|__tests__/.test(file))
    .map((file) => ({ file, text: readFileSync(join('src', file), 'utf8') }));
  const matching = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

  it('builds a cookie client only here, in the proxy (login redirects) and for the sign-in callback', () => {
    expect(matching(/createServerClient\(/)).toEqual(['app/auth/callback/route.ts', 'lib/supabase/server.ts', 'proxy.ts']);
  });

  it('reads a bearer header only for the cron secret and in the MCP server, which takes agents only', () => {
    expect(matching(/headers\.get\(\s*['"]authorization['"]\s*\)/i)).toEqual([
      'app/api/cron/daily-finance-report/route.ts', // Logs whether a refused cron call had one.
      'lib/cronAuth.ts',
      'lib/mcp/server.ts',
      'lib/supabase/readCache.ts', // The browser's cache key.
    ]);
  });
});
