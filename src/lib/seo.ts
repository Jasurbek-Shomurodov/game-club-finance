/**
 * Search-engine data for the public site: meta descriptions, robots rules and
 * schema.org JSON-LD for the brand and its clubs. Pure, so the pages only
 * pass in what they already loaded.
 */
import { DEFAULT_LOCALE, LOCALE_PARAM, SUPPORTED_LOCALES, type SupportedLocale } from '@/lib/locale';
import { isRoundTheClock, lowestHourlyPrice, type PublicBrand, type PublicShowcase } from '@/lib/showcase';

/** Google shows about this many characters of a description. */
const DESCRIPTION_LIMIT = 160;

/** Every club is in Tashkent (the app's time zone); schema.org wants the city and country apart from the street. */
const CLUB_CITY: Record<SupportedLocale, string> = { ru: 'Ташкент', uz: 'Toshkent', en: 'Tashkent' };
const CLUB_COUNTRY = 'UZ';
const SITE_LANGUAGES = [...SUPPORTED_LOCALES];
/** The city as saved addresses write it, in any of the three languages ("г. Ташкент", "Toshkent sh.", "Tashkent city"). */
const CITY_NAME = '(?:г\\.\\s*)?(?:Ташкент|Toshkent|Tashkent)(?:\\s+(?:shahri|sh\\.|city))?';
const LEADING_CITY = new RegExp(`^\\s*${CITY_NAME}\\s*,\\s*`, 'iu');
const TRAILING_CITY = new RegExp(`\\s*,\\s*${CITY_NAME}\\s*$`, 'iu');
/** "<zone> — 1 hour" and the price list's name in each language. */
const ONE_HOUR: Record<SupportedLocale, string> = { ru: '1 час', uz: '1 soat', en: '1 hour' };
const PRICE_LIST: Record<SupportedLocale, string> = { ru: 'Цены', uz: 'Narxlar', en: 'Prices' };

