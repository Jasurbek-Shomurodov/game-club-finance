import { revalidateTag } from 'next/cache';
import { after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { PUBLIC_SHOWCASE_TAG, fetchPublicBrand } from '@/lib/supabase/publicShowcase';
import { INDEXNOW_ENDPOINT, indexNowPayload } from '@/lib/indexNow';
import { pricesPageFacts } from '@/lib/pricesPage';
import { landingBrandSlug, publicSiteOrigin, readPublicSiteConfig } from '@/lib/publicSite';

/** Asks Bing and Yandex to recrawl the public pages. Best effort: a failure only means they find the change later. */
async function pingSearchEngines() {
  const config = readPublicSiteConfig(process.env);
  const origin = publicSiteOrigin(config);
  if (!origin) return;
  const brand = await fetchPublicBrand(landingBrandSlug(config), 'ru');
  await fetch(INDEXNOW_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    // /prices only when the sitemap lists it: some club has a price list.
    body: JSON.stringify(indexNowPayload(
      origin,
      brand?.clubs.map((club) => club.slug) ?? [],
      brand ? pricesPageFacts(brand).clubs.length > 0 : false,
    )),
  }).catch(() => undefined);
}

/**
 * Whether the signed-in user may edit some club's public page: an owner of a
 * club, or a member granted the `showcase` feature (the same rule as the
 * showcase pages, `current_user_can_access_club_feature`). Null when the
 * check itself failed.
 */
async function canEditSomeShowcase(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<boolean | null> {
  const { data: memberships, error } = await supabase
    .from('club_memberships')
    .select('club_id, role')
    .eq('user_id', userId);
  if (error) return null;
  const rows = (memberships ?? []) as { club_id: string; role: string | null }[];
  if (rows.some((row) => row.role === 'owner')) return true;
  for (const row of rows) {
    const { data: allowed, error: accessError } = await supabase.rpc('current_user_can_access_club_feature', {
      p_club_id: row.club_id,
      p_feature_key: 'showcase',
    });
    if (accessError) return null;
    if (allowed === true) return true;
  }
  return false;
}

/**
 * Clears the cached public page reads after an owner saves a showcase or brand
 * page, so the public site shows the change on the next visit instead of
 * within the cache's minute, and asks search engines to recrawl them (IndexNow).
 * Only someone who can edit a public page may: an owner of a club or a member
 * granted the Public page (`showcase`); anyone else gets 403 and nothing is
 * cleared or pinged (SHOW, qa 2026-12-12).
 */
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const allowed = await canEditSomeShowcase(supabase, user.id);
  if (allowed === null) {
    console.error('[showcase-refresh] access check failed', { userId: user.id });
    return Response.json({ code: 'SERVER_ERROR' }, { status: 500 });
  }
  if (!allowed) return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  revalidateTag(PUBLIC_SHOWCASE_TAG, { expire: 0 });
  after(pingSearchEngines);
  return new Response(null, { status: 204 });
}
