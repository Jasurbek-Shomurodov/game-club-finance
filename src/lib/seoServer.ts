import 'server-only';

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { landingBrandSlug, publicSiteOrigin, readPublicSiteConfig } from '@/lib/publicSite';
import { brandLogoUrl, logoIcons, type PublicBrand, type PublicShowcase } from '@/lib/showcase';
import { languageAlternates, localizedPath, openGraphLocale, snippetText } from '@/lib/seo';
import { OG_CARD_HEIGHT, OG_CARD_WIDTH, ogCardPath, type OgCardKind } from '@/lib/ogCard';
import { isSupportedLocale, DEFAULT_LOCALE, LOCALE_HEADER } from '@/lib/locale';

const publicSite = readPublicSiteConfig(process.env);

/**
 * Search Console ownership proof for https://www.pixelgaming.uz/ (owner's
 * Google account). It is public by design; removing it un-verifies the site.
 */
const GOOGLE_SITE_VERIFICATION = 'h4RpBKMnoAxCba40mZP8PTUdNHT_6pnkdnFcUO2nSRQ';
/** Yandex Webmaster ownership proof for the same site; also keep it. */
const YANDEX_SITE_VERIFICATION = 'ed33edbd477588db';

/** The indexed site address: the configured public host, else the host this request came in on. */
export async function siteOrigin(): Promise<string> {
  const configured = publicSiteOrigin(publicSite);
  if (configured) return configured;
  const requestHeaders = await headers();
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? 'localhost:3000';
  const protocol = requestHeaders.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${protocol}://${host}`;
}

/** The landing brand lives at "/"; any other brand at its own address. */
export function brandPath(slug: string): string {
  return slug === landingBrandSlug(publicSite) ? '/' : `/brand/${slug}`;
}

export const clubPath = (slug: string) => `/club/${slug}`;

/**
 * An internal public link that keeps a ?lang= address's language, so a
 * visitor (or crawler) on "?lang=uz" stays in Uzbek. A language that came from
 * the cookie or the browser needs nothing in the link.
 */
export async function localizedHref(path: string): Promise<string> {
  const addressLocale = (await headers()).get(LOCALE_HEADER);
  return isSupportedLocale(addressLocale) ? localizedPath(path, addressLocale) : path;
}

/** What public pages share: indexable, a canonical address and the visitor's Open Graph locale. */
async function publicMetadata(input: { title: string; description: string | null; path: string; card?: { kind: OgCardKind; slug: string }; icons?: Metadata['icons'] }): Promise<Metadata> {
  const appLocale = await getLocale();
  const locale = isSupportedLocale(appLocale) ? appLocale : DEFAULT_LOCALE;
  const description = input.description ?? undefined;
  const url = localizedPath(input.path, locale);
  // The branded 1200×630 card in the page's language (/og/…); JSON-LD keeps the real photos.
  const images = input.card
    ? [{ url: ogCardPath(input.card.kind, input.card.slug, locale), width: OG_CARD_WIDTH, height: OG_CARD_HEIGHT, alt: input.title }]
    : undefined;
  return {
    title: input.title,
    description,
    robots: { index: true, follow: true },
    // Each language is its own indexable address, linked with hreflang.
    alternates: { canonical: url, languages: languageAlternates(input.path) },
    verification: { google: GOOGLE_SITE_VERIFICATION, yandex: YANDEX_SITE_VERIFICATION },
    openGraph: {
      title: input.title,
      description,
      url,
      siteName: 'Pixel Gaming',
      locale: openGraphLocale(locale),
      images,
      type: 'website',
    },
    twitter: { card: 'summary_large_image', title: input.title, description, images },
    icons: input.icons,
  };
}

export async function brandMetadata(brand: PublicBrand): Promise<Metadata> {
  const t = await getTranslations('publicShowcase');
  return publicMetadata({
    // The search phrase and the place: "Pixel Gaming — gaming clubs in Tashkent: prices and locations".
    title: t('seo.brandTitle', { name: brand.name, count: brand.clubs.length }),
    description: snippetText(brand.tagline ?? t('defaultTagline')),
    path: brandPath(brand.slug),
    card: { kind: 'brand', slug: brand.slug },
    icons: logoIcons(brandLogoUrl(brand)),
  });
}

export async function clubMetadata(club: PublicShowcase): Promise<Metadata> {
  const t = await getTranslations('publicShowcase');
  return publicMetadata({
    // A branch tells the brand's clubs apart in search results; without one the plain title.
    title: club.branch_name ? t('seo.clubTitle', { name: club.club_name, branch: club.branch_name }) : t('seo.title', { name: club.club_name }),
    description: snippetText(club.tagline ?? club.headline ?? t('defaultTagline')),
    path: clubPath(club.slug),
    card: { kind: 'club', slug: club.slug },
    icons: logoIcons(club.logo_url),
  });
}

/** Indexable metadata for a plain public page such as the privacy policy. */
export async function plainPublicMetadata(title: string, description: string, path: string): Promise<Metadata> {
  return publicMetadata({ title, description: snippetText(description), path });
}
