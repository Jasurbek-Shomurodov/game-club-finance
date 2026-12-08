import { describe, expect, it } from 'vitest';
import type { PublicBrand, PublicShowcase } from '@/lib/showcase';
import { brandPageJsonLd, breadcrumbJsonLd, clubCity, clubPageJsonLd, languageAlternates, localizedPath, offerCatalogJsonLd, openGraphLocale, openingHoursSpecification, pricesPageJsonLd, serializeJsonLd, snippetText, streetAddress } from './seo';

const club: PublicShowcase = {
  club_name: 'Pixel Gaming',
  logo_url: 'https://cdn.example/logo.jpg',
  slug: 'pixel-game-club',
  headline: 'Your gaming home',
  tagline: '🎮 Powerful PCs\n\nand fast monitors',
  hero_image_url: 'https://cdn.example/hero.jpg',
  address: 'Matbuotchilar 17',
  phone: '+998 90 917 66 99',
  email: null,
  opening_hours: '24/7',
  telegram_url: 'https://t.me/pixel',
  instagram_url: 'https://instagram.com/pixel',
  youtube_url: null,
  yandex_maps_url: 'https://yandex.uz/maps/org/pixel/1/',
  google_maps_url: null,
  branch_name: null,
  landmark: null,
  amenities: [],
  gallery: [],
  rating: null,
  games: [],
  zones: [
    { id: 'a', kind: 'pc', name: 'Standard', pc_count: 33, price_per_hour: 10000, image_url: null } as PublicShowcase['zones'][number],
    { id: 'b', kind: 'playstation', name: 'PS5', pc_count: 2, price_per_hour: 50000, image_url: '/playstation/ps5.png' } as PublicShowcase['zones'][number],
  ],
  offers: [],
};

describe('snippetText', () => {
  it('drops emoji and line breaks', () => {
    expect(snippetText(club.tagline)).toBe('Powerful PCs and fast monitors');
    expect(snippetText('  ')).toBeNull();
  });

  it('cuts long text at a word boundary', () => {
    const cut = snippetText('word '.repeat(60));
    expect(cut!.length).toBeLessThanOrEqual(160);
    expect(cut).toMatch(/word…$/);
  });
});

describe('openingHoursSpecification', () => {
  it('reads round-the-clock and daily ranges', () => {
    expect(openingHoursSpecification('24/7')?.[0]).toMatchObject({ opens: '00:00', closes: '23:59' });
    expect(openingHoursSpecification('10:00 – 02:00')?.[0]).toMatchObject({ opens: '10:00', closes: '02:00' });
    expect(openingHoursSpecification('by appointment')).toBeUndefined();
  });
});

