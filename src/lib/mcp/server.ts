import 'server-only';

import { createMcpHandler } from '@modelcontextprotocol/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { normalizeHost, readPublicSiteConfig } from '@/lib/publicSite';
import { agentTokenIsReadOnly, createAgentClient, registerAgentGateway } from '@/lib/supabase/agent';
import { agentClientId } from '@/lib/supabase/agentToken';
import { loadUserMemberships } from '@/lib/supabase/memberships';
import { createServiceClient } from '@/lib/supabase/service';
import { deliverActivityNotices } from '@/lib/telegram/activityDelivery';
import { agentClubs } from './clubs';
import { createAgentLimits, createRequestLimit, type AgentLimits, type MinuteCounter } from './limits';
import { buildMcpServer, type AgentContext } from './tools';

/**
 * The MCP server outside AI agents connect to at /api/mcp (docs/modules/mcp.md).
 * An agent signs in through Supabase's OAuth server and /oauth/consent; every
 * request then runs with that member's own token, so RLS and the RPCs' checks
 * apply. It reads, and records bar purchases. Three things keep it to that:
 *   1. one tool writes, `record_bar_purchase` (barPurchase.ts);
 *   2. every other route counts an agent's token as signed out (`refuseAgentSessions`);
 *   3. the database (253, 258) makes every request with such a token read-only except
 *      the one RPC that records a delivery, and refuses it unless this server sends
 *      it; nothing is served without that guard. That RPC refuses an app the person
 *      did not turn it on for in Settings (259).
 */

const MAX_BODY_BYTES = 65_536;
const NO_STORE = { 'Cache-Control': 'no-store' };

/** The account or the setup does not allow agents: told to the agent as it is. */
class AgentAccessError extends Error {}

/** The account sent too many requests; there is room again after so many seconds. */
class TooManyRequestsError extends Error {
  constructor(readonly retryAfter: number) {
    super('Too many requests in one minute. Wait, then ask again.');
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...NO_STORE, ...headers } });
}

/** The admin site, or this computer in development. Any other Host header is ignored; null when no admin site is configured. */
function siteOrigin(request: Request): string | null {
  const host = (request.headers.get('host') ?? '').trim().toLowerCase();
  if (['localhost', '127.0.0.1'].includes(normalizeHost(host))) return `http://${host}`;
  return readPublicSiteConfig(process.env).adminUrl;
}

const notConfigured = () => json(503, { error: 'not_configured', error_description: 'The admin site address is not configured.' });

/** RFC 9728: tells an agent which sign-in server issues tokens for /api/mcp. */
export function protectedResourceMetadata(request: Request): Response {
  const origin = siteOrigin(request);
  if (!origin) return notConfigured();
  return json(200, {
    resource: `${origin}/api/mcp`,
    resource_name: 'Game Club Finance',
    authorization_servers: [`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`],
    scopes_supported: ['email'],
    bearer_methods_supported: ['header'],
  });
}

function unauthorized(origin: string): Response {
  return json(401, { error: 'invalid_token', error_description: 'Sign in to Game Club Finance to use this server.' }, {
    'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`,
  });
}

const refused = (description: string) => json(403, { error: 'access_denied', error_description: description });
const rpcError = (status: number, code: number, message: string) => json(status, { jsonrpc: '2.0', id: null, error: { code, message } });

/** The request's JSON, or the refusal of a body that is too large, no JSON, or a JSON-RPC batch. */
async function readMessage(request: Request): Promise<{ message: unknown } | Response> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel();
      return rpcError(413, -32600, 'The request is too large.');
    }
    chunks.push(value);
  }
  let message: unknown;
  try {
    message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return rpcError(400, -32700, 'The request is not valid JSON.');
  }
  // One question a request: a batch would run past the limits below.
  return Array.isArray(message) ? rpcError(400, -32600, 'Batches are not supported.') : { message };
}

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error));

// As /api/activity: one small round, done well before the route's maxDuration of 60 s, the save included.
const NOTICE_BATCH = 10;
const NOTICE_BUDGET_MS = 40_000;

