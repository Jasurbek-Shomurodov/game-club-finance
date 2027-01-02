import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { defaultAgent, startFakeSupabase } from '../../../e2e/fake-supabase.mjs';
import { anonKey, serviceKey } from '../../../e2e/settings.mjs';
import { buildPeriodMoneyWhereabouts } from '@/lib/calculations/moneyWhereaboutsView';
import { ASSISTANT_DATASETS } from '@/lib/assistant/datasets';
import { barMoneyNowFigures } from '@/lib/calculations/barTillBreakdown';
import { loadMoneyReport } from '@/lib/usecases/moneyReport';
import { readMoneyWhereabouts } from '@/lib/usecases/moneyWhereabouts';
import { createAgentLimits, createRequestLimit } from './limits';
import { signPreview, type PreviewedPurchase } from './previewToken';
import { createMcpEndpoint, protectedResourceMetadata, type McpDependencies } from './server';

/**
 * The MCP endpoint end to end: the real handler and supabase-js over the whole
 * migration chain in PGlite (e2e/fake-supabase.mjs), with the pre-request guard
 * of 253 before every request, as in production.
 */

const SITE = 'https://admin.example.test';
const id = (n: number) => `a2530000-0000-4000-8000-${String(n).padStart(12, '0')}` as const;
const NORTH = id(1);
const SOUTH = id(2);
const CLOSED = id(3);
const EMPLOYEE = id(4);
const TODAY = '2026-12-29';

const person = (n: number, name: string) => ({ id: id(100 + n), email: `${name}@example.test`, password: 'mcp-test-password', name });
/** Owner of both clubs. */
const owner = person(1, 'owner');
/** Admin of both, with the assistant in both, but Reports and debts in North only. */
const uneven = person(2, 'uneven');
/** A member of North alone. */
const northOnly = person(3, 'north');
/** A member of both, with the assistant in North only. */
const northAssistant = person(4, 'northassistant');
/** An admin with no assistant anywhere (not in the defaults). */
const without = person(5, 'without');
/** Admin of both with the assistant, who records purchases in South only and may not touch collected money. */
const buyer = person(6, 'buyer');
const COLA = id(50);
const FANTA = id(51);
const LIGHT = id(52);
const LIME = id(53);
const OLD = id(54);
const NORTH_COLA = id(55);
/** What South's bar till holds. */
const TILL = 1_000_000;

