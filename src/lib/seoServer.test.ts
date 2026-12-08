import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicBrand, PublicShowcase } from '@/lib/showcase';

const requestHeaders = new Map<string, string>();
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }) }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'uz',
  getTranslations: async () => (key: string, values?: Record<string, string | number>) => {
    if (key === 'seo.title') return `${values?.name} — Toshkentdagi kompyuter klubi`;
    if (key === 'seo.brandTitle') return `${values?.name} — ${values?.count === 1 ? 'Toshkentdagi kompyuter klubi' : 'Toshkentdagi kompyuter klublari'}: narxlar`;
    if (key === 'seo.clubTitle') return `${values?.name} kompyuter klubi · ${values?.branch}, Toshkent`;
    if (key === 'prices.metaTitle') return `Narxlar — ${values?.brand} (${values?.count}), Toshkent: ${values?.packages === 'yes' ? 'soat va paketlar' : 'soat narxi'}`;
    if (key === 'prices.metaDescription') return `${values?.brand}, Toshkent: bir soat narxi — ${values?.clubs}.`;
    if (key === 'prices.metaClub') return `${values?.club} — ${values?.price} dan`;
    if (key === 'pricesDescription') return 'Zonalar bo‘yicha soatlik tariflar';
    if (key === 'currency') return "so'm";
    return 'Default tagline';
  },
}));

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value ?? '');
  return import('./seoServer');
}

const club = { club_name: 'Pixel Gaming', slug: 'pixel-game-club', tagline: null, headline: '🎮 Play', hero_image_url: null, logo_url: null, games: [{ image_url: 'https://cdn.example/game.jpg' }] } as unknown as PublicShowcase;
const brand = { slug: 'pixel-gaming', name: 'Pixel Gaming', tagline: null, hero_image_url: null, clubs: [club] } as unknown as PublicBrand;

