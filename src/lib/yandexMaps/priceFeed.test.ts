import { describe, expect, it } from 'vitest';
import { buildPriceFeed, priceFeedShop, ymlCatalogDate } from './priceFeed';
import { buildYandexPriceItems, yandexItemId, yandexPriceClubFromShowcase } from './priceList';

const ZONE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PAYLOAD = {
  slug: 'pixel-game-club',
  club_name: 'Pixel Gaming',
  address: 'Matbuotchilar 17',
  translations: { address: { ru: 'Матбуотчилар 17' } },
  logo_url: null,
  zones: [{ id: ZONE, name: 'VIP', kind: 'pc', price_per_hour: 25000, image_url: null, cpu: 'Intel Core i5-12400F', gpu: 'GeForce RTX 3060' }],
  offers: [{ id: OFFER, title: 'VIP · 2+1 часа', price: 60000, time_window: null }],
  games: [],
};
// 1 December 2026, 09:05 UTC = 14:05 in Tashkent (UTC+5).
const NOW = new Date('2026-12-01T09:05:00Z');
const OPTIONS = { origin: 'https://www.pixelgaming.uz/', now: NOW, isCardImage: () => false };

describe('ymlCatalogDate', () => {
  it('writes the wall clock of the clubs\' time zone as YYYY-MM-DD HH:mm', () => {
    expect(ymlCatalogDate(NOW)).toBe('2026-12-01 14:05');
    expect(ymlCatalogDate(new Date('2026-12-31T19:30:00Z'))).toBe('2027-01-01 00:30');
    expect(ymlCatalogDate(NOW, 'UTC')).toBe('2026-12-01 09:05');
  });
});

describe('priceFeedShop', () => {
  it('names the branch by its address and links the club page', () => {
    const showcase = yandexPriceClubFromShowcase(PAYLOAD)!;
    expect(priceFeedShop(showcase, OPTIONS)).toEqual({
      name: 'Pixel Gaming', company: 'Pixel Gaming, Матбуотчилар 17', url: 'https://www.pixelgaming.uz/club/pixel-game-club', date: '2026-12-01 14:05',
    });
    expect(priceFeedShop({ slug: 'x-club', address: null, club: {} }, OPTIONS)).toMatchObject({ name: 'x-club', company: 'x-club' });
  });
});

describe('buildPriceFeed', () => {
  it('lists the Yandex items with their price cards as pictures and the hardware in the descriptions', () => {
    const feed = buildPriceFeed(PAYLOAD, OPTIONS)!;
    const { club } = yandexPriceClubFromShowcase(PAYLOAD)!;
    const items = buildYandexPriceItems(club).items;
    expect(feed.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog date="2026-12-01 14:05">\n  <shop>\n    <name>Pixel Gaming</name>')).toBe(true);
    expect(feed).toContain('<currency id="UZS" rate="1"/>');
    expect(feed.match(/<offer id="[^"]+" available="true">/g)).toHaveLength(items.length);
    const offerId = yandexItemId('offer', OFFER);
    expect(feed).toContain(`<offer id="${offerId}" available="true">`);
    expect(feed).toMatch(new RegExp(`<picture>https://www\\.pixelgaming\\.uz/api/showcase/price-card/pixel-game-club/${offerId}\\.png\\?v=[0-9a-f]{8}</picture>`));
    expect(feed).toContain('<url>https://www.pixelgaming.uz/club/pixel-game-club</url>');
    expect(feed).toContain('<description>Intel Core i5-12400F, GeForce RTX 3060.</description>');
    expect(feed).not.toContain('<!--');
  });

  it('is null for an unknown or unpublished page', () => {
    expect(buildPriceFeed(null, OPTIONS)).toBeNull();
    expect(buildPriceFeed({ club_name: 'X' }, OPTIONS)).toBeNull();
  });
});
