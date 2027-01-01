import { describe, expect, it } from 'vitest';
import { searchWithoutStrayLang, isPublicHost, isPublicPath, normalizeHost, publicSiteOrigin, readPublicSiteConfig, routePublicSite } from './publicSite';

const config = readPublicSiteConfig({
  PUBLIC_SITE_HOSTS: 'pixelgaming.uz, WWW.pixelgaming.uz',
  PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming',
  ADMIN_SITE_URL: 'https://admin.pixelgaming.uz/ignored-path',
});

describe('public site routing', () => {
  it('reads and normalizes the configuration', () => {
    expect(config).toEqual({ hosts: ['pixelgaming.uz', 'www.pixelgaming.uz'], brandSlug: 'pixel-gaming', adminUrl: 'https://admin.pixelgaming.uz' });
    expect(readPublicSiteConfig({ ADMIN_SITE_URL: 'javascript:alert(1)', PUBLIC_SITE_BRAND_SLUG: '../x' })).toEqual({ hosts: [], brandSlug: null, adminUrl: null });
    expect(normalizeHost('Pixelgaming.UZ:443')).toBe('pixelgaming.uz');
  });

  it('shows the brand page at the public root', () => {
    expect(routePublicSite('www.pixelgaming.uz', '/', '', config)).toEqual({ kind: 'rewrite', pathname: '/brand/pixel-gaming' });
  });

  it('serves club and brand pages on the public host', () => {
    expect(routePublicSite('pixelgaming.uz', '/club/chilonzor', '', config)).toEqual({ kind: 'pass' });
    expect(routePublicSite('pixelgaming.uz', '/brand/pixel-gaming', '', config)).toEqual({ kind: 'pass' });
    expect(routePublicSite('pixelgaming.uz', '/privacy', '', config)).toEqual({ kind: 'pass' });
    expect(routePublicSite('www.pixelgaming.uz', '/prices', '?lang=uz', config)).toEqual({ kind: 'pass' });
    expect(routePublicSite('pixelgaming.uz', '/prices-old', '', config)).toMatchObject({ kind: 'redirect' });
    expect(routePublicSite('pixelgaming.uz', '/privacy-admin', '', config)).toMatchObject({ kind: 'redirect' });
  });

  it('serves robots.txt and the sitemap on the public host', () => {
    expect(routePublicSite('www.pixelgaming.uz', '/robots.txt', '', config)).toEqual({ kind: 'pass' });
    expect(routePublicSite('www.pixelgaming.uz', '/sitemap.xml', '', config)).toEqual({ kind: 'pass' });
  });

  it('indexes the www host and tells public hosts apart', () => {
    expect(publicSiteOrigin(config)).toBe('https://www.pixelgaming.uz');
    expect(publicSiteOrigin({ ...config, hosts: ['pixelgaming.uz'] })).toBe('https://pixelgaming.uz');
    expect(publicSiteOrigin({ ...config, hosts: [] })).toBeNull();
    expect(isPublicHost('PixelGaming.uz:443', config)).toBe(true);
    expect(isPublicHost('admin.pixelgaming.uz', config)).toBe(false);
  });

  it('sends admin paths on the public host to the admin host', () => {
    expect(routePublicSite('pixelgaming.uz', '/reports', '?month=2026-10', config))
      .toEqual({ kind: 'redirect', url: 'https://admin.pixelgaming.uz/reports?month=2026-10' });
    expect(routePublicSite('pixelgaming.uz', '/login', '', { ...config, adminUrl: null })).toEqual({ kind: 'redirect', url: '/' });
  });

  it('opens the dashboard at the admin host root', () => {
    expect(routePublicSite('Admin.pixelgaming.uz:443', '/', '', config)).toEqual({ kind: 'redirect', url: '/dashboard' });
    expect(routePublicSite('admin.pixelgaming.uz', '/', '', { ...config, adminUrl: null })).toBeNull();
  });

  it('leaves every other host to the admin app', () => {
    expect(routePublicSite('admin.pixelgaming.uz', '/login', '', config)).toBeNull();
    expect(routePublicSite('game-club-finance.vercel.app', '/', '', config)).toBeNull();
    expect(routePublicSite('game-club-finance.vercel.app', '/reports', '', config)).toBeNull();
    expect(routePublicSite('pixelgaming.uz', '/', '', readPublicSiteConfig({}))).toBeNull();
  });
});

it('tells public pages from admin and sign-in ones by the path alone', () => {
  for (const path of ['/', '/club/pixel', '/brand/pixel-gaming', '/prices', '/privacy']) expect(isPublicPath(path), path).toBe(true);
  for (const path of ['/dashboard', '/closing-stock', '/login', '/clubs', '/prices/old']) expect(isPublicPath(path), path).toBe(false);
});

describe('stray ?lang= addresses on the public site', () => {
  const site = readPublicSiteConfig({ PUBLIC_SITE_HOSTS: 'www.pixelgaming.uz', PUBLIC_SITE_BRAND_SLUG: 'pixel-gaming', ADMIN_SITE_URL: 'https://admin.pixelgaming.uz' });

  it('keeps real language addresses, Russian included, and drops junk', () => {
    expect(searchWithoutStrayLang('')).toBeNull();
    expect(searchWithoutStrayLang('?utm_source=x')).toBeNull();
    expect(searchWithoutStrayLang('?lang=uz')).toBeNull();
    expect(searchWithoutStrayLang('?lang=ru')).toBeNull();
    expect(searchWithoutStrayLang('?lang=en&utm_source=x')).toBeNull();
    expect(searchWithoutStrayLang('?lang=en-Home')).toBe('');
    expect(searchWithoutStrayLang('?lang=')).toBe('');
    expect(searchWithoutStrayLang('?lang=en-Chilanzar&utm_source=x')).toBe('?utm_source=x');
    expect(searchWithoutStrayLang('?lang=en&lang=uz')).toBe('?lang=en');
    expect(searchWithoutStrayLang('?lang=junk&lang=uz')).toBe('?lang=uz');
  });

  it('sends a junk language address of a public page permanently to the clean page (PUB-R46)', () => {
    expect(routePublicSite('www.pixelgaming.uz', '/club/algoritm', '?lang=en-Chilanzar', site)).toEqual({ kind: 'redirect', url: '/club/algoritm', permanent: true });
    expect(routePublicSite('www.pixelgaming.uz', '/', '?lang=en-Home', site)).toEqual({ kind: 'redirect', url: '/', permanent: true });
    expect(routePublicSite('www.pixelgaming.uz', '/', '?lang=en', site)).toEqual({ kind: 'rewrite', pathname: '/brand/pixel-gaming' });
    expect(routePublicSite('www.pixelgaming.uz', '/club/algoritm', '?lang=ru', site)).toEqual({ kind: 'pass' });
  });

  it('leaves admin paths on the public host to the one admin redirect, query and all', () => {
    expect(routePublicSite('www.pixelgaming.uz', '/login', '?lang=xx', site)).toEqual({ kind: 'redirect', url: 'https://admin.pixelgaming.uz/login?lang=xx' });
  });
});
