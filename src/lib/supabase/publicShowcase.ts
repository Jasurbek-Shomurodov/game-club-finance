import 'server-only';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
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
  async (rpc: 'get_public_showcase' | 'get_public_brand', slug: string, databaseUrl: string): Promise<unknown> => {
    const supabase = anonymousClient(databaseUrl);
    if (!supabase) return null;
    const { data, error } = await supabase.rpc(rpc, { p_slug: slug });
    if (error) throw new Error(`${rpc} failed: ${error.message}`);
    return data;
  },
  ['public-showcase-rpc'],
  { revalidate: PUBLIC_SHOWCASE_TTL, tags: [PUBLIC_SHOWCASE_TAG] },
);

function readPublicRpc(rpc: 'get_public_showcase' | 'get_public_brand', slug: string): Promise<unknown> {
  return cachedPublicRpc(rpc, slug, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
}

export async function fetchPublicShowcase(slug: string, locale: string): Promise<PublicShowcase | null> {
  const data = await readPublicRpc('get_public_showcase', slug).catch(() => null);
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
  const data = await readPublicRpc('get_public_brand', slug).catch(() => null);
  const brand = parsePublicBrand(data, locale);
  return brand && brand.clubs.length > 0 ? brand : null;
}
