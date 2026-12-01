import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchPublicShowcasePayload: vi.fn() }));
vi.mock('@/lib/supabase/publicShowcase', () => ({ fetchPublicShowcasePayload: mocks.fetchPublicShowcasePayload }));

import { yandexItemId } from '@/lib/yandexMaps/priceList';
import { GET } from './route';

const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ZONE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PAYLOAD = {
  slug: 'pixel-game-club',
  club_name: 'Pixel Gaming',
  address: 'Матбуотчилар 17',
  logo_url: null,
  zones: [{ id: ZONE, name: 'VIP', kind: 'pc', price_per_hour: 25000, image_url: null }],
  offers: [{ id: OFFER, title: 'VIP · 2+1 часа & ночь', price: 60000, time_window: null }],
  games: [],
};

const request = (slug: string, host = 'https://pixelgaming.uz') => GET(new Request(`${host}/api/showcase/price-feed/${slug}`), {
  params: Promise.resolve({ slug }),
});

describe('GET /api/showcase/price-feed/[slug]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('PUBLIC_SITE_HOSTS', 'pixelgaming.uz,www.pixelgaming.uz');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    mocks.fetchPublicShowcasePayload.mockResolvedValue(PAYLOAD);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('serves the published page\'s price list as cacheable standard YML, with or without .yml', async () => {
    for (const slug of ['pixel-game-club.yml', 'pixel-game-club']) {
      const response = await request(slug);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/xml; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=3600');
      const body = await response.text();
      expect(body).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<yml_catalog date="\d{4}-\d{2}-\d{2} \d{2}:\d{2}">/);
      expect(body).toContain('<company>Pixel Gaming, Матбуотчилар 17</company>');
      expect(body).toContain(`<offer id="${yandexItemId('zone', ZONE)}" available="true">`);
      expect(body).toContain('<name>VIP — 2+1 часа &amp; ночь</name>');
      // Pictures and links on the indexed www host, whatever host the feed was asked on.
      expect(body).toContain('<url>https://www.pixelgaming.uz/club/pixel-game-club</url>');
      expect(body).toMatch(new RegExp(`<picture>https://www\\.pixelgaming\\.uz/api/showcase/price-card/pixel-game-club/${yandexItemId('offer', OFFER)}\\.png\\?v=[0-9a-f]{8}</picture>`));
    }
    expect(mocks.fetchPublicShowcasePayload).toHaveBeenCalledWith('pixel-game-club');
  });

  it('links the host it was asked on when no public host is configured', async () => {
    vi.stubEnv('PUBLIC_SITE_HOSTS', '');
    const body = await (await request('pixel-game-club.yml', 'http://localhost:3000')).text();
    expect(body).toContain('<url>http://localhost:3000/club/pixel-game-club</url>');
  });

  it('is a 404 for an unknown or unpublished page or a malformed address', async () => {
    mocks.fetchPublicShowcasePayload.mockResolvedValue(null);
    const unknown = await request('hidden-club.yml');
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    mocks.fetchPublicShowcasePayload.mockClear();
    expect((await request('Pixel Game Club.yml')).status).toBe(404);
    expect((await request('..%2Fetc.yml')).status).toBe(404);
    expect((await request('pixel-game-club.xml')).status).toBe(404);
    expect(mocks.fetchPublicShowcasePayload).not.toHaveBeenCalled();
  });

  it('answers 503, never cached, when the page cannot be read', async () => {
    mocks.fetchPublicShowcasePayload.mockRejectedValue(new Error('get_public_showcase failed'));
    const failed = await request('pixel-game-club.yml');
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });
});
