import { describe, expect, it } from 'vitest';
import { publicSitemapPages, sitemapXml } from './sitemapXml';

describe('sitemapXml', () => {
  it('links the browser stylesheet and escapes hreflang URLs', () => {
    const xml = sitemapXml([
      { url: 'https://www.pixelgaming.uz/', changeFrequency: 'weekly', priority: 1, alternates: { uz: 'https://www.pixelgaming.uz/?lang=uz&x=1' } },
    ]);
    expect(xml).toMatch(/^<\?xml [^\n]*\?>\n<\?xml-stylesheet type="text\/xsl" href="\/sitemap\.xsl"\?>\n<urlset /);
    expect(xml).toContain('<loc>https://www.pixelgaming.uz/</loc>');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="uz" href="https://www.pixelgaming.uz/?lang=uz&amp;x=1" />');
    expect(xml).toContain('<changefreq>weekly</changefreq>');
    expect(xml).toContain('<priority>1</priority>');
  });

  it('is a valid empty urlset when there are no pages', () => {
    expect(sitemapXml([])).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n</urlset>');
  });
});

describe('publicSitemapPages', () => {
  it('lists the home page, the prices page, each club and the privacy policy', () => {
    expect(publicSitemapPages({ clubSlugs: ['square', 'algoritm'], hasPrices: true })).toEqual([
      { path: '/', changeFrequency: 'weekly', priority: 1 },
      { path: '/prices', changeFrequency: 'weekly', priority: 0.7 },
      { path: '/club/square', changeFrequency: 'weekly', priority: 0.8 },
      { path: '/club/algoritm', changeFrequency: 'weekly', priority: 0.8 },
      { path: '/privacy', changeFrequency: 'yearly', priority: 0.2 },
    ]);
  });

  it('leaves the prices page out while no club has a price list', () => {
    expect(publicSitemapPages({ clubSlugs: [], hasPrices: false }).map((page) => page.path)).toEqual(['/', '/privacy']);
  });
});
