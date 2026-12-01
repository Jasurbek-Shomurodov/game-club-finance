// The club's price list as a public YML feed for map listings that read one
// from a link and re-read it by themselves (2GIS: "Товары и услуги → Добавить
// → По ссылке"). The same items as the Yandex Maps upload, with the branded
// price cards as pictures, written as full standard YML. Built only from the
// published page payload (get_public_showcase). Pure, so it is tested without
// the database; the route is src/app/api/showcase/price-feed.

import { APP_TIME_ZONE } from '@/lib/utils';
import { buildYandexPriceItems, buildYandexYml, yandexPriceClubFromShowcase, type YandexYmlShop } from './priceList';

/** Where the feed's picture links point: the public price-card route. */
export const PRICE_CARD_PATH = '/api/showcase/price-card';

/** `yml_catalog date`: "YYYY-MM-DD HH:mm", the wall clock in the clubs' time zone. */
export function ymlCatalogDate(now: Date, timeZone = APP_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
}

export interface PriceFeedOptions {
  /** The public site origin ("https://www.pixelgaming.uz"), no trailing slash. */
  origin: string;
  now: Date;
  /** Images the price-card route may draw (priceCardAssets.ts `isPriceCardImageUrl`). */
  isCardImage: (url: string) => boolean;
}

/** The club page address and the shop header of the feed. */
export function priceFeedShop(showcase: { slug: string; address: string | null; club: { clubName?: string } }, options: Pick<PriceFeedOptions, 'origin' | 'now'>): YandexYmlShop {
  const name = showcase.club.clubName ?? showcase.slug;
  return {
    name,
    company: showcase.address ? `${name}, ${showcase.address}` : name,
    url: `${options.origin.replace(/\/+$/, '')}/club/${encodeURIComponent(showcase.slug)}`,
    date: ymlCatalogDate(options.now),
  };
}

/** The feed of a published club page; null when the payload is no published page. */
export function buildPriceFeed(payload: unknown, options: PriceFeedOptions): string | null {
  const showcase = yandexPriceClubFromShowcase(payload);
  if (!showcase) return null;
  const origin = options.origin.replace(/\/+$/, '');
  const { items } = buildYandexPriceItems(showcase.club, {
    cardPictures: { baseUrl: `${origin}${PRICE_CARD_PATH}`, slug: showcase.slug, isCardImage: options.isCardImage },
  });
  const shop = priceFeedShop(showcase, { origin, now: options.now });
  return buildYandexYml(items, { clubName: shop.name, standardShop: shop });
}