describe('club JSON-LD', () => {
  it('describes the club as a local business', () => {
    const data = clubPageJsonLd(club, 'https://www.pixelgaming.uz/club/pixel-game-club');
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': ['EntertainmentBusiness', 'InternetCafe'],
      name: 'Pixel Gaming',
      telephone: '+998 90 917 66 99',
      address: { streetAddress: 'Matbuotchilar 17', addressLocality: 'Ташкент', addressRegion: 'Ташкент', addressCountry: 'UZ' },
      areaServed: { '@type': 'City', name: 'Ташкент' },
      knowsLanguage: ['ru', 'uz', 'en'],
      hasMap: 'https://yandex.uz/maps/org/pixel/1/',
      priceRange: '10 000–50 000 UZS',
      makesOffer: { price: 10000, priceCurrency: 'UZS' },
    });
    // Built-in console pictures are site paths, not absolute image URLs.
    expect(data.image).toEqual(['https://cdn.example/hero.jpg']);
    expect(data).not.toHaveProperty('email');
  });

  it('lists the organization, website and clubs for a brand', () => {
    const brand = { slug: 'pixel-gaming', name: 'Pixel Gaming', tagline: null, hero_image_url: null, phone: null, email: null, opening_hours: null, telegram_url: null, telegram_channel_url: null, telegram_group_url: null, instagram_url: null, youtube_url: null, clubs: [club] } satisfies PublicBrand;
    const data = brandPageJsonLd(brand, 'https://www.pixelgaming.uz/', (slug) => `https://www.pixelgaming.uz/club/${slug}`, null);
    const graph = data['@graph'] as Array<Record<string, unknown>>;
    expect(graph.map((node) => node['@type'])).toEqual(['Organization', 'WebSite', ['EntertainmentBusiness', 'InternetCafe']]);
    expect(graph[2]).toMatchObject({
      url: 'https://www.pixelgaming.uz/club/pixel-game-club',
      parentOrganization: { '@id': 'https://www.pixelgaming.uz/#organization', name: 'Pixel Gaming' },
    });
    // The organization names its clubs by the same @id the club nodes carry.
    expect(graph[0]).toMatchObject({ '@id': 'https://www.pixelgaming.uz/#organization', subOrganization: [{ '@id': 'https://www.pixelgaming.uz/club/pixel-game-club#club' }] });
    expect(graph[2]['@id']).toBe('https://www.pixelgaming.uz/club/pixel-game-club#club');
    expect(graph[1]).toMatchObject({ '@type': 'WebSite', inLanguage: ['ru', 'uz', 'en'], publisher: { '@id': 'https://www.pixelgaming.uz/#organization' } });
  });

  it('writes the city in the page language', () => {
    const brand = { slug: 'pixel-gaming', name: 'Pixel Gaming', tagline: null, hero_image_url: null, phone: null, email: null, opening_hours: null, telegram_url: null, telegram_channel_url: null, telegram_group_url: null, instagram_url: null, youtube_url: null, clubs: [{ ...club, address: 'Toshkent, Matbuotchilar ko‘chasi, 17' }] } satisfies PublicBrand;
    const graph = brandPageJsonLd(brand, 'https://www.pixelgaming.uz/', (slug) => `https://www.pixelgaming.uz/club/${slug}`, null, 'uz')['@graph'] as Array<Record<string, unknown>>;
    expect(graph[2].address).toEqual({ '@type': 'PostalAddress', streetAddress: 'Matbuotchilar ko‘chasi, 17', addressLocality: 'Toshkent', addressRegion: 'Toshkent', addressCountry: 'UZ' });
    expect(clubPageJsonLd({ ...club, address: '17 Matbuotchilar St, Tashkent' }, 'https://x/club/a', 'en').address)
      .toMatchObject({ streetAddress: '17 Matbuotchilar St', addressLocality: 'Tashkent' });
    expect([clubCity('ru'), clubCity('uz'), clubCity('en'), clubCity()]).toEqual(['Ташкент', 'Toshkent', 'Tashkent', 'Ташкент']);
  });

  it('points to the Google Maps place first and lists both map places', () => {
    const data = clubPageJsonLd({ ...club, google_maps_url: 'https://maps.app.goo.gl/pixel' }, 'https://x/club/a');
    expect(data.hasMap).toBe('https://maps.app.goo.gl/pixel');
    expect(data.sameAs).toEqual(expect.arrayContaining(['https://yandex.uz/maps/org/pixel/1/', 'https://maps.app.goo.gl/pixel']));
    expect(clubPageJsonLd({ ...club, yandex_maps_url: null }, 'https://x/club/a')).not.toHaveProperty('hasMap');
  });

  it('carries the price list as an offer catalog', () => {
    const data = clubPageJsonLd(club, 'https://x/club/a', 'en');
    expect(data.hasOfferCatalog).toEqual({
      '@type': 'OfferCatalog',
      name: 'Prices',
      itemListElement: [
        { '@type': 'Offer', name: 'Standard — 1 hour', price: 10000, priceCurrency: 'UZS', unitText: 'HOUR' },
        { '@type': 'Offer', name: 'PS5 — 1 hour', price: 50000, priceCurrency: 'UZS', unitText: 'HOUR' },
      ],
    });
    // The single cheapest hour stays as it was.
    expect(data.makesOffer).toMatchObject({ '@type': 'Offer', price: 10000, unitText: 'HOUR' });
  });
});

describe('offerCatalogJsonLd', () => {
  const offer = (fields: Partial<PublicShowcase['offers'][number]>): PublicShowcase['offers'][number] => ({ id: 'o', title: 'Night', description: null, badge: null, price: 50000, time_window: null, ...fields });

  it('lists each priced zone hour and each priced package', () => {
    const catalog = offerCatalogJsonLd({
      zones: [club.zones[0], { ...club.zones[1], price_per_hour: null }],
      offers: [
        offer({ title: 'VIP · 3 часа', description: '  Три часа\nв VIP  ' }),
        offer({ title: 'Standard · 1 час', price: 15000, time_window: '18:00 – 06:00' }),
        offer({ title: 'Free tea', price: null }),
        offer({ title: 'Gift', price: 0 }),
      ],
    }, 'ru');
    expect(catalog).toEqual({
      '@type': 'OfferCatalog',
      name: 'Цены',
      itemListElement: [
        { '@type': 'Offer', name: 'Standard — 1 час', price: 10000, priceCurrency: 'UZS', unitText: 'HOUR' },
        { '@type': 'Offer', name: 'VIP · 3 часа', description: 'Три часа в VIP', price: 50000, priceCurrency: 'UZS' },
        { '@type': 'Offer', name: 'Standard · 1 час (18:00 – 06:00)', price: 15000, priceCurrency: 'UZS' },
      ],
    });
  });

  it('is left out when nothing has a price', () => {
    expect(offerCatalogJsonLd({ zones: [], offers: [offer({ price: null })] })).toBeUndefined();
    expect(clubPageJsonLd({ ...club, zones: [], offers: [] }, 'https://x/club/a')).not.toHaveProperty('hasOfferCatalog');
  });
});

