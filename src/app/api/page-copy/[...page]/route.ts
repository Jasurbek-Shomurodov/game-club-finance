// The stored copy of a public page that crawlers get (src/lib/crawlerCopy.ts).
// The proxy sends them here; the address in their request stays the page's own.

import { unstable_cache } from 'next/cache';
import { LOCALE_PARAM } from '@/lib/locale';
import { PAGE_COPY_HEADER, PAGE_COPY_TTL, parsePageCopyPath } from '@/lib/crawlerCopy';
import { isPublicHost, readPublicSiteConfig } from '@/lib/publicSite';
import { PUBLIC_SHOWCASE_TAG } from '@/lib/supabase/publicShowcase';

export const dynamic = 'force-dynamic';

/** The page answered with something other than a page: a 404 or a redirect. Thrown, so it is never stored. */
class NotAPage extends Error {
  constructor(readonly status: number, readonly location: string | null) {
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
      signal: AbortSignal.timeout(20_000),
    });
    if (page.status !== 200) throw new NotAPage(page.status, page.headers.get('location'));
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
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-cache' } });
  } catch (error) {
    if (error instanceof NotAPage && error.status === 404) return new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
    if (error instanceof NotAPage && error.location && error.status >= 300 && error.status < 400) {
      return new Response(null, { status: error.status, headers: { Location: error.location } });
    }
    console.error('[page-copy] could not read the page', { path: asked.path, error: error instanceof Error ? error.message : String(error) });
    return new Response('Unavailable', { status: 503, headers: { 'Retry-After': '600' } });
  }
}
