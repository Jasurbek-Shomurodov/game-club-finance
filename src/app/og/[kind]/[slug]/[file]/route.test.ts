import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicBrand, PublicShowcase } from '@/lib/showcase';

const mocks = vi.hoisted(() => ({ fetchPublicBrand: vi.fn(), fetchPublicShowcase: vi.fn() }));
vi.mock('@/lib/supabase/publicShowcase', () => ({ fetchPublicBrand: mocks.fetchPublicBrand, fetchPublicShowcase: mocks.fetchPublicShowcase }));

import { config as proxyConfig } from '@/proxy';
import { GET } from './route';

const SUPABASE = 'https://project.supabase.co';
const LOGO = `${SUPABASE}/storage/v1/object/public/showcase/club/logo.png`;
const CLUB = {
  club_name: 'Pixel Gaming', branch_name: 'Square', slug: 'square', logo_url: LOGO, address: 'Matbuotchilar, 17', opening_hours: '24/7', games: [], offers: [],
  zones: [{ id: 'z', kind: 'pc', name: 'Standard', pc_count: 20, price_per_hour: 15000 }],
} as unknown as PublicShowcase;
const BRAND = { slug: 'pixel-gaming', name: 'Pixel Gaming', clubs: [CLUB] } as unknown as PublicBrand;

const request = (kind: string, slug: string, file: string) => GET(new Request(`https://www.pixelgaming.uz/og/${kind}/${slug}/${file}`), {
  params: Promise.resolve({ kind, slug, file }),
});

describe('GET /og/[kind]/[slug]/[file]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE);
    mocks.fetchPublicBrand.mockResolvedValue(BRAND);
    mocks.fetchPublicShowcase.mockResolvedValue(CLUB);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('draws a published club page as a cacheable 1200×630 PNG in the address language, with its showcase logo', async () => {
    const fetchMock = vi.fn(async () => new Response(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#335' } }).png().toBuffer(), {
      headers: { 'content-type': 'image/png' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await request('club', 'square', 'uz.png');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({ width: 1200, height: 630, format: 'png' });
    expect(mocks.fetchPublicShowcase).toHaveBeenCalledWith('square', 'uz');
    expect(fetchMock).toHaveBeenCalledWith(LOGO, expect.anything());
  });

  it('draws a brand page, and draws without a logo that is not in the showcase bucket', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mocks.fetchPublicBrand.mockResolvedValue({ ...BRAND, clubs: [{ ...CLUB, logo_url: 'https://elsewhere.example.org/logo.png' }] });
    const response = await request('brand', 'pixel-gaming', 'ru.png');
    expect(response.status).toBe(200);
    expect(mocks.fetchPublicBrand).toHaveBeenCalledWith('pixel-gaming', 'ru');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a short-lived 404 for an unknown kind, slug or language, and for an unpublished page', async () => {
    for (const [kind, slug, file] of [['page', 'square', 'ru.png'], ['club', 'Square', 'ru.png'], ['club', 'square', 'de.png'], ['club', 'square', 'ru.jpg']]) {
      const response = await request(kind, slug, file);
      expect(response.status, `${kind}/${slug}/${file}`).toBe(404);
      expect(response.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    }
    expect(mocks.fetchPublicShowcase).not.toHaveBeenCalled();
    mocks.fetchPublicShowcase.mockResolvedValue(null);
    expect((await request('club', 'hidden', 'ru.png')).status).toBe(404);
    mocks.fetchPublicBrand.mockResolvedValue(null);
    expect((await request('brand', 'hidden', 'en.png')).status).toBe(404);
  });

  it('answers 503, never cached, when the card cannot be drawn', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout'); }));
    const render = vi.spyOn(await import('@/lib/ogCardImage'), 'renderOgCardPng').mockRejectedValueOnce(new Error('vips'));
    const response = await request('club', 'square', 'ru.png');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    render.mockRestore();
  });

  it('is reached without the proxy: a .png address skips host routing and sign-in', () => {
    const matcher = new RegExp(`^${proxyConfig.matcher[0]}$`);
    for (const path of ['/og/club/square/ru.png', '/og/brand/pixel-gaming/uz.png']) expect(matcher.test(path), path).toBe(false);
    expect(matcher.test('/club/square')).toBe(true);
  });
});
