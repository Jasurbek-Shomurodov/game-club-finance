import 'server-only';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { headers } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';
import { PAGE_COPY_HEADER } from '@/lib/crawlerCopy';
import { parsePublicBrand, parsePublicShowcase, type PublicBrand, type PublicShowcase } from '@/lib/showcase';

/** Tag on every cached public page read; saving a showcase or brand clears it. */
export const PUBLIC_SHOWCASE_TAG = 'public-showcase';

/** Seconds a public page read is reused when nothing clears it sooner. */
const PUBLIC_SHOWCASE_TTL = 60;

/**
 * Anonymous client for the public pages. Uses the anon key without cookies, so
 * a visitor's session never changes what the page shows.
 */
function anonymousClient(url: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

type PublicRpc = 'get_public_showcase' | 'get_public_brand';

async function callPublicRpc(rpc: PublicRpc, slug: string, databaseUrl: string): Promise<unknown> {
  const supabase = anonymousClient(databaseUrl);
  if (!supabase) return null;
  const { data, error } = await supabase.rpc(rpc, { p_slug: slug });
  if (error) throw new Error(`${rpc} failed: ${error.message}`);
  return data;
}

/**
 * Whether this render becomes the stored copy of a page (src/lib/crawlerCopy.ts),
 * shown to nearly every visitor for hours.
 */
async function isPageCopyRender(): Promise<boolean> {
  try {
    return (await headers()).has(PAGE_COPY_HEADER);
  } catch (error) {
    unstable_rethrow(error);
    return false; // No request: a script or a test.
  }
}

/**
 * The raw payload of a public RPC, shared by every visitor and language for a
 * minute. The database round trip is most of a public page's server time.
 * A failed call throws so it is not cached; the caller reads it as "not found".
 *
 * The Data Cache lives on disk (`.next/cache`) and outlasts a build, so the
 * database's address is part of the key: a build pointed at another database
 * (the browser suite's fake one) never serves a page cached from the real one.
 */
const cachedPublicRpc = unstable_cache(
  callPublicRpc,
  ['public-showcase-rpc'],
  { revalidate: PUBLIC_SHOWCASE_TTL, tags: [PUBLIC_SHOWCASE_TAG] },
);

function readPublicRpc(rpc: PublicRpc, slug: string): Promise<unknown> {
  return cachedPublicRpc(rpc, slug, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
}

/**
 * A page's read. A stored copy's render asks the database itself: the cache
 * answers with an expired payload once more while it refreshes, and outlives a
 * deployment, so a price changed by a migration would stay old in the copy for
 * hours. There a failed read throws, so a half-read page is never stored; on a
 * visitor's own render it reads as "not found".
 */
async function readForPage(rpc: PublicRpc, slug: string): Promise<unknown> {
  if (await isPageCopyRender()) return callPublicRpc(rpc, slug, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  return readPublicRpc(rpc, slug).catch(() => null);
}

export async function fetchPublicShowcase(slug: string, locale: string): Promise<PublicShowcase | null> {
  const data = await readForPage('get_public_showcase', slug);
  return parsePublicShowcase(data, locale);
}

/**
 * The unparsed payload of a published club page, for readers that need what
 * the page parser drops (every language's text, the offers' order): the
 * Yandex Maps price-card route. Null when unknown or unpublished; throws when
 * the read itself failed, so the caller can tell an outage from a missing page.
 */
export async function fetchPublicShowcasePayload(slug: string): Promise<unknown> {
  return readPublicRpc('get_public_showcase', slug);
}

/** A brand with no published club is not a page: it reads as not found (117). */
export async function fetchPublicBrand(slug: string, locale: string): Promise<PublicBrand | null> {
  const data = await readForPage('get_public_brand', slug);
  const brand = parsePublicBrand(data, locale);
  return brand && brand.clubs.length > 0 ? brand : null;
}
