/**
 * What the public site's link-preview cards say (og:image / twitter:image):
 * one 1200×630 card per brand or club page and language, served at
 * /og/<kind>/<slug>/<locale>.png. Pure: every line comes from the published
 * page and the publicShowcase messages, nothing else. The picture itself is
 * drawn by `ogCardImage.ts`.
 */
import { formatCurrency } from '@/lib/formatters';
import { isSupportedLocale, type SupportedLocale } from '@/lib/locale';
import {
  brandInsights,
  brandLogoUrl,
  clubInsights,
  clubLabel,
  SHOWCASE_SLUG_PATTERN,
  type PublicBrand,
  type PublicShowcase,
} from '@/lib/showcase';

export const OG_CARD_WIDTH = 1200;
export const OG_CARD_HEIGHT = 630;
export const OG_CARD_KINDS = ['brand', 'club'] as const;
export type OgCardKind = (typeof OG_CARD_KINDS)[number];

/** A publicShowcase message, already formatted ("pcCount", { count: 40 } → "40 ПК"). */
export type OgCardTranslate = (key: string, values?: Record<string, string | number>) => string;

export interface OgCardContent {
  /** The large line: the brand, or the club and its branch. */
  title: string;
  /** The search phrase under it ("Компьютерный клуб в Ташкенте"). */
  subtitle: string;
  /** Smaller lines: a club's address and hours, or the brand's PCs and consoles. */
  details: string[];
  /** "от 15 000 сум/ч", when some zone lists an hourly price. */
  price: string | null;
  /** Chips beside the price: a club's PCs and consoles, or the brand's branches. */
  chips: string[];
  /** The logo to draw; the route draws it only from the showcase bucket. */
  logoUrl: string | null;
}

/** The card's address: "/og/club/square/uz.png". */
export function ogCardPath(kind: OgCardKind, slug: string, locale: SupportedLocale): string {
  return `/og/${kind}/${slug}/${locale}.png`;
}

/** The kind, slug and language of a card address, or null when any part is not one the site serves. */
export function parseOgCardAddress(kind: string, slug: string, file: string): { kind: OgCardKind; slug: string; locale: SupportedLocale } | null {
  if (!(OG_CARD_KINDS as readonly string[]).includes(kind) || !SHOWCASE_SLUG_PATTERN.test(slug)) return null;
  const locale = /^([a-z]{2})\.png$/.exec(file)?.[1];
  return isSupportedLocale(locale) ? { kind: kind as OgCardKind, slug, locale } : null;
}

/** "компьютерные клубы в Ташкенте" → "Компьютерные клубы в Ташкенте": the phrase opens its own line on the card. */
function capitalized(text: string, locale: SupportedLocale): string {
  const [first = '', ...rest] = [...text];
  return first.toLocaleUpperCase(locale) + rest.join('');
}

function fromPrice(price: number | null, t: OgCardTranslate, currency: string): string | null {
  return price === null ? null : t('fromPrice', { price: `${formatCurrency(price)} ${currency}` });
}

function hardware(pcCount: number, consoleCount: number, t: OgCardTranslate): string[] {
  return [
    pcCount > 0 ? t('pcCount', { count: pcCount }) : null,
    consoleCount > 0 ? t('consoleCount', { count: consoleCount }) : null,
  ].filter((line): line is string => line !== null);
}

/** The brand page's card: name, search phrase, PCs and consoles, the lowest hourly price, each club's branch. */
export function brandOgCard(brand: PublicBrand, t: OgCardTranslate, currency: string, locale: SupportedLocale): OgCardContent {
  const totals = brandInsights(brand);
  const facts = hardware(totals.pcCount, totals.consoleCount, t).join(' · ');
  return {
    title: brand.name,
    subtitle: capitalized(t('hero.brandKeyword', { count: brand.clubs.length }), locale),
    details: facts ? [facts] : [],
    price: fromPrice(totals.minPrice, t, currency),
    chips: brand.clubs.map(clubLabel),
    logoUrl: brandLogoUrl(brand),
  };
}

/**
 * A club page's card: "<club> · <branch>", the search phrase (the plain one,
 * as the hero says it when the name is already the headline), address,
 * hours, the lowest hourly price, PCs and consoles.
 */
export function clubOgCard(club: PublicShowcase, t: OgCardTranslate, currency: string): OgCardContent {
  const insights = clubInsights(club);
  return {
    title: club.branch_name ? `${club.club_name} · ${club.branch_name}` : club.club_name,
    subtitle: t('hero.clubKeywordPlain'),
    details: [club.address, club.opening_hours ? t('openHours', { hours: club.opening_hours }) : null]
      .filter((line): line is string => Boolean(line)),
    price: fromPrice(insights.minPrice, t, currency),
    chips: hardware(insights.pcCount, insights.consoleCount, t),
    logoUrl: club.logo_url,
  };
}
