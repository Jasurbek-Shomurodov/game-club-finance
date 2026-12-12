import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  revalidateTag: vi.fn(),
  fetchPublicBrand: vi.fn(),
  after: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/publicShowcase', () => ({ PUBLIC_SHOWCASE_TAG: 'public-showcase', fetchPublicBrand: mocks.fetchPublicBrand }));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock('next/server', () => ({ after: mocks.after }));

import { POST } from './route';

interface Membership { club_id: string; role: string }

/** Signs in with these memberships; `showcaseClubs` are the clubs whose feature check says yes. */
function signIn(
  user: object | null,
  memberships: Membership[] = [{ club_id: 'c1', role: 'owner' }],
  showcaseClubs: string[] = [],
  failures: { memberships?: boolean; rpc?: boolean } = {},
) {
  const rpc = vi.fn((_name: string, args: { p_club_id: string }) => Promise.resolve(failures.rpc
    ? { data: null, error: { message: 'boom' } }
    : { data: showcaseClubs.includes(args.p_club_id), error: null }));
  const eq = vi.fn(() => Promise.resolve(failures.memberships
    ? { data: null, error: { message: 'boom' } }
    : { data: memberships, error: null }));
  mocks.createClient.mockResolvedValue({
    auth: { getUser: () => Promise.resolve({ data: { user } }) },
    from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })),
    rpc,
  });
  return { rpc };
}

describe('POST /api/showcase/refresh', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('clears the cached public reads for a club owner', async () => {
    signIn({ id: 'u1' });
    const response = await POST();
    expect(response.status).toBe(204);
    expect(mocks.revalidateTag).toHaveBeenCalledWith('public-showcase', { expire: 0 });
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it('clears for a member granted the Public page in some club', async () => {
    const { rpc } = signIn({ id: 'u1' }, [{ club_id: 'c1', role: 'admin' }, { club_id: 'c2', role: 'viewer' }], ['c2']);
    expect((await POST()).status).toBe(204);
    expect(rpc).toHaveBeenCalledWith('current_user_can_access_club_feature', { p_club_id: 'c2', p_feature_key: 'showcase' });
    expect(mocks.revalidateTag).toHaveBeenCalledTimes(1);
  });

  it('refuses a signed-in member who cannot edit any public page, clearing and pinging nothing', async () => {
    signIn({ id: 'u1' }, [{ club_id: 'c1', role: 'admin' }], []);
    expect((await POST()).status).toBe(403);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('refuses a signed-in user with no club', async () => {
    signIn({ id: 'u1' }, []);
    expect((await POST()).status).toBe(403);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it('fails closed when the access check fails', async () => {
    signIn({ id: 'u1' }, [{ club_id: 'c1', role: 'admin' }], [], { rpc: true });
    expect((await POST()).status).toBe(500);
    signIn({ id: 'u1' }, [], [], { memberships: true });
    expect((await POST()).status).toBe(500);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('refuses anonymous callers', async () => {
    signIn(null);
    expect((await POST()).status).toBe(401);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('asks search engines to recrawl every public page after the response', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fetchPublicBrand.mockResolvedValue({
      clubs: [{ slug: 'pixel-game-club', offers: [], zones: [{ id: 'z', kind: 'pc', name: 'Standard', pc_count: 10, price_per_hour: 15000 }] }],
    });
    signIn({ id: 'u1' });
    await POST();
    await mocks.after.mock.calls[0][0]();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.indexnow.org/indexnow');
    const body = JSON.parse(init.body);
    expect(body.host).toBe('www.pixelgaming.uz');
    expect(body.urlList).toContain('https://www.pixelgaming.uz/club/pixel-game-club?lang=uz');
    expect(body.urlList).toContain('https://www.pixelgaming.uz/prices?lang=uz');
  });

  it('leaves the prices page out of the ping, as the sitemap does, when no club has a price list', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fetchPublicBrand.mockResolvedValue({ clubs: [{ slug: 'pixel-game-club', offers: [], zones: [] }] });
    signIn({ id: 'u1' });
    await POST();
    await mocks.after.mock.calls[0][0]();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.urlList).toContain('https://www.pixelgaming.uz/club/pixel-game-club');
    expect(body.urlList.some((entry: string) => entry.includes('/prices'))).toBe(false);
  });

  it('skips the ping when no public site is configured', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    signIn({ id: 'u1' });
    await POST();
    await mocks.after.mock.calls[0][0]();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
