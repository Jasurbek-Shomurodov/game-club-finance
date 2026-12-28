import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));

async function loadProxy() {
  vi.resetModules();
  vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz');
  vi.stubEnv('PUBLIC_SITE_BRAND_SLUG', 'pixel-gaming');
  vi.stubEnv('ADMIN_SITE_URL', 'https://admin.pixelgaming.uz');
  return (await import('./proxy')).proxy;
}

const request = (url: string) => new NextRequest(url);

describe('public site host in the proxy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('rewrites the public root to the brand page without asking for login', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://pixelgaming.uz/'));
    expect(response.headers.get('x-middleware-rewrite')).toBe('https://pixelgaming.uz/brand/pixel-gaming');
    expect(response.headers.get('location')).toBeNull();
  });

  it('sends a junk language address with a 301 to the clean page on the same host, other parameters kept (PUB-R46)', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://pixelgaming.uz/club/x?lang=en-Home&utm_source=a'));
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://pixelgaming.uz/club/x?utm_source=a');
  });

  it('serves the prices page on the public host and to signed-out visitors of the admin host', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://pixelgaming.uz/prices?lang=uz'));
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    // The page's language reaches src/i18n.ts as a request header, and only the public messages are sent.
    expect(response.headers.get('x-middleware-request-x-app-locale')).toBe('uz');
    expect(response.headers.get('x-middleware-request-x-site-section')).toBe('public');
    const admin = await proxy(request('https://admin.pixelgaming.uz/prices'));
    expect(admin.headers.get('location')).toBeNull();
  });

  it('sends the dashboard on the public host to the admin host', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://pixelgaming.uz/daily-cash'));
    expect(response.headers.get('location')).toBe('https://admin.pixelgaming.uz/daily-cash');
  });

  it('keeps the admin host behind login', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://admin.pixelgaming.uz/dashboard'));
    expect(response.headers.get('location')).toBe('https://admin.pixelgaming.uz/login');
  });

  it('opens the dashboard at the admin host root instead of the landing page', async () => {
    const proxy = await loadProxy();
    const response = await proxy(request('https://admin.pixelgaming.uz/'));
    expect(response.headers.get('location')).toBe('https://admin.pixelgaming.uz/dashboard');
  });
});