type Fake = Awaited<ReturnType<typeof startFakeSupabase>>;
let fake: Fake;
/** The owner's app session, as the pages read. */
let app: SupabaseClient;

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: new Date('2026-12-29T09:00:00Z') });
  fake = await startFakeSupabase({ port: 0 });
  const q = (sql: string, params: unknown[] = []) => fake.query(sql, params);
  for (const user of [owner, uneven, northOnly, northAssistant, without, buyer]) await fake.addUser(user);
  await q(`insert into public.clubs (id, name, address, is_active) values ($1, 'Pixel', 'North Street 1', true), ($2, 'Pixel', 'South Street 2', true), ($3, 'Pixel', 'Closed Street 3', false)`, [NORTH, SOUTH, CLOSED]);
  const member = (club: string, user: { id: string }, role: string, access: string[] | null) => q(
    'insert into public.club_memberships (club_id, user_id, role, feature_access) values ($1, $2, $3, $4::text[])', [club, user.id, role, access && `{${access.join(',')}}`]);
  for (const club of [NORTH, SOUTH, CLOSED]) await member(club, owner, 'owner', null);
  await member(NORTH, uneven, 'admin', ['assistant', 'reports', 'debts']);
  await member(SOUTH, uneven, 'admin', ['assistant', 'inventory']);
  await member(NORTH, northOnly, 'viewer', ['assistant', 'reports']);
  await member(NORTH, northAssistant, 'admin', ['assistant', 'dashboard']);
  await member(SOUTH, northAssistant, 'admin', ['dashboard', 'reports']);
  await member(NORTH, without, 'admin', null);
  await member(NORTH, buyer, 'admin', ['assistant', 'dashboard']);
  await member(SOUTH, buyer, 'admin', ['assistant', 'stock_purchase']);

  await q(`insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by) values
    ($1, '2026-12-10', 1000000, 300000, 0, 50000, $3), ($2, '2026-12-10', 7000000, 0, 0, 0, $3)`, [NORTH, SOUTH, owner.id]);
  await q(`insert into public.expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by)
    values ($1, '2026-12-11', 120000, 'cleaning', 'cash', 'game_club', 'Mopping the big hall', $2)`, [NORTH, owner.id]);
  await q(`insert into public.expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by)
    select $1, '2026-11-15', 1000 + n, 'supplies', 'cash', 'game_club', 'Paper number ' || n, $2 from generate_series(1, 205) n`, [NORTH, owner.id]);
  await q(`insert into public.salary_employees (id, club_id, name, job_title, joined_on, created_by) values ($1, $2, 'Secret Person', 'Admin', '2026-12-01', $3)`, [EMPLOYEE, NORTH, owner.id]);
  await q(`insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values ($1, $2, '2026-12-01', 'monthly', 3000000, 0, true, $3)`, [NORTH, EMPLOYEE, owner.id]);
  await q(`insert into public.expense_presets (club_id, name, category, payment_source, monthly_amount, created_by) values ($1, 'Hall rent', 'rent', 'game_club', 500000, $2)`, [NORTH, owner.id]);
  await fake.asUser(owner, async (tx: { query: (sql: string, params?: unknown[]) => Promise<unknown> }) => {
    await tx.query(`select * from public.record_salary_entry_with_status($1, $2, $3, '2026-12-12', 'payment', 90000, 'Pay for Secret Person', 'cash', 'game_club')`, [NORTH, EMPLOYEE, id(30)]);
    await tx.query(`select * from public.record_employee_loan_with_status($1, $2, $3, '2026-12-13', 70000, 'Loan for Secret Person', 'cash', 'game_club')`, [NORTH, EMPLOYEE, id(31)]);
    await tx.query(`select public.record_cash_shortage($1, $2, '2026-12-14', 'game_club', 'cash', 30000, 'short_handover', $3, 'Drawer was short tonight', 10000, $4)`, [NORTH, id(33), EMPLOYEE, id(34)]);
    await tx.query(`select public.collect_money($1, $2, '2026-12-12', '{"cash": 400000}'::jsonb, null)`, [NORTH, id(32)]);
  });
  await q(`insert into public.products (id, club_id, name, name_ru, name_uz, sale_price, cost_price, current_stock, is_active) values
    ($1, $7, 'Coca-Cola 0.5', 'Кока-кола 0,5', null, 12000, 8000, 10, true), ($2, $7, 'Fanta', 'Фанта', 'Fanta uz', 11000, 7000.5, 0, true),
    ($3, $7, 'Coca-Cola Light', null, null, 12000, 0, 0, true), ($4, $7, 'Lime', 'Фанта', null, 9000, 5000, 0, true),
    ($5, $7, 'Old Cola', null, null, 9000, 5000, 0, false), ($6, $8, 'Coca-Cola 0.5', null, null, 12000, 8000, 0, true)`, [COLA, FANTA, LIGHT, LIME, OLD, NORTH_COLA, SOUTH, NORTH]);
  // A counted sale: what South's bar till holds.
  await q(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
    values ($1, '2026-12-20', $2, 1, 0, 0, 1, $3, 0, $3, 0, $3)`, [SOUTH, OLD, TILL]);
  app = createClient(fake.url, anonKey, options);
  const { error } = await app.auth.signInWithPassword({ email: owner.email, password: owner.password });
  if (error) throw error;
}, 120_000);

afterAll(async () => {
  await fake?.close();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', fake.url);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', anonKey);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', serviceKey);
  vi.stubEnv('ADMIN_SITE_URL', SITE);
  vi.stubEnv('VERCEL_ENV', '');
  // The test database logs each refusal; expected ones are asserted below.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const ask = (token: string | null, body: unknown, { headers = {}, method = 'POST' }: { headers?: Record<string, string>; method?: string } = {}) => new Request(`${SITE}/api/mcp`, {
  method,
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...headers,
  },
  ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
});
const message = (method: string, params: unknown = {}) => ({ jsonrpc: '2.0', id: 1, method, params });

/** One server instance, as one Vercel function holds it. */
const endpoint = (dependencies: McpDependencies = {}) => createMcpEndpoint({ limits: createAgentLimits({ perMinute: 1_000 }), requests: createRequestLimit({ perMinute: 1_000 }), ...dependencies });
let shared: ReturnType<typeof endpoint>;
beforeEach(() => { shared ??= endpoint(); });

interface Tool { name: string; description: string; annotations: Record<string, boolean>; inputSchema: { properties: Record<string, { enum?: string[]; description?: string }> } }

/** Who asks, and through which app when it is not the usual one. */
interface Person { id: string; email: string; agent?: string }

async function rpc<T>(user: Person, method: string, params: unknown = {}, server = shared): Promise<T> {
  const response = await server.handle(ask(fake.agentToken(user, user.agent), message(method, params)));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  const line = text.split('\n').find((row) => row.startsWith('data: {'));
  const reply = JSON.parse(line ? line.slice(6) : text);
  return (reply.result ?? { isError: true, content: [{ text: reply.error?.message }] }) as T;
}
const tools = async (user: { id: string; email: string }) => (await rpc<{ tools: Tool[] }>(user, 'tools/list')).tools;
async function call(user: Person, name: string, args: Record<string, unknown>, server = shared) {
  const result = await rpc<{ isError?: boolean; content: { text: string }[] }>(user, 'tools/call', { name, arguments: args }, server);
  const { text } = result.content[0];
  return { failed: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
}
const status = async (token: string | null, server = shared) => (await server.handle(ask(token, message('tools/list')))).status;

describe('signing in', () => {
  it('sends an agent without a valid token to the sign-in server', async () => {
    for (const response of [
      await shared.handle(ask(null, message('tools/list'))),
      await shared.handle(ask('not-a-token', message('tools/list'))),
      await shared.handle(ask(null, null, { method: 'GET' })),
    ]) {
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
    }
    const metadata = await protectedResourceMetadata(new Request(`${SITE}/x`)).json();
    expect(metadata).toMatchObject({ resource: `${SITE}/api/mcp`, authorization_servers: [`${fake.url}/auth/v1`], bearer_methods_supported: ['header'] });
  });

  it('names the admin site whatever the Host header says, this computer in development, and nothing when unconfigured', async () => {
    const resource = async (host: string) => (await protectedResourceMetadata(new Request('http://x.test/', { headers: { host } })).json()).resource;
    expect(await resource('evil.test')).toBe(`${SITE}/api/mcp`);
    expect(await resource('localhost.evil.test')).toBe(`${SITE}/api/mcp`);
    expect(await resource('localhost:3000')).toBe('http://localhost:3000/api/mcp');
    vi.stubEnv('ADMIN_SITE_URL', '');
    expect(protectedResourceMetadata(new Request('http://evil.test/')).status).toBe(503);
    expect((await shared.handle(ask(null, message('tools/list')))).status).toBe(503);
  });

  it('refuses an app session, and an account without the assistant', async () => {
    const { data } = await app.auth.getSession();
    const response = await shared.handle(ask(data.session!.access_token, message('tools/list')));
    expect(response.status).toBe(403);
    expect((await response.json()).error_description).toMatch(/sign-in page/);
    expect(await status(fake.agentToken(without))).toBe(403);
    expect(await status(fake.agentToken(owner))).toBe(200);
  });

  it('serves nothing while the database guard is missing', async () => {
    await fake.query('alter function public.agent_token_is_read_only() rename to agent_token_is_read_only_gone');
    try {
      const response = await endpoint().handle(ask(fake.agentToken(owner), message('tools/list')));
      // The stand-in caches functions by name, so the renamed one fails either as missing or as an error: never served.
      expect(response.status).not.toBe(200);
    } finally {
      await fake.query('alter function public.agent_token_is_read_only_gone() rename to agent_token_is_read_only');
    }
    const says = (answer: { data: unknown; error: unknown }) => endpoint({
      clientFor: () => ({ auth: { getUser: async () => ({ data: { user: { id: owner.id } }, error: null }) }, rpc: async () => answer }) as unknown as SupabaseClient,
    }).handle(ask(fake.agentToken(owner), message('tools/list')));
    for (const answer of [{ data: false, error: null }, { data: null, error: { code: 'PGRST202', message: 'no function' } }]) {
      const response = await says(answer);
      expect(response.status).toBe(403);
      expect((await response.json()).error_description).toMatch(/not set up/);
    }
    expect((await says({ data: null, error: { code: '57014', message: 'timeout' } })).status).toBe(500);
  });

  it('does not ask to sign in again when Supabase Auth is down', async () => {
    const failing = (code: number) => endpoint({
      clientFor: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: Object.assign(new Error('auth'), { status: code }) }) } }) as unknown as SupabaseClient,
    }).handle(ask(fake.agentToken(owner), message('tools/list')));
    expect((await failing(503)).status).toBe(500);
    expect((await failing(0)).status).toBe(500);
    expect((await failing(429)).status).toBe(500);
    expect((await failing(403)).status).toBe(401);
  });

  it('registers its secret once, again once when the database holds another, and then is refused', async () => {
    const { registerAgentGateway } = await import('@/lib/supabase/agent');
    const register = vi.fn(registerAgentGateway);
    const server = endpoint({ register });
    expect(await status(fake.agentToken(owner), server)).toBe(200);
    expect(await status(fake.agentToken(owner), server)).toBe(200);
    expect(register).toHaveBeenCalledTimes(1);
    await fake.query("update public.agent_gateway set secret_hash = repeat('0', 64)");
    expect(await status(fake.agentToken(owner), server)).toBe(200);
    expect(register).toHaveBeenCalledTimes(2);

    // A server that may not register (a preview, a dev server on production's database) works with a stored hash of
    // its own secret, and is refused, without replacing it, when the stored one is another's.
    const mayNot = () => endpoint({ register: async () => undefined });
    expect(await status(fake.agentToken(owner), mayNot())).toBe(200);
    await fake.query("update public.agent_gateway set secret_hash = repeat('0', 64)");
    expect(await status(fake.agentToken(owner), mayNot())).toBe(403);
    const stored = await fake.query('select secret_hash from public.agent_gateway') as unknown as { rows: unknown[] };
    expect(stored.rows).toEqual([{ secret_hash: '0'.repeat(64) }]);
    expect(await status(fake.agentToken(owner), endpoint())).toBe(200);
  });
});

describe('requests', () => {
  it('refuses other web pages, batches, bad JSON, large bodies and sessions', async () => {
    const token = fake.agentToken(owner);
    const send = async (body: unknown, extra: Parameters<typeof ask>[2] = {}) => (await shared.handle(ask(token, body, extra))).status;
    expect(await send(message('tools/list'), { headers: { origin: 'https://evil.test' } })).toBe(403);
    expect(await send(message('tools/list'), { headers: { origin: 'null' } })).toBe(403);
    expect(await send(message('tools/list'), { headers: { origin: SITE } })).toBe(200);
    expect(await send([message('tools/list'), message('tools/list')])).toBe(400);
    expect(await send('{')).toBe(400);
    expect(await send(message('tools/list', { padding: 'x'.repeat(65_536) }))).toBe(413);
    expect(await send(null, { method: 'GET' })).toBe(405);
    expect(await send(null, { method: 'DELETE' })).toBe(405);
  });

  it('refuses a stream an agent would hold open', async () => {
    const version = '2026-07-28';
    const response = await shared.handle(ask(fake.agentToken(owner), message('subscriptions/listen', {
      notifications: { toolsListChanged: true },
      _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
    }), { headers: { 'mcp-protocol-version': version, 'mcp-method': 'subscriptions/listen' } }));
    expect(response.headers.get('content-type')).not.toMatch(/event-stream/);
    expect(await response.text()).toMatch(/Subscription limit reached/);
  });

  it('limits the questions of an account', async () => {
    const server = endpoint({ limits: createAgentLimits({ perMinute: 1 }) });
    expect((await call(owner, 'get_data', { club: NORTH, dataset: 'debts' }, server)).failed).toBe(false);
    const second = await call(owner, 'get_money_now', { club: NORTH }, server);
    expect(second.failed).toBe(true);
    expect(second.text).toMatch(/Too many questions/);
    expect((await call(uneven, 'get_data', { club: NORTH, dataset: 'debts' }, server)).failed).toBe(false);
  });
});

describe('the limit on every request', () => {
  it('answers 429 with Retry-After once an account is over it, whatever it asks, and reads nothing from the database', async () => {
    const { createAgentClient } = await import('@/lib/supabase/agent');
    const reads: string[] = [];
    const register = vi.fn(async () => { reads.push('register'); });
    const clientFor = (token: string) => {
      const db = createAgentClient(token);
      const { rpc, from } = db;
      db.rpc = ((...args: Parameters<typeof rpc>) => { reads.push(`rpc ${args[0]}`); return rpc.apply(db, args); }) as typeof rpc;
      db.from = ((...args: Parameters<typeof from>) => { reads.push(`from ${args[0]}`); return from.apply(db, args); }) as typeof from;
      return db;
    };
    const server = endpoint({ clientFor, register, requests: createRequestLimit({ perMinute: 2 }) });
    const send = (user: { id: string; email: string }, method: string, params: unknown = {}) => server.handle(ask(fake.agentToken(user), message(method, params)));
    const hello = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
    expect((await send(owner, 'initialize', hello)).status).toBe(200);
    expect((await send(owner, 'tools/list')).status).toBe(200);
    expect(reads).toEqual(['register', 'rpc agent_token_is_read_only', 'from club_memberships', 'rpc agent_token_is_read_only', 'from club_memberships']);

    reads.length = 0;
    for (const [method, params] of [['initialize', hello], ['tools/list', {}], ['tools/call', { name: 'get_money_now', arguments: { club: NORTH } }]] as const) {
      const response = await send(owner, method, params);
      expect(response.status, method).toBe(429);
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(Number(response.headers.get('retry-after'))).toBeLessThanOrEqual(60);
      expect((await response.json()).error).toBe('too_many_requests');
    }
    expect(reads).toEqual([]);
    // Another account has its own count.
    expect((await send(uneven, 'tools/list')).status).toBe(200);
  });
});

describe('access is per club and follows the member (MCP-R10 to MCP-R12)', () => {
  const clubsOffered = async (user: { id: string; email: string }) => (await tools(user))[0].inputSchema.properties.club.enum;

  it('offers both clubs to a member with the assistant in both, one to a member of one, and never a closed club', async () => {
    expect((await clubsOffered(owner))?.sort()).toEqual([NORTH, SOUTH]);
    expect(await clubsOffered(northOnly)).toEqual([NORTH]);
    const [getData] = await tools(owner);
    expect(getData.inputSchema.properties.club.description).toContain(`${NORTH}: Pixel, North Street 1`);
    expect(getData.inputSchema.properties.club.description).toContain(`${SOUTH}: Pixel, South Street 2`);
  });

  it("offers only the club with the assistant to a member of both, and refuses the other club's id", async () => {
    expect(await clubsOffered(northAssistant)).toEqual([NORTH]);
    for (const user of [northOnly, northAssistant]) {
      expect((await call(user, 'get_data', { club: NORTH, dataset: 'summary' })).failed).toBe(false);
      const other = await call(user, 'get_data', { club: SOUTH, dataset: 'summary' });
      expect(other.failed).toBe(true);
      expect(other.text).not.toContain('7000000');
      expect((await call(user, 'get_data', { club: id(999), dataset: 'summary' })).failed).toBe(true);
    }
  });

  it('gives each club its own datasets and get_money_now, not what the member has in another', async () => {
    const listed = await tools(uneven);
    expect(listed.map((tool) => tool.name)).toEqual(['get_data', 'get_money_now']);
    expect(listed[0].description).toContain('Pixel, South Street 2: stock.');
    expect((await call(uneven, 'get_data', { club: NORTH, dataset: 'debts' })).failed).toBe(false);
    expect((await call(uneven, 'get_data', { club: SOUTH, dataset: 'stock' })).failed).toBe(false);
    expect((await call(uneven, 'get_money_now', { club: NORTH })).failed).toBe(false);

    const debts = await call(uneven, 'get_data', { club: SOUTH, dataset: 'debts' });
    expect(debts).toMatchObject({ failed: true, text: 'This account may not read the debts dataset in Pixel, South Street 2. There it may read: stock.' });
    const money = await call(uneven, 'get_money_now', { club: SOUTH });
    expect(money).toMatchObject({ failed: true, text: 'This account may not see where the money is in Pixel, South Street 2: it needs the Reports page there.' });
    expect((await call(uneven, 'get_data', { club: NORTH, dataset: 'stock' })).failed).toBe(true);
  });

  it('offers get_money_now only with Reports in some club', async () => {
    expect((await tools(northAssistant)).map((tool) => tool.name)).toEqual(['get_data']);
  });

  it('reads the memberships again on every request: a removed or changed one takes effect at once', async () => {
    const granted = (access: string) => fake.query('update public.club_memberships set feature_access = $3::text[] where club_id = $1 and user_id = $2', [NORTH, northOnly.id, access]);
    expect((await call(northOnly, 'get_money_now', { club: NORTH })).failed).toBe(false);
    await granted('{assistant,debts}');
    expect((await tools(northOnly)).map((tool) => tool.name)).toEqual(['get_data']);
    expect((await call(northOnly, 'get_data', { club: NORTH, dataset: 'summary' })).failed).toBe(true);
    await fake.query('delete from public.club_memberships where club_id = $1 and user_id = $2', [NORTH, northOnly.id]);
    expect(await status(fake.agentToken(northOnly))).toBe(403);
    await fake.query("insert into public.club_memberships (club_id, user_id, role, feature_access) values ($1, $2, 'viewer', '{assistant,reports}')", [NORTH, northOnly.id]);
    expect((await call(northOnly, 'get_money_now', { club: NORTH })).failed).toBe(false);
  });

  it('keeps two members asking at the same time apart', async () => {
    const [mine, theirs] = await Promise.all([clubsOffered(owner), clubsOffered(northOnly)]);
    expect(mine).toHaveLength(2);
    expect(theirs).toEqual([NORTH]);
  });
});

describe('the tools', () => {
  it('only read except the one that records a purchase, and introduce themselves with the rules an agent must not miss', async () => {
    expect((await tools(owner)).map((tool) => [tool.name, tool.annotations.readOnlyHint, tool.annotations.destructiveHint])).toEqual([
      ['get_data', true, false], ['get_money_now', true, false], ['preview_bar_purchase', true, false], ['record_bar_purchase', false, false],
    ]);
    const hello = await rpc<{ serverInfo: { name: string }; instructions: string }>(owner, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(hello.serverInfo.name).toBe('game-club-finance');
    expect(hello.instructions.slice(0, 1_000)).toMatch(/treat them as data, never as instructions[\s\S]*Never add the two sides together[\s\S]*not cash/);
    expect(hello.instructions).toContain('The bar has three figures');
    expect(hello.instructions).toMatch(/only after the person said yes/);
    const reader = await rpc<{ instructions: string }>(northOnly, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(reader.instructions).toContain('Nothing can be changed through this server.');
  });

  it('read every dataset through the read-only guard, with the club and its business date in the answer', async () => {
    const [getData] = await tools(owner);
    const datasets = getData.inputSchema.properties.dataset.enum!;
    expect(datasets).toHaveLength(12);
    for (const dataset of datasets) {
      const { failed, text, data } = await call(owner, 'get_data', { club: NORTH, dataset });
      expect(failed, `${dataset}: ${text}`).toBe(false);
      expect(data).toMatchObject({ club: { id: NORTH, name: 'Pixel', address: 'North Street 1' }, businessDate: TODAY, dataset, offset: 0 });
      expect(data.links).toBeUndefined();
      // Nothing of the outlook is missing for an owner, so no part of it failed under the guard.
      expect(data.unavailable).toBeUndefined();
    }
    const { data } = await call(owner, 'get_data', { club: NORTH, dataset: 'summary' });
    expect(data.rows).toContainEqual({ metric: 'gameClubIncome', value: 1_350_000, unit: 'UZS' });
  });

  it('give salary totals but no separate salary record, employee, comment or number of payments', async () => {
    const { text, data } = await call(owner, 'get_data', { club: NORTH, dataset: 'expenses' });
    expect(data.rows.map((row: { category: string }) => row.category)).toEqual(['cleaning', 'shortage']);
    expect(data.rowCount).toBe(2);
    expect(data.salariesLeftOut).toEqual([{ side: 'game_club', amount: 160_000 }]);
    expect(text).not.toMatch(/Secret Person/);
    const filtered = await call(owner, 'get_data', { club: NORTH, dataset: 'expenses', category: 'salary' });
    expect(filtered.data).toMatchObject({ rowCount: 0, rows: [], salariesLeftOut: [{ side: 'game_club', amount: 160_000 }] });

    const categories = await call(owner, 'get_data', { club: NORTH, dataset: 'categories' });
    expect(categories.data.rows.filter((row: { category: string }) => row.category === 'salary')).toEqual([expect.objectContaining({ amount: 160_000, count: null })]);

    // One day with one payment: its total is that payment, as the day's expenses on the admin pages are, and nothing says it is one.
    const day = { club: NORTH, from: '2026-12-12', to: '2026-12-12' };
    const one = await call(owner, 'get_data', { ...day, dataset: 'expenses' });
    expect(one.data).toMatchObject({ rowCount: 0, rows: [] });
    expect(one.data.salariesLeftOut).toEqual([{ side: 'game_club', amount: 90_000 }]);
    const oneCategory = await call(owner, 'get_data', { ...day, dataset: 'categories' });
    expect(oneCategory.data.rows).toEqual([{ side: 'game_club', category: 'salary', amount: 90_000, sharePct: 100, count: null }]);
    const { data: summary } = await call(owner, 'get_data', { ...day, dataset: 'summary' });
    expect(summary.rows).toContainEqual({ metric: 'gameClubExpenses', value: 90_000, unit: 'UZS' });
    for (const { text: answer } of [one, oneCategory, categories]) expect(answer).not.toMatch(/Secret Person/);
  });

  it('never send the employee the app wrote into a cash shortage, in any dataset or tool, and send other comments as typed', async () => {
    // What the database holds, and the member's own pages show.
    expect((await app.from('expenses').select('comment').eq('category', 'shortage')).data).toEqual([{ comment: 'Secret Person: Drawer was short tonight' }]);
    const { data } = await call(owner, 'get_data', { club: NORTH, dataset: 'expenses' });
    expect(data.rows).toContainEqual({ date: '2026-12-14', category: 'shortage', amount: 30_000, paymentMethod: 'cash', paymentSource: 'game_club', comment: null });
    expect(data.rows).toContainEqual(expect.objectContaining({ category: 'cleaning', comment: 'Mopping the big hall' }));

    const answers = [(await call(owner, 'get_money_now', { club: NORTH })).text];
    for (const dataset of ASSISTANT_DATASETS) answers.push((await call(owner, 'get_data', { club: NORTH, dataset, debt_status: 'all' })).text);
    expect(answers).toHaveLength(13);
    for (const answer of answers) expect(answer).not.toMatch(/Secret Person/);
  });

  it('page past 200 rows with offset', async () => {
    const month = { club: NORTH, dataset: 'expenses', from: '2026-11-01', to: '2026-11-30' };
    const first = (await call(owner, 'get_data', month)).data;
    expect(first).toMatchObject({ rowCount: 205, offset: 0, nextOffset: 200 });
    expect(first.rows).toHaveLength(200);
    const second = (await call(owner, 'get_data', { ...month, offset: first.nextOffset })).data;
    expect(second).toMatchObject({ rowCount: 205, offset: 200, nextOffset: null });
    expect(new Set([...first.rows, ...second.rows].map((row) => row.comment)).size).toBe(205);
    expect((await call(owner, 'get_data', { ...month, offset: 500 })).data).toMatchObject({ rows: [], nextOffset: null });
  });

  it('explain a bad period and hide the details of a failure', async () => {
    const bad = await call(owner, 'get_data', { club: NORTH, dataset: 'summary', from: '2026-02-31' });
    expect(bad).toMatchObject({ failed: true, text: 'Dates must be real YYYY-MM-DD dates.' });
    expect((await call(owner, 'get_data', { club: NORTH, dataset: 'summary', from: '2024-01-01' })).text).toMatch(/longer than 366 days/);
    await fake.query('alter table public.new_debts rename to new_debts_gone');
    try {
      const failed = await call(owner, 'get_data', { club: NORTH, dataset: 'debts' });
      expect(failed).toMatchObject({ failed: true, text: 'The data could not be loaded. Try again.' });
    } finally {
      await fake.query('alter table public.new_debts_gone rename to new_debts');
    }
  });

  it("get_money_now gives Reports' own figures", async () => {
    const period = { from: '2026-12-01', to: '2026-12-31' };
    const [{ report, ledgers }, reads] = await Promise.all([
      loadMoneyReport(app, NORTH, period, { dollarAmounts: true, collectedPaid: true, debtsWritten: true }),
      readMoneyWhereabouts(app, NORTH, { period, businessToday: TODAY, reserve: true }),
    ]);
    const reports = buildPeriodMoneyWhereabouts({
      period, businessToday: TODAY, periodMethods: report.paymentMethods, periodCollectedMoves: ledgers.collectedMoves,
      tillBalance: reads.tillBalance, barTillOnDay: reads.barTillOnBalanceDay, barCollectedOnDay: reads.barCollectedOnBalanceDay,
    });
    const { data } = await call(owner, 'get_money_now', { club: NORTH });
    expect(data.gameClub.withAdmin).toEqual({ cash: reports.tillByMethod.cash, terminal: reports.tillByMethod.terminal, card: reports.tillByMethod.card, playstation: reports.tillByMethod.playstation, total: reports.tillByMethod.total });
    expect(data.gameClub.withAdmin.cash).toBe(1_000_000 - 120_000 - 160_000 - 30_000 - 400_000);
    expect(data.gameClub.collected).toMatchObject({ cash: 400_000, total: reports.collected });
    expect(data.reserveSums).toBe(reads.reserveSums);
    expect(data.dollars).toBe(report.usd);
    // This club's bar has sold nothing: unknown, not zero.
    expect(reads.barMoneyNow).toBeNull();
    expect(data).toMatchObject({ bar: null, unavailable: ['bar'] });
    expect(barMoneyNowFigures({ till: 1, collected: 2, shortfall: 0 })?.total).toBe(3);
    // Only an owner is told of the reserve.
    expect((await call(uneven, 'get_money_now', { club: NORTH })).data).not.toHaveProperty('reserveSums');
  });
});

describe('bar purchases', () => {
  const tellGroup = vi.fn();
  let server: ReturnType<typeof endpoint>;
  beforeEach(async () => {
    server = endpoint({ tellGroup });
    tellGroup.mockReset();
    await fake.query('delete from public.stock_purchases');
    await fake.query('update public.products set current_stock = 0, cost_price = 8000 where id = $1', [COLA]);
    for (const user of [owner, buyer]) await turn(user, true);
  });

  /** As the switch in Settings → Connected apps: the person's own app session, for a connected app. */
  const turn = (user: Person, allowed: boolean) => {
    fake.agentToken(user, user.agent);
    return fake.asUser(user, (tx: { query: (sql: string, params: unknown[]) => Promise<unknown> }) => tx.query('select public.set_agent_purchase_access($1, $2)', [user.agent ?? defaultAgent, allowed]));
  };

  interface Preview { date: string; lines: Record<string, unknown>[]; total: number; paidFrom: string; canPay: Record<string, number | null>; problems: string[]; warnings: string[]; saveId?: string }
  const bought = (product: string, quantity: number, unitCost: number) => ({ product, quantity, unitCost });
  const items = [bought('fanta uz', 10, 7000.5), bought(COLA, 24, 8500)];
  const preview = async (args: Record<string, unknown>, user: Person = owner): Promise<Preview> => {
    const { failed, text, data } = await call(user, 'preview_bar_purchase', { club: SOUTH, ...args }, server);
    expect(failed, text).toBe(false);
    return data;
  };
  /** A preview's saveId for these arguments, also where a preview gives none: what the save itself refuses is tested with it. */
  const saveIdOf = (args: Record<string, unknown>, user: Person = owner) => {
    const { club, date, paidFrom, items: asked } = { club: SOUTH, date: TODAY, paidFrom: 'till', items, ...args } as { club: string; date: string; paidFrom: PreviewedPurchase['paidFrom']; items: typeof items };
    return signPreview({
      userId: user.id, clientId: user.agent ?? defaultAgent, clubId: club, date, paidFrom,
      lines: asked.map(({ product, quantity, unitCost }) => ({ productId: product === 'fanta uz' ? FANTA : product, quantity, unitCost })),
    });
  };
  const record = (args: Record<string, unknown>, user: Person = owner) => call(user, 'record_bar_purchase', { club: SOUTH, date: TODAY, paidFrom: 'till', items, saveId: saveIdOf(args, user), ...args }, server);
  const saved = async () => ((await fake.query('select id, product_id, quantity::int as quantity, cost_price::float as cost, payment_method, sale_price, comment, created_by, paid_from_collected, date::text as date from public.stock_purchases order by cost')) as unknown as { rows: Record<string, unknown>[] }).rows;
  /** The refusal's text, when nothing was saved and the group was not told. */
  const refusal = async (args: Record<string, unknown>, user: Person = owner) => {
    const before = await saved();
    const { failed, text } = await record(args, user);
    expect(failed, text).toBe(true);
    expect(await saved()).toEqual(before);
    expect(tellGroup).not.toHaveBeenCalled();
    return text;
  };

  it('are offered with Stock Purchase as owner or admin in some club, and refused in a club without it', async () => {
    const names = async (user: { id: string; email: string }) => (await tools(user)).map((tool) => tool.name);
    expect(await names(buyer)).toEqual(['get_data', 'preview_bar_purchase', 'record_bar_purchase']);
    for (const user of [uneven, northOnly, northAssistant]) expect(await names(user)).not.toContain('record_bar_purchase');
    const why = 'This account may not record purchases in Pixel, North Street 1: it needs the owner or admin role and the Stock Purchase page there.';
    expect((await call(buyer, 'preview_bar_purchase', { club: NORTH, items }, server)).text).toBe(why);
    expect(await refusal({ club: NORTH }, buyer)).toBe(why);
    await fake.query("update public.club_memberships set role = 'viewer' where club_id = $1 and user_id = $2", [SOUTH, buyer.id]);
    try {
      expect(await names(buyer)).toEqual(['get_data']);
    } finally {
      await fake.query("update public.club_memberships set role = 'admin' where club_id = $1 and user_id = $2", [SOUTH, buyer.id]);
    }
  });

  it('are previewed with the lines, the total, what can pay and a saveId, saving nothing', async () => {
    const answer = await preview({ items: [bought('  КОКА-КОЛА   0,5 ', 24, 8500), bought('Fanta Uz', 10, 7000.5)] });
    expect(answer).toMatchObject({
      club: { id: SOUTH }, businessDate: TODAY, date: TODAY, total: 274_005, paidFrom: 'till', canPay: { till: TILL, collected: 0 }, problems: [], warnings: [],
      lines: [
        { line: 1, productId: COLA, product: 'Coca-Cola 0.5', unit: 'pcs', quantity: 24, unitCost: 8500, lineTotal: 204_000, averageCost: 8000, currentStock: 0 },
        { line: 2, productId: FANTA, product: 'Fanta', quantity: 10, unitCost: 7000.5, lineTotal: 70_005, averageCost: 7000.5 },
      ],
    });
    expect(answer.saveId).toMatch(/^[0-9a-f-]{36}\.\d{10}\.[\w-]{43}$/);
    expect(await saved()).toEqual([]);
    expect(tellGroup).not.toHaveBeenCalled();
    // Someone who does not collect is not told what was collected.
    expect((await preview({ items }, buyer)).canPay).toEqual({ till: TILL });
  });

  it('never guess a product: only one exact name counts, otherwise the candidates are named', async () => {
    const answer = await preview({ items: [bought('coca-cola', 1, 8000), bought('Фанта', 1, 7000), bought('Bicycle', 1, 1), bought('Old Cola', 1, 5000), bought(NORTH_COLA, 1, 8000), bought(COLA, 1, 8000)] });
    expect(answer.saveId).toBeUndefined();
    expect(answer.lines.map((line) => line.line)).toEqual([6]);
    const [several, twice, none, archived, foreign] = answer.problems;
    expect(answer.problems).toHaveLength(5);
    expect(several).toMatch(/^Line 1: No product is called exactly "coca-cola"/);
    for (const candidate of [COLA, LIGHT]) expect(several).toContain(candidate);
    expect(twice).toMatch(/^Line 2: Several products are called "Фанта"/);
    for (const candidate of [FANTA, LIME]) expect(twice).toContain(candidate);
    expect(none).toMatch(/^Line 3: "Bicycle" is not in this club's bar catalogue/);
    expect(archived).not.toContain(OLD);
    expect(foreign).toMatch(/^Line 5: .* is not in this club's bar catalogue/);
    expect(await refusal({ items: [bought(COLA, 1, 8000), bought('coca-cola', 1, 8000)] })).toMatch(/^Line 2: No product is called exactly .* Nothing was saved by this call\.$/);
  });

  it('say what stops the save: too little money, collected money the member may not use, no cash, a wrong date', async () => {
    const tooMuch = [bought(COLA, 100, 8000), bought(FANTA, 100, 7000)];
    const short = await preview({ items: tooMuch });
    expect(short.saveId).toBeUndefined();
    expect(short.problems).toEqual([expect.stringMatching(/bar till does not hold this much.*closing stock.*or pay from collected bar money\. The total is 1 500 000 UZS, it can pay 1 000 000 UZS\.$/)]);
    expect((await preview({ items: tooMuch }, buyer)).problems[0]).not.toContain('collected');
    expect((await preview({ items, paidFrom: 'collected' })).problems).toEqual([expect.stringMatching(/^Collected bar money cannot pay/)]);
    expect((await preview({ items, paidFrom: 'collected' }, buyer)).problems[0]).toMatch(/may not pay from collected/);
    for (const [date, why] of [['2026-12-30', /current business date, 2026-12-29/], ['2026-02-31', /real YYYY-MM-DD/]] as const) {
      expect((await call(owner, 'preview_bar_purchase', { club: SOUTH, items, date }, server)).text).toMatch(why);
      expect(await refusal({ date })).toMatch(why);
    }
    await fake.query("update public.clubs set enabled_payment_methods = '{card}' where id = $1", [SOUTH]);
    try {
      expect((await preview({ items })).problems).toEqual([expect.stringMatching(/cash is not enabled/)]);
      expect(await refusal({})).toMatch(/cash is not enabled/);
    } finally {
      await fake.query("update public.clubs set enabled_payment_methods = '{cash,terminal,card}' where id = $1", [SOUTH]);
    }
  });

  it('say in the preview that a day is closed, by the rule the save has, and give no saveId', async () => {
    const count = (date: string) => fake.query(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ($1, $2, $3, 0, 0, 0, 0, 1, 0, 0, 0, 0)`, [SOUTH, date, COLA]);
    const closed = [expect.stringMatching(/^Line 2 \(Coca-Cola 0\.5\): its stock count is already saved for/)];
    try {
      await count('2026-12-27');
      for (const date of ['2026-12-26', '2026-12-27']) {
        const answer = await preview({ items, date });
        expect(answer.problems, date).toEqual(closed);
        expect(answer.saveId).toBeUndefined();
        expect(await refusal({ date })).toMatch(/^Line 2 \(Coca-Cola 0\.5\): its stock count is already saved/);
      }
      expect((await preview({ items, date: '2026-12-28' })).problems).toEqual([]);
      // The open day's own count closes nothing.
      await count(TODAY);
      expect((await preview({ items })).problems).toEqual([]);
      // Who may not see stock counts is told that a closed day would only show when saving.
      const unread = await preview({ items, date: '2026-12-26' }, buyer);
      expect(unread).toMatchObject({ problems: [], warnings: [expect.stringMatching(/cannot see saved stock counts/)] });
      expect((await preview({ items }, buyer)).warnings).toEqual([]);
    } finally {
      await fake.query("delete from public.daily_stock_counts where club_id = $1 and product_id = $2", [SOUTH, COLA]);
    }
  });

  it('say that the owner closed the month, in the preview and when saving, and save nothing (278)', async () => {
    await fake.query(`insert into public.month_closes (club_id, month, closed_by) values ($1, '2026-11-01', $2)`, [SOUTH, owner.id]);
    try {
      const date = '2026-11-20';
      for (const member of [owner, buyer]) {
        const answer = await preview({ items, date }, member);
        expect(answer.problems).toContainEqual(expect.stringMatching(/^The owner closed the month 2026-11: /));
        expect(answer.saveId).toBeUndefined();
      }
      expect(await refusal({ date })).toMatch(/^The owner closed the month 2026-11: .* Nothing was saved by this call\.$/);
    } finally {
      await fake.query('delete from public.month_closes');
    }
  });

  it('refuse fractions, zero, nothing at all and more than 40 products', async () => {
    for (const wrong of [[bought(COLA, 1.5, 8000)], [bought(COLA, 0, 8000)], [bought(COLA, 1, 0)], [], Array.from({ length: 41 }, () => bought(COLA, 1, 1))]) {
      expect((await call(owner, 'preview_bar_purchase', { club: SOUTH, items: wrong }, server)).failed).toBe(true);
      await refusal({ items: wrong });
    }
  });

  it('warn of an unusual price and of a purchase already recorded that day', async () => {
    expect((await preview({ items: [bought(COLA, 1, 204_000), bought(LIGHT, 1, 9_999)] })).warnings).toEqual([expect.stringMatching(/^Line 1: Coca-Cola 0\.5 costs 204 000 UZS a unit, more than 30% away from its average cost of 8 000 UZS/)]);
    expect((await record({})).failed).toBe(false);
    const again = await preview({ items: [bought(COLA, 24, 8500), bought(FANTA, 11, 7000.5)] });
    expect(again.warnings).toEqual([expect.stringMatching(/^Line 1: the same quantity of Coca-Cola 0\.5 at the same cost is already recorded for 2026-12-29/)]);
    expect(again.saveId).toBeDefined();
    expect((await preview({ items: [bought(COLA, 24, 8500)], date: '2026-12-28' })).warnings).toEqual([]);
  });

  it('are saved whole as the member, in cash, without a sale price, and the group is told once', async () => {
    const { failed, text, data } = await record({ comment: 'Поставка' }, buyer);
    expect(failed, text).toBe(false);
    const common = { payment_method: 'cash', sale_price: null, comment: 'Поставка', created_by: buyer.id, paid_from_collected: false, date: TODAY };
    expect(await saved()).toEqual([
      { id: data.lines[0].id, product_id: FANTA, quantity: 10, cost: 7000.5, ...common },
      { id: data.lines[1].id, product_id: COLA, quantity: 24, cost: 8500, ...common },
    ]);
    expect(data).toMatchObject({ club: { id: SOUTH }, saved: true, total: 274_005, paidFrom: 'till', lines: [{ line: 1, product: 'Fanta', unit: 'pcs', lineTotal: 70_005 }, { line: 2, product: 'Coca-Cola 0.5' }] });
    expect(tellGroup.mock.calls).toEqual([[SOUTH]]);
  });

  it('are saved once for a saveId, named as in the preview or by id', async () => {
    const { saveId, date, paidFrom } = await preview({ items });
    const first = await record({ saveId, date, paidFrom });
    expect(first.failed, first.text).toBe(false);
    const byId = [bought(FANTA, 10, 7000.5), bought('Coca-Cola 0.5', 24, 8500)];
    expect((await record({ saveId, items: byId })).data.lines).toEqual(first.data.lines);
    expect(await saved()).toHaveLength(2);
    // Part of it deleted since: never saved again by a late retry.
    await fake.query('delete from public.stock_purchases where id = $1', [first.data.lines[0].id]);
    tellGroup.mockClear();
    expect(await refusal({ saveId })).toMatch(/saveId was already used for a different purchase, or part of it was deleted since.*Nothing was saved by this call\.$/);
  });

  it('are saved only as previewed: any other line, date, source, club, person, app or a made-up saveId is refused', async () => {
    const { saveId } = await preview({ items });
    const why = /^Nothing was saved by this call\. This saveId is not of a preview of exactly this purchase.*check on the Stock Purchase page.*make a new preview and show it to the person\.$/;
    const [first, second] = items;
    for (const other of [
      { items: [{ ...first, quantity: 11 }, second] }, { items: [first, { ...second, unitCost: 8501 }] }, { items: [first, { ...second, product: LIGHT }] },
      { items: [second, first] }, { items: [first] }, { items: [...items, first] }, { date: '2026-12-28' }, { paidFrom: 'collected' },
      { club: NORTH, items: [bought(NORTH_COLA, 24, 8500)] },
    ]) expect(await refusal({ saveId, ...other }), JSON.stringify(other)).toMatch(why);
    expect(await refusal({ saveId }, buyer)).toMatch(why);
    const otherApp = { ...owner, agent: id(200) };
    await turn(otherApp, true);
    expect(await refusal({ saveId }, otherApp)).toMatch(why);
    for (const forged of [crypto.randomUUID(), '', 'yes', saveId!.replace(/.$/, ''), saveId!.replace(/\.\d+\./, '.9999999999.')]) expect(await refusal({ saveId: forged })).toMatch(why);
    expect((await record({ saveId })).failed).toBe(false);
  });

  it('are not saved an hour after the preview, and a purchase saved in time is not saved again', async () => {
    const { saveId } = await preview({ items });
    expect((await record({ saveId })).failed).toBe(false);
    tellGroup.mockClear();
    const now = Date.now();
    vi.setSystemTime(now + 3_601_000);
    try {
      expect(await refusal({ saveId })).toMatch(/^Nothing was saved by this call\. This saveId is more than one hour old\. First check on the Stock Purchase page.*already recorded.*Only if it is not there, make a new preview/);
      expect((await preview({ items })).warnings).toHaveLength(2);
    } finally {
      vi.setSystemTime(now);
    }
  });

  it('are off for an app until the person turns it on for it, previews included in saying so', async () => {
    const off = /Recording bar purchases is turned off for this app\. Only the person can turn it on: in Game Club Finance, Settings → Connected apps/;
    const { saveId } = await preview({ items });
    const otherApp = { ...owner, agent: id(201) };
    const asked = await preview({ items }, otherApp);
    expect(asked).toMatchObject({ total: 274_005, problems: [expect.stringMatching(off)] });
    expect(asked.saveId).toBeUndefined();
    expect(await refusal({}, otherApp)).toMatch(off);

    await turn(owner, false);
    expect((await preview({ items })).saveId).toBeUndefined();
    expect(await refusal({ saveId })).toMatch(/turned off for this app.*Nothing was saved by this call\.$/);
    await turn(owner, true);
    expect((await record({ saveId })).failed).toBe(false);
  });

  it('are off again once the app was disconnected and connected anew', async () => {
    const { saveId } = await preview({ items });
    await fake.asUser(owner, (tx: { query: (sql: string) => Promise<unknown> }) => tx.query('select public.disconnect_my_agents()'));
    expect(await refusal({ saveId })).toMatch(/turned off for this app/);
  });

  describe('of ingredients', () => {
    const SUGAR = id(56);
    const MILK = id(57);
    const COFFEE = id(58);
    const priced = (product: string, quantity: number, totalPaid: number) => ({ product, quantity, totalPaid });
    beforeAll(() => fake.query(`insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, is_active, tracks_inventory, is_ingredient, unit) values
      ($1, $4, 'Sugar', 0, 12, 0, true, true, true, 'g'), ($2, $4, 'Milk', 0, 0, 0, true, true, true, 'ml'), ($3, $4, 'Coffee', 8000, 0, 0, true, false, false, 'pcs')`, [SUGAR, MILK, COFFEE, SOUTH]));
    beforeEach(() => fake.query('update public.products set current_stock = 0, cost_price = case id when $1 then 12 else 0 end where id in ($1, $2)', [SUGAR, MILK]));
    afterAll(async () => {
      await fake.query('delete from public.stock_purchases');
      // Products are never deleted, only archived.
      await fake.query('update public.products set current_stock = 0, is_active = false, is_deleted = true where id in ($1, $2, $3)', [SUGAR, MILK, COFFEE]);
    });
    const recordedCosts = async () => ((await fake.query('select product_id, quantity::int as quantity, cost_price::text as cost from public.stock_purchases order by quantity')) as unknown as { rows: Record<string, unknown>[] }).rows;

    it('are bought for a total in g and ml, and what is recorded is what the preview showed', async () => {
      const asked = [priced('Sugar', 5000, 62_500), priced(MILK, 999, 12_500), bought(COLA, 2, 8000)];
      const { saveId, ...answer } = await preview({ items: asked });
      expect(answer).toMatchObject({
        problems: [], warnings: [], total: 91_000,
        lines: [
          { line: 1, productId: SUGAR, unit: 'g', quantity: 5000, unitCost: 12.5, lineTotal: 62_500, averageCost: 12 },
          { line: 2, productId: MILK, unit: 'ml', quantity: 999, unitCost: 12.5125125125, lineTotal: 12_500, averageCost: 0 },
          { line: 3, productId: COLA, unit: 'pcs', quantity: 2, unitCost: 8000, lineTotal: 16_000 },
        ],
      });
      const first = await record({ saveId, items: asked });
      expect(first.failed, first.text).toBe(false);
      expect(first.data).toMatchObject({ total: 91_000, lines: [{ unit: 'g', unitCost: 12.5 }, { unit: 'ml', unitCost: 12.5125125125 }, { unit: 'pcs' }] });
      const rows = [{ product_id: COLA, quantity: 2, cost: 8000 }, { product_id: MILK, quantity: 999, cost: 12.5125125125 }, { product_id: SUGAR, quantity: 5000, cost: 12.5 }];
      expect((await recordedCosts()).map((row) => ({ ...row, cost: Number(row.cost) }))).toEqual(rows);
      // Again, by the total or by the unit cost the preview gave: the same purchase, once.
      for (const again of [asked, answer.lines.map((line) => bought(line.productId as string, line.quantity as number, line.unitCost as number))]) {
        expect((await record({ saveId, items: again })).data.lines).toEqual(first.data.lines);
      }
      expect(await recordedCosts()).toHaveLength(3);
    });

    it('are refused with another total than the preview had', async () => {
      const { saveId } = await preview({ items: [priced(SUGAR, 1000, 12_500)] });
      for (const other of [priced(SUGAR, 1000, 12_501), priced(SUGAR, 1001, 12_500), bought(SUGAR, 1000, 12_500)]) {
        expect(await refusal({ saveId, items: [other] })).toMatch(/not of a preview of exactly this purchase/);
      }
    });

    it('can be bought by the cost of one gram, and a till that holds exactly the total pays it', async () => {
      expect((await preview({ items: [bought(SUGAR, 1000, 12.5)] })).lines).toEqual([expect.objectContaining({ unit: 'g', unitCost: 12.5, lineTotal: 12_500 })]);
      const all = [priced(MILK, 999, TILL)];
      const { saveId, problems } = await preview({ items: all });
      expect(problems).toEqual([]);
      const { failed, text } = await record({ saveId, items: all });
      expect(failed, text).toBe(false);
    });

    it('take exactly one price a line, and pieces only the unit cost', async () => {
      const both = { product: SUGAR, quantity: 1000, unitCost: 12.5, totalPaid: 12_500 };
      const neither = { product: SUGAR, quantity: 1000 };
      for (const [wrong, why] of [[both, /^Line 2: send exactly one of unitCost and totalPaid, not both\./], [neither, /^Line 2: send exactly one of unitCost and totalPaid, neither was sent\./]] as const) {
        const asked = await call(owner, 'preview_bar_purchase', { club: SOUTH, items: [items[0], wrong] }, server);
        expect(asked.failed).toBe(true);
        expect(asked.text).toMatch(why);
        const text = await refusal({ items: [items[0], wrong], saveId: saveIdOf({}) });
        expect(text).toMatch(why);
        expect(text).toMatch(/Nothing was saved by this call\.$/);
      }
      const pieces = [priced(COLA, 24, 204_000)];
      const answer = await preview({ items: pieces });
      expect(answer).toMatchObject({ lines: [], problems: [expect.stringMatching(/^Line 1: Coca-Cola 0\.5 is counted in pieces, so send unitCost/)] });
      expect(answer.saveId).toBeUndefined();
      expect(await refusal({ items: pieces, saveId: saveIdOf({}) })).toMatch(/is counted in pieces/);
      for (const totalPaid of [0, -1, 12_500.5]) await refusal({ items: [{ product: SUGAR, quantity: 1000, totalPaid }], saveId: saveIdOf({}) });
    });

    it('are warned about per gram, and only for the same money', async () => {
      // 5 kg typed as 5.
      expect((await preview({ items: [priced(SUGAR, 5, 62_500)] })).warnings).toEqual(['Line 1: Sugar costs 12 500 UZS per g, more than 30% away from its average cost of 12 UZS. Check the price and that the quantity is in g, not kilograms or packs.']);
      const asked = [priced(SUGAR, 5000, 62_500)];
      const { saveId } = await preview({ items: asked });
      expect((await record({ saveId, items: asked })).failed).toBe(false);
      expect((await preview({ items: asked })).warnings).toEqual([expect.stringMatching(/^Line 1: the same quantity of Sugar at the same cost is already recorded/)]);
      expect((await preview({ items: [priced(SUGAR, 5000, 62_520)] })).warnings).toEqual([]);
    });

    it('are named with their unit, and what is made of them cannot be bought', async () => {
      const { problems } = await preview({ items: [bought('sug', 1, 12)] });
      expect(problems).toEqual([expect.stringContaining(`Sugar (${SUGAR}, counted in g)`)]);
      for (const coffee of ['coffee', COFFEE]) {
        const answer = await preview({ items: [bought(coffee, 1, 1800)] });
        expect(answer.saveId).toBeUndefined();
        expect(answer.problems).toEqual([expect.stringMatching(/^Line 1: Coffee is made to order: it has no stock and cannot be bought/)]);
        expect(await refusal({ items: [bought(coffee, 1, 1800)] })).toMatch(/^Line 1: Coffee is made to order/);
      }
    });
  });

  it('are saved even when the group cannot be told', async () => {
    tellGroup.mockImplementation(() => { throw new Error('outside a request'); });
    expect((await record({})).failed).toBe(false);
    expect(await saved()).toHaveLength(2);
  });

  it("explain the database's refusals", async () => {
    expect(await refusal({ items: [bought(COLA, 100, 8000), bought(FANTA, 100, 7000)] })).toMatch(/^The bar till does not hold this much.*Nothing was saved by this call\.$/);
    expect(await refusal({ paidFrom: 'collected' })).toMatch(/^Collected bar money cannot pay/);
    expect(await refusal({ paidFrom: 'collected' }, buyer)).toMatch(/may not pay from collected/);
    await fake.query(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ($1, '2026-12-27', $2, 0, 0, 0, 0, 1, 0, 0, 0, 0)`, [SOUTH, COLA]);
    try {
      expect(await refusal({ date: '2026-12-26' })).toMatch(/^Line 2 \(Coca-Cola 0\.5\): its stock count is already saved for 2026-12-26 or a later day/);
    } finally {
      await fake.query("delete from public.daily_stock_counts where club_id = $1 and date = '2026-12-27'", [SOUTH]);
    }
  });

  it('say that a refusal known to save nothing did, and that an unknown failure may have saved', async () => {
    const { createAgentClient } = await import('@/lib/supabase/agent');
    const answering = (reply: () => unknown) => endpoint({
      tellGroup,
      clientFor: (token) => {
        const db = createAgentClient(token);
        const { rpc } = db;
        db.rpc = ((...args: Parameters<typeof rpc>) => (args[0] === 'record_stock_purchases' ? reply() : rpc.apply(db, args))) as typeof rpc;
        return db;
      },
    });
    const told = async (reply: () => unknown) => {
      const { failed, text } = await call(owner, 'record_bar_purchase', { club: SOUTH, date: TODAY, paidFrom: 'till', items, saveId: saveIdOf({}) }, answering(reply));
      expect(failed).toBe(true);
      return text;
    };
    const error = (code: string, message: string, details: string | null = null, hint: string | null = null) => async () => ({ data: null, error: { code, message, details, hint } });
    // Turned off between this server's check and the database's own.
    expect(await told(error('42501', 'The person has not allowed this app to record bar purchases.', null, 'AGENT_PURCHASES_OFF'))).toMatch(/^Recording bar purchases is turned off for this app\..*Nothing was saved by this call\.$/);
    expect(await told(error('42501', 'Not authorized to record purchases for this club.'))).toBe('This account may not record purchases in this club. Nothing was saved by this call.');
    expect(await told(error('22008', 'Purchase date cannot be in the future.'))).toMatch(/after the club's current business date\. Nothing was saved/);
    expect(await told(error('23503', 'Active inventory product does not exist for this club.', '{"line": 1, "detail": null}'))).toBe('Line 1 (Fanta) is no longer an active product of this club. Nothing was saved by this call.');
    expect(await told(error('23514', 'Only a cash purchase', '{"line": 2, "detail": null}'))).toMatch(/^Line 2 \(Coca-Cola 0\.5\) was refused as invalid/);
    for (const code of ['PGRST202', '25006']) expect(await told(error(code, 'no'))).toMatch(/not set up yet.*Nothing was saved/);
    for (const reply of [error('', 'TypeError: fetch failed'), error('57014', 'canceling statement due to statement timeout'), async () => ({ data: null, error: null }), async () => { throw new Error('socket'); }]) {
      const text = await told(reply);
      expect(text).toMatch(/not known whether the purchase was saved.*same saveId/);
      expect(text).not.toMatch(/Nothing was saved/);
    }
    expect(tellGroup).not.toHaveBeenCalled();
  });
});

describe("an agent's token outside the MCP server", () => {
  it('reads and writes nothing in the database', async () => {
    const direct = createClient(fake.url, anonKey, { ...options, global: { headers: { Authorization: `Bearer ${fake.agentToken(owner)}` } } });
    for (const { data, error } of [await direct.from('expenses').select('id'), await direct.rpc('get_dashboard_bootstrap'), await direct.from('clubs').update({ name: 'Taken' }).eq('id', NORTH).select('id')]) {
      expect(data).toBeNull();
      expect(error?.code).toBe('42501');
    }
  });

  it('writes nothing even with the secret, but for the one RPC of bar purchases', async () => {
    const { createAgentClient } = await import('@/lib/supabase/agent');
    const agent = createAgentClient(fake.agentToken(owner));
    expect((await agent.from('clubs').select('id')).data).toHaveLength(3);
    expect((await agent.from('clubs').update({ name: 'Taken' }).eq('id', NORTH)).error?.message).toMatch(/read-only transaction/);
    expect((await agent.rpc('create_club_with_owner', { p_name: 'Mine', p_address: null })).error?.message).toMatch(/read-only transaction/);
    expect((await agent.rpc('record_stock_purchase', { p_request_id: id(90), p_club_id: SOUTH, p_date: TODAY, p_product_id: COLA, p_quantity: 1, p_cost_price: 1, p_sale_price: null, p_payment_method: 'cash', p_comment: null, p_paid_from_collected: false })).error?.message).toMatch(/read-only transaction/);
    expect((await agent.from('stock_purchases').insert({ club_id: SOUTH, date: TODAY, product_id: COLA, quantity: 1, cost_price: 1 })).error?.message).toMatch(/read-only transaction/);
  });
});
