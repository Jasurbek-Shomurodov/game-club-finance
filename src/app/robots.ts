// /robots.txt — the public site is open to search engines and points at its
// sitemap; the admin host (and any host that is not public) is closed.

import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { isPublicHost, publicSiteOrigin, readPublicSiteConfig } from '@/lib/publicSite';

// The answer depends on the request host, so it cannot be built once.
export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const config = readPublicSiteConfig(process.env);
  const origin = publicSiteOrigin(config);
  if (!origin || !isPublicHost((await headers()).get('host'), config)) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }
  return {
    // Open paths under /api/: the site icon every public page links to (Google's
    // favicon crawler obeys robots.txt), and the price cards (pictures, Yandex
    // Business) and price feed (2GIS) that map listings fetch themselves.
    rules: {
      userAgent: '*',
      allow: ['/', '/api/logo-icon', '/api/showcase/price-card/', '/api/showcase/price-feed/'],
      disallow: ['/api/'],
    },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
