import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), cacheOptions: [] as unknown[], cacheArgs: [] as unknown[][], headers: new Headers() }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => mocks.headers }));
// Run the cached function directly and record how it was cached.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown, _keys: unknown, options: unknown) => {
    mocks.cacheOptions.push(options);
    return (...args: unknown[]) => {
      mocks.cacheArgs.push(args);
      return fn(...args);
    };
  },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mocks.rpc }) }));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';

const { PUBLIC_SHOWCASE_TAG, fetchPublicBrand, fetchPublicShowcase } = await import('./publicShowcase');

describe('public showcase reads', () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.headers = new Headers();
  });

  it('caches for a minute under the tag the refresh route clears', () => {
    expect(mocks.cacheOptions).toEqual([{ revalidate: 60, tags: [PUBLIC_SHOWCASE_TAG] }]);
  });

  it('reads the brand and club through their RPCs', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(fetchPublicBrand('pixel-gaming', 'en')).resolves.toBeNull();
    await expect(fetchPublicShowcase('pixel', 'en')).resolves.toBeNull();
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'get_public_brand', { p_slug: 'pixel-gaming' });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'get_public_showcase', { p_slug: 'pixel' });
  });

  it('reads a brand with no published club as not found', async () => {
    mocks.rpc.mockResolvedValue({ data: { slug: 'fake', name: 'Fake', clubs: [] }, error: null });
    await expect(fetchPublicBrand('fake', 'en')).resolves.toBeNull();
    mocks.rpc.mockResolvedValue({ data: { slug: 'real', name: 'Real', clubs: [{ club_name: 'Neon', slug: 'neon' }] }, error: null });
    await expect(fetchPublicBrand('real', 'en')).resolves.toMatchObject({ slug: 'real' });
  });

  it('keys the cache by the database too, so a build on another database never reads this one\'s pages', async () => {
    mocks.cacheArgs.length = 0;
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await fetchPublicBrand('pixel-gaming', 'en');
    expect(mocks.cacheArgs).toEqual([['get_public_brand', 'pixel-gaming', 'https://example.supabase.co']]);
  });

  it('reads a failed call as not found', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(fetchPublicBrand('pixel-gaming', 'en')).resolves.toBeNull();
  });

  it('asks the database itself for a stored copy of a page, and fails it when the read fails (PUB-R48)', async () => {
    mocks.headers = new Headers({ 'x-page-copy': 'dpl_1' });
    mocks.cacheArgs.length = 0;
    mocks.rpc.mockResolvedValue({ data: { slug: 'real', name: 'Real', clubs: [{ club_name: 'Neon', slug: 'neon' }] }, error: null });
    await expect(fetchPublicBrand('real', 'en')).resolves.toMatchObject({ slug: 'real' });
    expect(mocks.cacheArgs).toEqual([]);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(fetchPublicBrand('real', 'en')).rejects.toThrow('boom');
    await expect(fetchPublicShowcase('neon', 'en')).rejects.toThrow('boom');
  });
});