describe('public page metadata', () => {
  beforeEach(() => {
    requestHeaders.clear();
    vi.unstubAllEnvs();
  });

  it('puts the landing brand at the root and other brands at their own address', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    expect(seo.brandPath('pixel-gaming')).toBe('/');
    expect(seo.brandPath('other')).toBe('/brand/other');
    expect(seo.clubPath('a')).toBe('/club/a');
  });

  it('uses the configured public origin, else the request host', async () => {
    expect(await (await load({ PUBLIC_SITE_HOSTS: 'pixelgaming.uz,www.pixelgaming.uz' })).siteOrigin()).toBe('https://www.pixelgaming.uz');
    requestHeaders.set('host', 'localhost:3000');
    expect(await (await load({ PUBLIC_SITE_HOSTS: '' })).siteOrigin()).toBe('http://localhost:3000');
  });

  it('keeps only an address language in internal links', async () => {
    const seo = await load({});
    expect(await seo.localizedHref('/club/a')).toBe('/club/a');
    requestHeaders.set('x-app-locale', 'uz');
    expect(await seo.localizedHref('/club/a')).toBe('/club/a?lang=uz');
  });

  it('makes brand, club and plain pages indexable with a canonical address', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    const brandMeta = await seo.brandMetadata(brand);
    expect(brandMeta).toMatchObject({ title: 'Pixel Gaming — Toshkentdagi kompyuter klubi: narxlar', description: 'Default tagline', robots: { index: true }, alternates: { canonical: '/?lang=uz', languages: { ru: '/', uz: '/?lang=uz', en: '/?lang=en', 'x-default': '/' } }, verification: { google: expect.any(String), yandex: expect.any(String) }, openGraph: { locale: 'uz_UZ' } });
    const clubMeta = await seo.clubMetadata(club);
    expect(clubMeta).toMatchObject({ description: 'Play', alternates: { canonical: '/club/pixel-game-club?lang=uz' } });
    expect(await seo.plainPublicMetadata('Privacy', 'Intro', '/privacy')).toMatchObject({ alternates: { canonical: '/privacy?lang=uz' }, robots: { index: true } });
  });

  it('previews brand and club pages with the branded card in the page language, never a stock photo', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    const brandMeta = await seo.brandMetadata({ ...brand, hero_image_url: 'https://images.unsplash.com/hero.jpg' } as PublicBrand);
    const brandCard = { url: '/og/brand/pixel-gaming/uz.png', width: 1200, height: 630, alt: brandMeta.title };
    expect(brandMeta.openGraph?.images).toEqual([brandCard]);
    expect(brandMeta.twitter).toMatchObject({ card: 'summary_large_image', images: [brandCard] });
    const clubMeta = await seo.clubMetadata(club);
    const clubCard = { url: '/og/club/pixel-game-club/uz.png', width: 1200, height: 630, alt: 'Pixel Gaming — Toshkentdagi kompyuter klubi' };
    expect(clubMeta.openGraph?.images).toEqual([clubCard]);
    expect(clubMeta.twitter).toMatchObject({ images: [clubCard] });
    // A plain page has no card of its own.
    expect((await seo.plainPublicMetadata('Privacy', 'Intro', '/privacy')).openGraph?.images).toBeUndefined();
  });

  it('names the search phrase, the place and the club count in titles', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    // One club or several: the brand title follows the count.
    expect((await seo.brandMetadata({ ...brand, clubs: [club, club] } as PublicBrand)).title).toBe('Pixel Gaming — Toshkentdagi kompyuter klublari: narxlar');
    // A club without a branch keeps the plain title; with one, the branch tells the brand's clubs apart.
    expect((await seo.clubMetadata(club)).title).toBe('Pixel Gaming — Toshkentdagi kompyuter klubi');
    const branchMeta = await seo.clubMetadata({ ...club, branch_name: 'Chilonzor' } as PublicShowcase);
    expect(branchMeta.title).toBe('Pixel Gaming kompyuter klubi · Chilonzor, Toshkent');
    expect(branchMeta.openGraph).toMatchObject({ title: 'Pixel Gaming kompyuter klubi · Chilonzor, Toshkent' });
  });

  it('names the prices page by its clubs and what an hour costs in each, with the brand\'s card', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    const zone = (price: number | null) => ({ id: 'z', kind: 'pc', name: 'Standard', pc_count: 10, price_per_hour: price });
    const square = { ...club, slug: 'square', branch_name: 'Chilonzor', zones: [zone(15000)], offers: [] } as unknown as PublicShowcase;
    const algoritm = { ...club, slug: 'algoritm', branch_name: 'Algoritm', zones: [zone(12000)], offers: [{ id: 'o', title: 'Standard · 3 hours', description: null, badge: null, price: 30000, time_window: null }] } as unknown as PublicShowcase;
    const empty = { ...club, slug: 'empty', zones: [zone(null)], offers: [] } as unknown as PublicShowcase;
    const meta = await seo.pricesMetadata({ ...brand, clubs: [square, empty, algoritm] } as PublicBrand);
    expect(meta).toMatchObject({
      title: 'Narxlar — Pixel Gaming (2), Toshkent: soat va paketlar',
      description: 'Pixel Gaming, Toshkent: bir soat narxi — Chilonzor — 15 000 so\'m dan; Algoritm — 12 000 so\'m dan.',
      robots: { index: true },
      alternates: { canonical: '/prices?lang=uz', languages: { ru: '/prices', uz: '/prices?lang=uz', en: '/prices?lang=en', 'x-default': '/prices' } },
    });
    expect(meta.openGraph?.images).toEqual([{ url: '/og/brand/pixel-gaming/uz.png', width: 1200, height: 630, alt: meta.title }]);
    // Only specials without an hourly rate: the plain description, and no packages promised unless priced.
    const combo = { ...club, slug: 'combo', zones: [], offers: [{ id: 'c', title: 'Pizza night', description: null, badge: null, price: null, time_window: null }] } as unknown as PublicShowcase;
    expect(await seo.pricesMetadata({ ...brand, clubs: [combo] } as PublicBrand)).toMatchObject({ title: 'Narxlar — Pixel Gaming (1), Toshkent: soat narxi', description: 'Zonalar bo‘yicha soatlik tariflar' });
  });

  it('links the prices page only from the landing brand, and only when a club has prices', async () => {
    const seo = await load({ PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming' });
    const priced = { ...club, zones: [{ id: 'z', kind: 'pc', name: 'Standard', pc_count: 10, price_per_hour: 15000 }], offers: [] } as unknown as PublicShowcase;
    expect(await seo.pricesPageHref({ slug: 'pixel-gaming', clubs: [priced] })).toBe('/prices');
    requestHeaders.set('x-app-locale', 'en');
    expect(await seo.pricesPageHref({ slug: 'pixel-gaming', clubs: [priced] })).toBe('/prices?lang=en');
    expect(await seo.pricesPageHref({ slug: 'other-brand', clubs: [priced] })).toBeNull();
    expect(await seo.pricesPageHref({ slug: 'pixel-gaming', clubs: [{ ...priced, zones: [] } as PublicShowcase] })).toBeNull();
    expect(await seo.pricesPageHref(null)).toBeNull();
  });
});
