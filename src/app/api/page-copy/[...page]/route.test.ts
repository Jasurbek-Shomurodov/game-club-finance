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

const GPT_BOT = 'Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)';
const IPHONE = 'Mozilla/5.0 (iPhone) Safari/604.1';
const ask = (page: string, host = 'www.pixelgaming.uz', userAgent = GPT_BOT) => GET(
  new Request(`https://${host}/api/page-copy/${page}`, { headers: { host, 'x-forwarded-proto': 'https', 'user-agent': userAgent } }),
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
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0][0]).toBe('https://www.pixelgaming.uz/club/x?lang=uz');
    expect(fetchPage.mock.calls[0][1].headers).toMatchObject({ 'x-page-copy': '1', 'accept-language': 'uz' });
    // Next then puts the metadata in <head> instead of streaming it into the body.
    expect(fetchPage.mock.calls[0][1].headers['user-agent']).toMatch(HTML_LIMITED_BOT_UA_RE);
  });

  it('passes a missing page and a redirect on without storing them', async () => {
    fetchPage.mockImplementation(async () => new Response('<html>no such club</html>', { status: 404 }));
    // The page's own 404, in the public look (PUB-R03), never a bare line of text.
    const missing = await ask('auto-ru/club/none', undefined, IPHONE);
    expect([missing.status, missing.headers.get('content-type'), await missing.text()]).toEqual([404, 'text/html; charset=utf-8', '<html>no such club</html>']);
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

  it('sends a person to the page itself when the copy cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchPage.mockRejectedValue(new Error('timeout'));
    const response = await ask('uz/club/x', undefined, IPHONE);
    expect([response.status, response.headers.get('location'), response.headers.get('cache-control')]).toEqual([307, '/club/x?lang=uz&fresh=1', 'no-store']);
    expect((await ask('auto-ru', undefined, IPHONE)).headers.get('location')).toBe('/?fresh=1');
    // A page that failed (a database read threw) is not stored either.
    fetchPage.mockImplementation(async () => new Response('<html>error</html>', { status: 500 }));
    expect((await ask('auto-ru', undefined, IPHONE)).headers.get('location')).toBe('/?fresh=1');
    expect((await ask('auto-ru')).status).toBe(503);
    expect(store.size).toBe(0);
  });

  it('answers only for public pages on a public host', async () => {
    expect((await ask('auto-ru/dashboard')).status).toBe(404);
    expect((await ask('auto-ru', 'admin.pixelgaming.uz')).status).toBe(404);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
