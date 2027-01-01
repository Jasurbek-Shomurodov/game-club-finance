// The stored copy of a public page that crawlers and most people get (src/lib/crawlerCopy.ts).
// The proxy sends them here; the address in their request stays the page's own.

import { unstable_cache } from 'next/cache';
import { LOCALE_PARAM } from '@/lib/locale';
import { FRESH_PAGE_PARAM, PAGE_COPY_HEADER, PAGE_COPY_TTL, isCrawler, parsePageCopyPath } from '@/lib/crawlerCopy';
import { isPublicHost, readPublicSiteConfig } from '@/lib/publicSite';
import { PUBLIC_SHOWCASE_TAG } from '@/lib/supabase/publicShowcase';

export const dynamic = 'force-dynamic';

/** As on the page itself: a browser never shows a kept copy after a language switch or a new deployment. */
const NOT_KEPT = 'private, no-cache, no-store, max-age=0, must-revalidate';

/** The page answered with something other than a page: a 404 or a redirect. Thrown, so it is never stored. */
class NotAPage extends Error {
  constructor(readonly status: number, readonly location: string | null, readonly html: string) {
    super(`The page answered ${status}`);
  }
}

/** On Next's list of readers that need title, canonical and og: tags inside <head>; for others it may stream them into the body. */
const COPY_USER_AGENT = 'PageCopy/1.0 (like Twitterbot)';

/**
 * The page's HTML as a visitor with no cookies gets it. The build is part of
 * the key: a page names its build's scripts, and the store outlasts a deployment.
 */
const storedPage = unstable_cache(
  async (url: string, acceptLanguage: string, build: string): Promise<string> => {
    const page = await fetch(url, {
      headers: { [PAGE_COPY_HEADER]: build || '1', 'accept-language': acceptLanguage, accept: 'text/html', 'user-agent': COPY_USER_AGENT },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (page.status !== 200) throw new NotAPage(page.status, page.headers.get('location'), await page.text());
    return page.text();
  },
  ['crawler-page-copy'],
  { revalidate: PAGE_COPY_TTL, tags: [PUBLIC_SHOWCASE_TAG] },
);

export async function GET(request: Request, { params }: { params: Promise<{ page: string[] }> }) {
  const asked = parsePageCopyPath((await params).page);
  const host = request.headers.get('host');
  if (!asked || !host || !isPublicHost(host, readPublicSiteConfig(process.env))) return new Response('Not found', { status: 404 });

  const url = new URL(asked.path, `${request.headers.get('x-forwarded-proto')?.split(',')[0] ?? 'https'}://${host}`);
  if (asked.addressLocale) url.searchParams.set(LOCALE_PARAM, asked.addressLocale);
  try {
    const html = await storedPage(url.toString(), asked.locale, process.env.VERCEL_DEPLOYMENT_ID ?? '');
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': NOT_KEPT } });
  } catch (error) {
    // The page's own 404, in the public site's look (PUB-R03).
    if (error instanceof NotAPage && error.status === 404) {
      return new Response(error.html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': NOT_KEPT } });
    }
    if (error instanceof NotAPage && error.location && error.status >= 300 && error.status < 400) {
      return new Response(null, { status: error.status, headers: { Location: error.location } });
    }
    console.error('[page-copy] could not read the page', { path: asked.path, error: error instanceof Error ? error.message : String(error) });
    // A person is sent to the page itself; a crawler can come back later.
    if (!isCrawler(request.headers.get('user-agent'))) {
      url.searchParams.set(FRESH_PAGE_PARAM, '1');
      return new Response(null, { status: 307, headers: { Location: `${url.pathname}${url.search}`, 'Cache-Control': 'no-store' } });
    }
    return new Response('Unavailable', { status: 503, headers: { 'Retry-After': '600' } });
  }
}
