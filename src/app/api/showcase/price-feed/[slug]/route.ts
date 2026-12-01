// Route: GET /api/showcase/price-feed/<slug>.yml — public, no sign-in.
// The club's price list as a standard YML feed (src/lib/yandexMaps/priceFeed.ts)
// for map listings that read a price list from a link and re-read it by
// themselves (2GIS business: "Товары и услуги → Добавить → По ссылке"). The
// same items as the Yandex Maps upload, each with its price card as picture.
// Built only from the club's published page (get_public_showcase), so nothing
// unpublished is listed. The `.yml` suffix is optional.

import { NextResponse } from 'next/server';
import { publicSiteOrigin, readPublicSiteConfig } from '@/lib/publicSite';
import { SHOWCASE_SLUG_PATTERN } from '@/lib/showcase';
import { fetchPublicShowcasePayload } from '@/lib/supabase/publicShowcase';
import { isPriceCardImageUrl } from '@/lib/yandexMaps/priceCardAssets';
import { buildPriceFeed } from '@/lib/yandexMaps/priceFeed';

/** Short-lived, so a price changed or a page published a moment later appears soon. */
const SHORT_CACHE = 'public, max-age=60, s-maxage=300';

const notFound = () => new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': SHORT_CACHE } });
const unavailable = () => new NextResponse('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug: rawSlug } = await params;
  const slug = rawSlug.replace(/\.yml$/i, '');
  if (!SHOWCASE_SLUG_PATTERN.test(slug)) return notFound();

  let payload: unknown;
  try {
    payload = await fetchPublicShowcasePayload(slug);
  } catch {
    // The database read failed: not the same as a page that does not exist, and not to be cached.
    return unavailable();
  }
  // The indexed www origin when configured (the bare domain redirects, which picture fetchers may not follow).
  const origin = publicSiteOrigin(readPublicSiteConfig(process.env)) ?? new URL(request.url).origin;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const feed = buildPriceFeed(payload, { origin, now: new Date(), isCardImage: (url) => isPriceCardImageUrl(url, supabaseUrl) });
  if (feed === null) return notFound();

  return new NextResponse(feed, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
