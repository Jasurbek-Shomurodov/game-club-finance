import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), from: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
// The quota table is read with the service client; members never read it directly.
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from, rpc: vi.fn() }) }));

const CLUB_ID = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const url = (context: unknown = { clubId: CLUB_ID, locale: 'en' }) => new Request(
  `https://example.test/api/assistant/usage?context=${encodeURIComponent(JSON.stringify(context))}`,
);

function mockMember(membership: unknown, user: unknown = { id: 'user-1' }) {
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: membership, error: null }) };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) }, from: () => query });
}

function mockUsageRows(rows: unknown[]) {
  const query = { select: vi.fn(), eq: vi.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockResolvedValue({ data: rows, error: null });
  mocks.from.mockReturnValue(query);
}

const owner = { role: 'owner', feature_access: null, clubs: null };

async function loadRoute() {
  vi.resetModules();
  return (await import('./route')).GET;
}

describe('GET /api/assistant/usage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
  });

  it('requires a signed-in member with assistant access', async () => {
    const GET = await loadRoute();
    mockMember(owner, null);
    expect((await GET(url())).status).toBe(401);
    mockMember({ role: 'admin', feature_access: ['dashboard'], clubs: null });
    expect((await GET(url())).status).toBe(403);
    mockMember(owner);
    expect((await GET(url({ clubId: 'nope', locale: 'en' }))).status).toBe(400);
  });

  it('summarises today\'s free Gemini requests', async () => {
    const GET = await loadRoute();
    mockMember(owner);
    mockUsageRows([{ model: 'gemini-3.8-flash', requests: 5, exhausted: false }]);

    const { quota } = await (await GET(url())).json();

    expect(quota.currentModel).toMatchObject({ model: 'gemini-3.8-flash', remaining: 15 });
  });

  it('counts Claude against the daily cap and stops at the limit', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('ASSISTANT_DAILY_REQUEST_LIMIT', '10');
    const GET = await loadRoute();
    mockMember(owner);
    mockUsageRows([{ model: 'claude-opus-5-5', requests: 4, exhausted: false }]);
    expect((await (await GET(url())).json()).quota.currentModel).toMatchObject({ limit: 10, remaining: 6 });

    mockUsageRows([{ model: 'claude-opus-5-5', requests: 10, exhausted: false }]);
    expect((await (await GET(url())).json()).quota.currentModel).toBeNull();
  });

  it('returns no quota for Claude when the cap is off', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('ASSISTANT_DAILY_REQUEST_LIMIT', '0');
    const GET = await loadRoute();
    mockMember(owner);
    expect(await (await GET(url())).json()).toMatchObject({ quota: null });
  });

  it('returns no quota without a model key', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    const GET = await loadRoute();
    mockMember(owner);
    const response = await GET(url());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ quota: null });
  });
});
