// Route: GET /og/<brand|club>/<slug>/<ru|uz|en>.png — public, no sign-in.
// The 1200×630 link-preview card (og:image, twitter:image) of a published
// brand or club page in one language. Built only from the published page
// (get_public_brand / get_public_showcase) and the publicShowcase messages;
// the logo is drawn only from the showcase storage bucket. The address ends
// in .png, so the proxy matcher skips it (no host routing, no sign-in), and
// it is not under /api/, so robots.txt leaves it open to link-preview bots.

import { createTranslator } from 'next-intl';
import { NextResponse } from 'next/server';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { SupportedLocale } from '@/lib/locale';
import { brandOgCard, clubOgCard, parseOgCardAddress, type OgCardTranslate } from '@/lib/ogCard';
import { renderOgCardPng } from '@/lib/ogCardImage';
import { fetchPublicBrand, fetchPublicShowcase } from '@/lib/supabase/publicShowcase';
import { loadPriceCardImage } from '@/lib/yandexMaps/priceCardAssets';

const MESSAGES = { ru, uz, en } satisfies Record<SupportedLocale, unknown>;

/** A card changes when the page is saved; previews refetch within the hour, the edge within a day. */
const CARD_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
/** Short-lived, so a page published a moment later gets its card soon. */
const SHORT_CACHE = 'public, max-age=60, s-maxage=300';

const notFound = () => new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': SHORT_CACHE } });

/** The page's own messages in the address's language, whatever the visitor's cookie says. */
function translatorFor(locale: SupportedLocale): { t: OgCardTranslate; currency: string } {
  const messages = MESSAGES[locale];
  const translate = createTranslator({ locale, messages, namespace: 'publicShowcase' });
  return {
    t: (key, values) => (translate as unknown as OgCardTranslate)(key, values),
    currency: messages.common.currency,
  };
}

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; slug: string; file: string }> }) {
  const { kind, slug, file } = await params;
  const address = parseOgCardAddress(kind, slug, file);
  if (!address) return notFound();
  const { locale } = address;
  const { t, currency } = translatorFor(locale);

  let content;
  if (address.kind === 'brand') {
    const brand = await fetchPublicBrand(address.slug, locale);
    if (!brand) return notFound();
    content = brandOgCard(brand, t, currency, locale);
  } else {
    const club = await fetchPublicShowcase(address.slug, locale);
    if (!club) return notFound();
    content = clubOgCard(club, t, currency);
  }

  try {
    const logo = await loadPriceCardImage(content.logoUrl, { supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL });
    const png = await renderOgCardPng(content, logo);
    return new NextResponse(new Uint8Array(png), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': CARD_CACHE, 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return new NextResponse('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
