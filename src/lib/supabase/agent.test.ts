import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentGatewaySecret, registerAgentGateway } from './agent';

const PRODUCTION = 'https://project.supabase.co';
const requests: { url: string; body: unknown }[] = [];
let reply: { status: number; body: unknown };

beforeEach(() => {
  requests.length = 0;
  reply = { status: 200, body: null };
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input instanceof Request ? input.url : input), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function registers(url: string, vercelEnv: string | undefined, nodeEnv = 'production') {
  requests.length = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
  vi.stubEnv('VERCEL_ENV', vercelEnv);
  vi.stubEnv('NODE_ENV', nodeEnv);
  await registerAgentGateway();
  return requests.length === 1;
}

describe('registerAgentGateway', () => {
  it("registers the secret's hash, never the secret, from the production deployment", async () => {
    expect(await registers(PRODUCTION, 'production')).toBe(true);
    const secret = agentGatewaySecret();
    expect(requests).toEqual([{ url: `${PRODUCTION}/rest/v1/rpc/register_agent_gateway`, body: { p_secret_hash: createHash('sha256').update(secret).digest('hex') } }]);
    expect(JSON.stringify(requests)).not.toContain(secret);
  });

  it("never replaces production's secret from a preview or a computer, even a dev server with production's variables", async () => {
    for (const env of [undefined, '', 'preview', 'development']) expect(await registers(PRODUCTION, env), String(env)).toBe(false);
    expect(await registers(PRODUCTION, 'production', 'development')).toBe(false);
    expect(await registers('https://localhost.evil.test', undefined)).toBe(false);
    expect(await registers('', undefined)).toBe(false);
  });

  it('registers at a database on this computer', async () => {
    for (const url of ['http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321']) expect(await registers(url, undefined, 'development'), url).toBe(true);
  });

  it('has nothing to tell a database before 253, and reports another failure', async () => {
    reply = { status: 404, body: { code: 'PGRST202', message: 'no function' } };
    expect(await registers(PRODUCTION, 'production')).toBe(true);
    reply = { status: 500, body: { code: 'XX000', message: 'down' } };
    await expect(registers(PRODUCTION, 'production')).rejects.toMatchObject({ code: 'XX000' });
  });
});

describe('agentGatewaySecret', () => {
  it('follows the service role key and is empty without one', () => {
    expect(agentGatewaySecret({ SUPABASE_SERVICE_ROLE_KEY: 'a' })).toMatch(/^[0-9a-f]{64}$/);
    expect(agentGatewaySecret({ SUPABASE_SERVICE_ROLE_KEY: 'a' })).not.toBe(agentGatewaySecret({ SUPABASE_SERVICE_ROLE_KEY: 'b' }));
    expect(agentGatewaySecret({})).toBe('');
  });
});
