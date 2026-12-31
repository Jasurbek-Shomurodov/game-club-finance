import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sendClubNotice: vi.fn(async () => true),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/telegram/entryChangeNotification', () => ({ sendClubNotice: mocks.sendClubNotice }));
vi.mock('@/lib/telegram/actorName', () => ({ actorName: async () => 'Owner Name' }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));

import { POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const PRODUCT = '40c05af5-5a59-45ae-a891-19a18228a721';
const RECORDED_AT = '2026-12-12T10:00:00.123+00:00';
const SAVED = { adjustment_quantity: -3, adjustment_reason: 'expired', adjustment_recorded_at: RECORDED_AT, cost_price: 5000, products: { name: 'Cola' } };

function mockSupabase({ user = { id: 'u1' } as unknown, role = 'owner', count = SAVED as Record<string, unknown> | null, ingredients = [] as unknown[] } = {}) {
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.order = () => builder;
    builder.range = () => Promise.resolve({ data: ingredients, error: null });
    builder.maybeSingle = () => Promise.resolve(table === 'club_memberships'
      ? { data: role ? { role, feature_access: null } : null, error: null }
      : { data: count, error: null });
    return builder;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, from });
}

const post = async (body: unknown) => {
  const response = await POST(new Request('https://example.test/api/stock-write-offs', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
};

const request = { clubId: CLUB, productId: PRODUCT, date: '2026-12-12' };

beforeEach(() => vi.clearAllMocks());

describe('POST /api/stock-write-offs', () => {
  it('checks the caller and the request', async () => {
    mockSupabase({ user: null });
    expect((await post(request)).status).toBe(401);
    mockSupabase();
    expect((await post({ ...request, date: '12.12.2026' })).status).toBe(400);
    mockSupabase({ role: 'viewer' });
    expect((await post(request)).status).toBe(403);
    mockSupabase({ count: null });
    expect((await post(request)).status).toBe(404);
    expect(mocks.sendClubNotice).not.toHaveBeenCalled();
  });

  it('announces an ingredient in what it is counted in (263)', async () => {
    mockSupabase({ ingredients: [{ id: PRODUCT, unit: 'g' }] });
    await post(request);
    expect(mocks.sendClubNotice).toHaveBeenCalledWith(CLUB, expect.stringContaining('3 г'), expect.anything());
  });

  it('announces a saved write-off from the saved count', async () => {
    mockSupabase();
    const response = await post({ ...request, before: { quantity: 0, reason: '', recordedAt: null } });
    expect(await response.json()).toEqual({ notified: true });
    expect(mocks.sendClubNotice).toHaveBeenCalledTimes(1);
    expect(mocks.sendClubNotice).toHaveBeenCalledWith(CLUB, expect.stringContaining('Cola'), { productId: PRODUCT, date: '2026-12-12' });
  });

  it('announces nothing when the save left the write-off as it was (WO-R24)', async () => {
    mockSupabase();
    const response = await post({ ...request, before: { quantity: -3, reason: 'expired', recordedAt: RECORDED_AT } });
    expect(await response.json()).toEqual({ notified: false });
    expect(mocks.sendClubNotice).not.toHaveBeenCalled();
  });

  it('still announces when the page could not read the count before saving', async () => {
    mockSupabase();
    expect(await (await post(request)).json()).toEqual({ notified: true });
    expect(mocks.sendClubNotice).toHaveBeenCalledTimes(1);
  });

  it('leaves corrections to the activity notices', async () => {
    mockSupabase({ count: { ...SAVED, adjustment_quantity: 2, adjustment_reason: 'correction' } });
    expect(await (await post(request)).json()).toEqual({ notified: false });
    expect(mocks.sendClubNotice).not.toHaveBeenCalled();
  });
});
