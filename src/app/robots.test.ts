import { afterEach, describe, expect, it, vi } from 'vitest';

const requestHeaders = new Map<string, string>();
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }) }));

import robots from './robots';

describe('/robots.txt', () => {
  afterEach(() => {
    requestHeaders.clear();
    vi.unstubAllEnvs();
  });

  it('opens the public host, with the site icon, the price cards and the price feed the only open paths under /api/', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    requestHeaders.set('host', 'www.pixelgaming.uz');
    expect(await robots()).toEqual({
      rules: {
        userAgent: '*',
        allow: ['/', '/api/logo-icon', '/api/showcase/price-card/', '/api/showcase/price-feed/'],
        disallow: ['/api/'],
      },
      sitemap: 'https://www.pixelgaming.uz/sitemap.xml',
      host: 'https://www.pixelgaming.uz',
    });
  });

  it('leaves the link-preview cards (/og/) open, so Telegram and search engines can fetch og:image', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    requestHeaders.set('host', 'www.pixelgaming.uz');
    const { rules } = await robots();
    const disallowed = [rules].flat().flatMap((rule) => [rule.disallow ?? []].flat());
    expect(disallowed.some((path) => '/og/club/square/ru.png'.startsWith(path))).toBe(false);
  });

  it('closes every other host, and every host when no public site is configured', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    requestHeaders.set('host', 'admin.pixelgaming.uz');
    expect(await robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    vi.stubEnv('PUBLIC_SITE_HOSTS', '');
    requestHeaders.set('host', 'localhost:3000');
    expect(await robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });
});
