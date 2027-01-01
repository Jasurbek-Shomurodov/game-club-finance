/**
 * Host-based split between the public site (pixelgaming.uz) and the admin app
 * (admin.pixelgaming.uz), both served by this one deployment. Configured with
 * server-only environment variables; with none set every host is the admin
 * app, exactly as before.
 *
 *   PUBLIC_SITE_HOSTS       comma-separated public hostnames, e.g. "pixelgaming.uz,www.pixelgaming.uz"
 *   PUBLIC_SITE_BRAND_SLUG  brand page shown at the site root of every host but the admin one (default "pixel-gaming")
 *   ADMIN_SITE_URL          where admin paths on a public host are sent, e.g. "https://admin.pixelgaming.uz"
 */
import { DASHBOARD_PATH } from '@/lib/routes';
import { LOCALE_PARAM, isSupportedLocale } from '@/lib/locale';

/** Brand shown at the site root when PUBLIC_SITE_BRAND_SLUG is not set. */
export const DEFAULT_LANDING_BRAND_SLUG = 'pixel-gaming';

/** The brand page the site root (/) shows on every host. */
export function landingBrandSlug(config: PublicSiteConfig): string {
  return config.brandSlug ?? DEFAULT_LANDING_BRAND_SLUG;
}

export interface PublicSiteConfig {
  hosts: string[];
  brandSlug: string | null;
  adminUrl: string | null;
}

export type PublicSiteRoute =
  | { kind: 'rewrite'; pathname: string }
  | { kind: 'pass' }
  | { kind: 'redirect'; url: string; permanent?: boolean };

export function readPublicSiteConfig(env: Record<string, string | undefined>): PublicSiteConfig {
  const hosts = (env.PUBLIC_SITE_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const slug = env.PUBLIC_SITE_BRAND_SLUG?.trim().toLowerCase();
  let adminUrl: string | null = null;
  try {
    const parsed = env.ADMIN_SITE_URL ? new URL(env.ADMIN_SITE_URL) : null;
    adminUrl = parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.origin : null;
  } catch {
    adminUrl = null;
  }
  return { hosts, brandSlug: slug && /^[a-z0-9-]+$/.test(slug) ? slug : null, adminUrl };
}

/** "Pixelgaming.uz:443" → "pixelgaming.uz". */
export function normalizeHost(host: string | null | undefined): string {
  return (host ?? '').trim().toLowerCase().replace(/:\d+$/, '');
}

const PUBLIC_PREFIXES = ['/club/', '/brand/'];
/** Standalone public pages and the search-engine files, matched exactly. */
export const PUBLIC_PAGES = ['/prices', '/privacy', '/robots.txt', '/sitemap.xml', '/sitemap.xsl', '/indexnow-key.txt'];

/** Whether a path is a page of the public site; every other one is the admin app's or the sign-in's. */
export function isPublicPath(pathname: string): boolean {
  return pathname === '/' || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix)) || PUBLIC_PAGES.includes(pathname);
}

/** Whether a request host is one of the public site hosts. */
export function isPublicHost(host: string | null | undefined, config: PublicSiteConfig): boolean {
  return config.hosts.includes(normalizeHost(host));
}

/**
 * The one address search engines should index: the www host when it is
 * configured (the bare domain redirects there), otherwise the first host.
 */
export function publicSiteOrigin(config: PublicSiteConfig): string | null {
  const host = config.hosts.find((candidate) => candidate.startsWith('www.')) ?? config.hosts[0];
  return host ? `https://${host}` : null;
}

/**
 * A public page's address with a ?lang= that is no language (junk such as
 * "en-Home", or empty) removed, or null when the address needs no change. A
 * repeated lang keeps its first real language. The proxy sends such addresses
 * permanently to the clean one, so Google drops them instead of listing them
 * as alternates. `?lang=ru` stays: it is a real language, canonical to the
 * plain path.
 */
export function searchWithoutStrayLang(search: string): string | null {
  const params = new URLSearchParams(search);
  const langs = params.getAll(LOCALE_PARAM);
  if (langs.length === 0 || (langs.length === 1 && isSupportedLocale(langs[0]))) return null;
  const lang = langs.find((value) => isSupportedLocale(value));
  params.delete(LOCALE_PARAM);
  if (lang) params.set(LOCALE_PARAM, lang);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/**
 * What a public host does with a path: the root shows the brand page, club and
 * brand pages pass through, and every admin path goes to the admin host (or
 * the public root when no admin host is configured). The admin host's root
 * opens the dashboard, since the public pages carry no sign-in link. Null for
 * any other host and path.
 */
export function routePublicSite(host: string, pathname: string, search: string, config: PublicSiteConfig): PublicSiteRoute | null {
  if (!isPublicHost(host, config)) {
    const isAdminHost = config.adminUrl !== null && normalizeHost(host) === normalizeHost(new URL(config.adminUrl).host);
    return isAdminHost && pathname === '/' ? { kind: 'redirect', url: DASHBOARD_PATH } : null;
  }
  const isPublicPage = isPublicPath(pathname);
  const cleanSearch = isPublicPage ? searchWithoutStrayLang(search) : null;
  // Defence only: a public page's path has one leading slash, so the target stays on this host.
  if (cleanSearch !== null) return { kind: 'redirect', url: `${pathname.replace(/^[/\\]+/, '/')}${cleanSearch}`, permanent: true };
  if (pathname === '/' && config.brandSlug) return { kind: 'rewrite', pathname: `/brand/${config.brandSlug}` };
  if (isPublicPage) return { kind: 'pass' };
  return { kind: 'redirect', url: config.adminUrl ? `${config.adminUrl}${pathname}${search}` : '/' };
}