const ALL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HOURS_RANGE = /(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/;
// Emoji and pictographs read as noise in a search snippet.
const PICTOGRAPHS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

type JsonLd = Record<string, unknown>;

/** One line of plain text, cut at a word boundary to fit a search snippet. */
export function snippetText(value: string | null | undefined, limit = DESCRIPTION_LIMIT): string | null {
  const text = (value ?? '').replace(PICTOGRAPHS, '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/** schema.org opening hours from the free-text hours: "24/7" or a daily "10:00 – 02:00". */
export function openingHoursSpecification(hours: string | null | undefined): JsonLd[] | undefined {
  const text = hours?.trim();
  if (!text) return undefined;
  if (isRoundTheClock(text)) {
    return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ALL_DAYS, opens: '00:00', closes: '23:59' }];
  }
  const match = HOURS_RANGE.exec(text);
  if (!match) return undefined;
  const [opensH, opensM, closesH, closesM] = match.slice(1).map(Number);
  if (opensH > 24 || closesH > 24 || opensM > 59 || closesM > 59) return undefined;
  const time = (hour: number, minute: number) => `${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ALL_DAYS, opens: time(opensH, opensM), closes: time(closesH, closesM) }];
}

/** "10 000–50 000 UZS" from the zone prices, for priceRange. */
function priceRange(club: Pick<PublicShowcase, 'zones'>): string | undefined {
  const prices = club.zones.map((zone) => zone.price_per_hour).filter((price): price is number => price !== null && price > 0);
  if (!prices.length) return undefined;
  const format = (value: number) => Math.round(value).toLocaleString('en-US').replace(/,/g, ' ');
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? `${format(low)} UZS` : `${format(low)}–${format(high)} UZS`;
}

const compact = (record: JsonLd): JsonLd =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)));

const links = (...values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))];

/**
 * The street part of a saved address. Addresses are written with the city
 * ("Ташкент, ул. Матбуотчилар, 17", "17 Matbuotchilar St, Tashkent"), but
 * schema.org has the city in its own field, so it is said once.
 */
export function streetAddress(address: string): string {
  const street = address.replace(LEADING_CITY, '').replace(TRAILING_CITY, '').trim();
  return street || address.trim();
}

/** The clubs' city in the page language. */
export function clubCity(locale: SupportedLocale = DEFAULT_LOCALE): string {
  return CLUB_CITY[locale];
}

const positivePrice = (value: number | null): value is number => value !== null && value > 0;

/**
 * The club's price list as a schema.org OfferCatalog: an hour in each zone
 * with a price, then each priced package or special as the page shows it.
 */
export function offerCatalogJsonLd(club: Pick<PublicShowcase, 'zones' | 'offers'>, locale: SupportedLocale = DEFAULT_LOCALE): JsonLd | undefined {
  const hourly = club.zones
    .filter((zone) => positivePrice(zone.price_per_hour))
    .map((zone) => ({ '@type': 'Offer', name: `${zone.name} — ${ONE_HOUR[locale]}`, price: zone.price_per_hour, priceCurrency: 'UZS', unitText: 'HOUR' }));
  const packages = club.offers
    .filter((offer) => positivePrice(offer.price))
    .map((offer) => compact({
      '@type': 'Offer',
      // The same package can be sold at two times of day for two prices; the time tells them apart.
      name: offer.time_window ? `${offer.title} (${offer.time_window})` : offer.title,
      description: snippetText(offer.description, 300) ?? undefined,
      price: offer.price,
      priceCurrency: 'UZS',
    }));
  const items = [...hourly, ...packages];
  return items.length > 0 ? { '@type': 'OfferCatalog', name: PRICE_LIST[locale], itemListElement: items } : undefined;
}

interface ClubJsonLdOptions {
  /** The page language: the city name and offer names follow it. */
  locale?: SupportedLocale;
  /** The brand page the club is listed on; ties the club to its organization. */
  brand?: { name: string; url: string };
}

/** The `@id` of the brand's organization node on its page. */
const organizationId = (brandUrl: string) => `${brandUrl}#organization`;
const clubId = (clubUrl: string) => `${clubUrl}#club`;

/** A club as a schema.org local business: what Google uses for the map pack and rich results. */
export function clubJsonLd(club: PublicShowcase, url: string, options: ClubJsonLdOptions = {}): JsonLd {
  const { locale = DEFAULT_LOCALE, brand } = options;
  const pcs = club.zones.filter((zone) => zone.kind === 'pc').reduce((sum, zone) => sum + zone.pc_count, 0);
  const consoles = club.zones.filter((zone) => zone.kind === 'playstation').reduce((sum, zone) => sum + zone.pc_count, 0);
  const lowest = lowestHourlyPrice(club.zones);
  const city = clubCity(locale);
  return compact({
    '@type': ['EntertainmentBusiness', 'InternetCafe'],
    '@id': clubId(url),
    name: club.club_name,
    description: snippetText(club.tagline, 300) ?? undefined,
    url,
    image: links(club.hero_image_url, ...club.zones.map((zone) => (zone.image_url && /^https?:\/\//.test(zone.image_url) ? zone.image_url : null))).slice(0, 5),
    logo: club.logo_url ?? undefined,
    telephone: club.phone ?? undefined,
    email: club.email ?? undefined,
    address: club.address
      ? { '@type': 'PostalAddress', streetAddress: streetAddress(club.address), addressLocality: city, addressRegion: city, addressCountry: CLUB_COUNTRY }
      : undefined,
    // Google's own place first: it is the listing a search result links to.
    hasMap: club.google_maps_url ?? club.yandex_maps_url ?? undefined,
    areaServed: { '@type': 'City', name: city },
    knowsLanguage: SITE_LANGUAGES,
    openingHoursSpecification: openingHoursSpecification(club.opening_hours),
    priceRange: priceRange(club),
    currenciesAccepted: 'UZS',
    amenityFeature: [
      pcs > 0 ? { '@type': 'LocationFeatureSpecification', name: 'Gaming PCs', value: pcs } : null,
      consoles > 0 ? { '@type': 'LocationFeatureSpecification', name: 'PlayStation consoles', value: consoles } : null,
    ].filter(Boolean),
    makesOffer: lowest !== null
      ? { '@type': 'Offer', name: 'Gaming per hour', price: lowest, priceCurrency: 'UZS', unitText: 'HOUR' }
      : undefined,
    hasOfferCatalog: offerCatalogJsonLd(club, locale),
    sameAs: links(club.instagram_url, club.telegram_url, club.youtube_url, club.yandex_maps_url, club.google_maps_url),
    parentOrganization: brand ? { '@type': 'Organization', '@id': organizationId(brand.url), name: brand.name, url: brand.url } : undefined,
  });
}

/** The club page's JSON-LD document. */
export function clubPageJsonLd(club: PublicShowcase, url: string, locale: SupportedLocale = DEFAULT_LOCALE): JsonLd {
  return { '@context': 'https://schema.org', ...clubJsonLd(club, url, { locale }) };
}

/** schema.org BreadcrumbList: the trail from the home page to this page, as absolute addresses. */
export function breadcrumbJsonLd(items: Array<{ name: string; url: string }>): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, name: item.name, item: item.url })),
  };
}