/** Has the club's pending notices, the purchase just saved among them, sent after the answer; a failure is only logged. */
function tellGroupAfterAnswer(clubId: string): void {
  const deadlineAt = Date.now() + NOTICE_BUDGET_MS;
  after(async () => {
    try {
      await deliverActivityNotices(createServiceClient(), clubId, { batchSize: NOTICE_BATCH, maxBatches: 1, deadlineAt });
    } catch (error) {
      console.error('[mcp] purchase notice failed', { clubId, message: messageOf(error) });
    }
  });
}

export interface McpDependencies {
  /** The client that asks with the agent's token (`createAgentClient`). */
  clientFor?: (token: string) => SupabaseClient;
  /** Tells the database this server's secret (`registerAgentGateway`). */
  register?: () => Promise<void>;
  /** The tools' reads. */
  limits?: AgentLimits;
  /** Every request, whatever it asks. */
  requests?: MinuteCounter;
  /** Has a club's Telegram notices sent after the answer, once a purchase was saved. */
  tellGroup?: (clubId: string) => void;
}

/** Dependencies are replaceable for tests. */
export function createMcpEndpoint({
  clientFor = createAgentClient,
  register = registerAgentGateway,
  limits = createAgentLimits(),
  requests = createRequestLimit(),
  tellGroup = tellGroupAfterAnswer,
}: McpDependencies = {}) {
  // Once per server instance; a failure is tried again on the next request.
  let registered: Promise<void> | null = null;
  function ensureRegistered(): Promise<void> {
    registered ??= register().catch((error: unknown) => {
      registered = null;
      throw error;
    });
    return registered;
  }

  async function isGuarded(db: SupabaseClient): Promise<boolean> {
    await ensureRegistered();
    try {
      return await agentTokenIsReadOnly(db);
    } catch (error) {
      if (codeOf(error) !== '42501') throw error;
      // The database holds another secret (the service role key changed): register again, once.
      registered = null;
      await ensureRegistered();
      return agentTokenIsReadOnly(db);
    }
  }

  /**
   * Who is asking and what they may do, asked again on every request and
   * never kept: a disconnected agent, a removed membership or a page taken
   * away stops at once. Null: not signed in.
   */
  async function authorize(token: string): Promise<AgentContext | null> {
    const db = clientFor(token);
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) {
      const status = error?.status ?? 401;
      // Supabase Auth being down is not a reason to make the agent sign in again.
      if (status < 400 || status >= 500 || status === 429) throw error;
      return null;
    }
    // Before the first database read, so a refused request costs the database nothing.
    const retryAfter = requests(data.user.id);
    if (retryAfter > 0) throw new TooManyRequestsError(retryAfter);
    const clientId = agentClientId(token);
    if (!clientId) throw new AgentAccessError('Connect through the sign-in page of Game Club Finance, not with an app session.');
    if (!await isGuarded(db)) throw new AgentAccessError('Agent access is not set up yet (migration 253).');
    const clubs = agentClubs(await loadUserMemberships(db, data.user.id));
    if (clubs.length === 0) throw new AgentAccessError('This account has no club with the AI assistant. Ask the owner for access to it.');
    return { userId: data.user.id, clientId, db, clubs };
  }

  async function handle(request: Request): Promise<Response> {
    const origin = siteOrigin(request);
    if (!origin) return notConfigured();
    // Agents are servers and programs. A web page may call this only from the admin site itself.
    const from = request.headers.get('origin');
    if (from !== null && from !== origin) return refused('This server does not answer other web pages.');

    const token = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return unauthorized(origin);
    // No sessions and no open streams, which would keep the function running.
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });

    try {
      const body = await readMessage(request);
      if (body instanceof Response) return body;
      const context = await authorize(token);
      if (!context) return unauthorized(origin);
      const handler = createMcpHandler(() => buildMcpServer(context, limits, tellGroup), { maxSubscriptions: 0 });
      const response = await handler.fetch(request, { parsedBody: body.message });
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', NO_STORE['Cache-Control']);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      if (error instanceof AgentAccessError) return refused(error.message);
      if (error instanceof TooManyRequestsError) {
        return json(429, { error: 'too_many_requests', error_description: error.message }, { 'Retry-After': String(error.retryAfter) });
      }
      if (codeOf(error) === '42501') return refused('This server may not read the database.');
      console.error('[mcp] request failed', { message: messageOf(error) });
      return json(500, { error: 'server_error', error_description: 'Try again in a moment.' });
    }
  }

  return { handle };
}
