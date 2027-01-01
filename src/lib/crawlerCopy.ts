/**
 * Stored copies of the public pages. A public page rendered on a visit costs
 * up to half a second of server CPU (billed as Vercel Active CPU), and AI and
 * search crawlers come back all day. Crawlers, and people who picked no
 * language and are not signed in, get the same page from a stored copy
 * instead (src/app/api/page-copy/route.ts); "open now" is worked out again in
 * the browser (OpenStatusBadge). Someone with a language cookie or a session
 * gets a fresh render. Saving a public page clears the copies (PUBLIC_SHOWCASE_TAG).
 */
import { PRICES_PATH } from '@/lib/pricesPage';
import { LOCALE_PARAM, isSupportedLocale, localeFromAcceptLanguage, type SupportedLocale } from '@/lib/locale';

export const PAGE_COPY_PATH = '/api/page-copy';
/** Marks the copy's own read of the page, so the proxy renders it instead of answering with a copy again. */
export const PAGE_COPY_HEADER = 'x-page-copy';
/** On the address a person is sent to when the copy cannot be read: the proxy renders the page itself. */
export const FRESH_PAGE_PARAM = 'fresh';
/** Seconds a copy is reused when no save clears it sooner. */
export const PAGE_COPY_TTL = 6 * 60 * 60;

const CRAWLER = /(?<!cu)bot\b|crawler|spider|externalagent|externalhit|externalfetcher|webindexer|anthropic-ai|cohere-|omgili|google-extended/i;

/** Whether a visitor names itself as a crawler or link previewer. */
export function isCrawler(userAgent: string | null | undefined): boolean {
  return CRAWLER.test(userAgent ?? '');
}

/** The pages that have copies: the landing page, prices, privacy and each club and brand page. */
export function hasPageCopy(pathname: string): boolean {
  return pathname === '/' || pathname === PRICES_PATH || pathname === '/privacy' || /^\/(?:club|brand)\/[a-z0-9-]{1,80}$/.test(pathname);
}

export interface PageCopyRequest {
  path: string;
  /** The ?lang= of the address: the page's own links keep it. */
  addressLocale: SupportedLocale | null;
  /** The language the page is written in. */
  locale: SupportedLocale;
}

/**
 * The address of the copy a crawler's request reads: "/api/page-copy/uz/club/x"
 * for "?lang=uz", "/api/page-copy/auto-uz/club/x" for a preferred language. Every
 * other query parameter is ignored, so endless addresses share one copy. It is all
 * in the path because a rewritten request still shows its original query.
 */
export function pageCopyPath(pathname: string, search: URLSearchParams, acceptLanguage: string | null): string {
  const lang = search.get(LOCALE_PARAM);
  const language = isSupportedLocale(lang) ? lang : `auto-${localeFromAcceptLanguage(acceptLanguage)}`;
  return `${PAGE_COPY_PATH}/${language}${pathname === '/' ? '' : pathname}`;
}

/** Reads the path built by `pageCopyPath` (after PAGE_COPY_PATH); null when it names no page that has a copy. */
export function parsePageCopyPath(segments: readonly string[]): PageCopyRequest | null {
  const [language = '', ...rest] = segments;
  const locale = language.replace(/^auto-/, '');
  const path = `/${rest.join('/')}`;
  return hasPageCopy(path) && isSupportedLocale(locale) ? { path, addressLocale: language === locale ? locale : null, locale } : null;
}