describe('streetAddress', () => {
  it('drops the city at either end, in every language', () => {
    expect(streetAddress('Ташкент, ул. Матбуотчилар, 17')).toBe('ул. Матбуотчилар, 17');
    expect(streetAddress('г. Ташкент, ул. Матбуотчилар, 17')).toBe('ул. Матбуотчилар, 17');
    expect(streetAddress('Toshkent, Matbuotchilar ko‘chasi, 17')).toBe('Matbuotchilar ko‘chasi, 17');
    expect(streetAddress('Toshkent sh., Matbuotchilar ko‘chasi, 17')).toBe('Matbuotchilar ko‘chasi, 17');
    expect(streetAddress('17 Matbuotchilar St, Tashkent')).toBe('17 Matbuotchilar St');
    expect(streetAddress('17 Matbuotchilar St, tashkent city')).toBe('17 Matbuotchilar St');
  });

  it('keeps a street that only contains the word and an address that is only the city', () => {
    expect(streetAddress('Ташкентская ул., 5')).toBe('Ташкентская ул., 5');
    expect(streetAddress('Tashkent')).toBe('Tashkent');
    expect(streetAddress('  Matbuotchilar 17 ')).toBe('Matbuotchilar 17');
  });
});

describe('breadcrumbJsonLd', () => {
  it('numbers the trail from the home page', () => {
    expect(breadcrumbJsonLd([
      { name: 'Главная', url: 'https://www.pixelgaming.uz/' },
      { name: 'Pixel Gaming · Чиланзар', url: 'https://www.pixelgaming.uz/club/algoritm' },
    ])).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: 'https://www.pixelgaming.uz/' },
        { '@type': 'ListItem', position: 2, name: 'Pixel Gaming · Чиланзар', item: 'https://www.pixelgaming.uz/club/algoritm' },
      ],
    });
  });
});

describe('pricesPageJsonLd', () => {
  it('gathers each listed club\'s price list under the page, named and linked to the club', () => {
    const bare = { ...club, zones: [{ ...club.zones[0], price_per_hour: null }], offers: [] } as PublicShowcase;
    const data = pricesPageJsonLd(
      { name: 'Цены компьютерных клубов Pixel Gaming в Ташкенте', url: 'https://www.pixelgaming.uz/prices' },
      [
        { club, name: 'Pixel Gaming · Чиланзар', url: 'https://www.pixelgaming.uz/club/algoritm' },
        // A club with nothing priced in the catalog adds no empty list.
        { club: bare, name: 'Empty', url: 'https://www.pixelgaming.uz/club/empty' },
      ],
      'ru',
    );
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@type': 'OfferCatalog',
      name: 'Цены компьютерных клубов Pixel Gaming в Ташкенте',
      url: 'https://www.pixelgaming.uz/prices',
      itemListElement: [{
        '@type': 'OfferCatalog',
        name: 'Pixel Gaming · Чиланзар',
        url: 'https://www.pixelgaming.uz/club/algoritm',
        itemListElement: [
          { '@type': 'Offer', name: 'Standard — 1 час', price: 10000, priceCurrency: 'UZS', unitText: 'HOUR' },
          { '@type': 'Offer', name: 'PS5 — 1 час', price: 50000, priceCurrency: 'UZS', unitText: 'HOUR' },
        ],
      }],
    });
  });
});

describe('serializeJsonLd', () => {
  it('cannot close the script tag', () => {
    expect(serializeJsonLd({ name: '</script><script>x' })).not.toContain('</script>');
  });
});

describe('openGraphLocale', () => {
  it('maps app languages', () => {
    expect([openGraphLocale('ru'), openGraphLocale('uz'), openGraphLocale('en')]).toEqual(['ru_RU', 'uz_UZ', 'en_US']);
  });
});

describe('language addresses', () => {
  it('keeps Russian at the plain address and puts other languages in ?lang=', () => {
    expect(localizedPath('/', 'ru')).toBe('/');
    expect(localizedPath('/club/a', 'uz')).toBe('/club/a?lang=uz');
    expect(languageAlternates('/club/a')).toEqual({ ru: '/club/a', uz: '/club/a?lang=uz', en: '/club/a?lang=en', 'x-default': '/club/a' });
  });
});