/**
 * The prices page: the club price lists it shows, each the same OfferCatalog
 * the club's own page carries, named after the club and linked to its page.
 */
export function pricesPageJsonLd(
  page: { name: string; url: string },
  clubs: Array<{ club: Pick<PublicShowcase, 'zones' | 'offers'>; name: string; url: string }>,
  locale: SupportedLocale = DEFAULT_LOCALE,
): JsonLd {
  const catalogs = clubs.flatMap(({ club, name, url }) => {
    const catalog = offerCatalogJsonLd(club, locale);
    return catalog ? [{ ...catalog, name, url }] : [];
  });
  return { '@context': 'https://schema.org', '@type': 'OfferCatalog', name: page.name, url: page.url, itemListElement: catalogs };
}

/** The brand page: the organization, its website and every published club. */
export function brandPageJsonLd(brand: PublicBrand, url: string, clubUrl: (slug: string) => string, logoUrl: string | null, locale: SupportedLocale = DEFAULT_LOCALE): JsonLd {
  const organization = compact({
    '@type': 'Organization',
    '@id': `${url}#organization`,
    name: brand.name,
    description: snippetText(brand.tagline, 300) ?? undefined,
    url,
    logo: logoUrl ?? undefined,
    image: brand.hero_image_url ?? undefined,
    telephone: brand.phone ?? undefined,
    email: brand.email ?? undefined,
    sameAs: links(brand.instagram_url, brand.telegram_url, brand.telegram_channel_url, brand.youtube_url),
    subOrganization: brand.clubs.map((club) => ({ '@id': clubId(clubUrl(club.slug)) })),
  });
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organization,
      { '@type': 'WebSite', '@id': `${url}#website`, name: brand.name, url, inLanguage: SITE_LANGUAGES, publisher: { '@id': organizationId(url) } },
      ...brand.clubs.map((club) => clubJsonLd(club, clubUrl(club.slug), { locale, brand: { name: brand.name, url } })),
    ],
  };
}

/** JSON-LD as a script body; "<" is escaped so stored text can never close the tag. */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** Open Graph locale for the app language. */
export function openGraphLocale(locale: string): string {
  return locale === 'uz' ? 'uz_UZ' : locale === 'en' ? 'en_US' : 'ru_RU';
}

/** A public page in one language: Russian (the default) has the plain address, the others "?lang=". */
export function localizedPath(path: string, locale: SupportedLocale): string {
  return locale === DEFAULT_LOCALE ? path : `${path}?${LOCALE_PARAM}=${locale}`;
}

/** hreflang alternates for a public page: every language plus x-default (Russian). */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, localizedPath(path, locale)])),
    'x-default': path,
  };
}

/** schema.org FAQPage for questions shown on the page; answers must match the visible text. */
export function faqPageJsonLd(items: Array<{ question: string; answer: string }>): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
}
