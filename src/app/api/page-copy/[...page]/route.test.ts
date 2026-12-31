import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('next/cache', () => ({
  // Like the real one: a result is kept by its arguments, a throw is not.
  unstable_cache: (read: (...args: string[]) => Promise<unknown>) => async (...args: string[]) => {
    const key = JSON.stringify(args);
    if (!store.has(key)) store.set(key, await read(...args));
    return store.get(key);
  },
}));

import { HTML_LIMITED_BOT_UA_RE } from 'next/dist/shared/lib/router/utils/html-bots';
import { GET } from './route';

const ask = (page: string, host = 'www.pixelgaming.uz') => GET(
  new Request(`https://${host}/api/page-copy/${page}`, { headers: { host, 'x-forwarded-proto': 'https' } }),
  { params: Promise.resolve({ page: page.split('/') }) },
);

describe('/api/page-copy', () => {
  const fetchPage = vi.fn();
  beforeEach(() => {
    store.clear();
    fetchPage.mockReset();
    vi.stubGlobal('fetch', fetchPage);
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads the page once and answers later crawlers from the copy', async () => {
    fetchPage.mockImplementation(async () => new Response('<html>club</html>'));
    for (let visit = 0; visit < 3; visit += 1) {
      const response = await ask('uz/club/x');
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('<html>club</html>');
    }
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0][0]).toBe('https://www.pixelgaming.uz/club/x?lang=uz');
    expect(fetchPage.mock.calls[0][1].headers).toMatchObject({ 'x-page-copy': '1', 'accept-language': 'uz' });
    // Next then puts the metadata in <head> instead of streaming it into the body.
    expect(fetchPage.mock.calls[0][1].headers['user-agent']).toMatch(HTML_LIMITED_BOT_UA_RE);
  });

  it('passes a missing page and a redirect on without storing them', async () => {
    fetchPage.mockImplementation(async () => new Response('', { status: 404 }));
    expect((await ask('auto-ru/club/none')).status).toBe(404);
    fetchPage.mockImplementation(async () => new Response(null, { status: 307, headers: { location: '/login' } }));
    const moved = await ask('auto-ru');
    expect([moved.status, moved.headers.get('location')]).toEqual([307, '/login']);
    expect(store.size).toBe(0);
  });

  it('asks the crawler to come back later when the page cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchPage.mockRejectedValue(new Error('timeout'));
    const response = await ask('auto-ru');
    expect([response.status, response.headers.get('retry-after')]).toEqual([503, '600']);
  });

  it('answers only for public pages on a public host', async () => {
    expect((await ask('auto-ru/dashboard')).status).toBe(404);
    expect((await ask('auto-ru', 'admin.pixelgaming.uz')).status).toBe(404);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
