/** One <url> of /sitemap.xml; alternates map hreflang → absolute URL. */
export interface SitemapEntry {
  url: string;
  changeFrequency?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority?: number;
  lastModified?: string;
  alternates?: Record<string, string>;
}

/** A page of the public site as the sitemap lists it, before the origin and language alternates are added. */
export interface SitemapPage {
  path: string;
  changeFrequency: NonNullable<SitemapEntry['changeFrequency']>;
  priority: number;
}

/**
 * Every page of the public site: the home page, the prices page (only while
 * some club has a price list, else it is a 404), each published club and the
 * privacy policy.
 */
export function publicSitemapPages(input: { clubSlugs: string[]; hasPrices: boolean }): SitemapPage[] {
  return [
    { path: '/', changeFrequency: 'weekly', priority: 1 },
    ...(input.hasPrices ? [{ path: '/prices', changeFrequency: 'weekly' as const, priority: 0.7 }] : []),
    ...input.clubSlugs.map((slug) => ({ path: `/club/${slug}`, changeFrequency: 'weekly' as const, priority: 0.8 })),
    { path: '/privacy', changeFrequency: 'yearly', priority: 0.2 },
  ];
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** The sitemap XML, linked to /sitemap.xsl so browsers show a readable table. */
export function sitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map((entry) => {
    const lines = [`    <loc>${escapeXml(entry.url)}</loc>`];
    for (const [lang, href] of Object.entries(entry.alternates ?? {})) {
      lines.push(`    <xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}" />`);
    }
    if (entry.lastModified) lines.push(`    <lastmod>${escapeXml(entry.lastModified)}</lastmod>`);
    if (entry.changeFrequency) lines.push(`    <changefreq>${entry.changeFrequency}</changefreq>`);
    if (entry.priority !== undefined) lines.push(`    <priority>${entry.priority}</priority>`);
    return `  <url>\n${lines.join('\n')}\n  </url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?xml-stylesheet type="text/xsl" href="/sitemap.xsl"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
