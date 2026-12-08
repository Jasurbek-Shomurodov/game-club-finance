// Route: /club/[slug] — public, no sign-in.

import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ShowcaseView } from '@/components/showcase/ShowcaseView';
import { JsonLd } from '@/components/showcase/JsonLd';
import { DEFAULT_LOCALE, isSupportedLocale } from '@/lib/locale';
import { breadcrumbJsonLd, clubPageJsonLd, localizedPath } from '@/lib/seo';
import { clubMetadata, clubPath, siteOrigin } from '@/lib/seoServer';
import { fetchPublicShowcase } from '@/lib/supabase/publicShowcase';

// The visitor's language picks the headline and description; cached per request.
const loadShowcase = cache(async (slug: string) => fetchPublicShowcase(decodeURIComponent(slug), await getLocale()));

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const showcase = await loadShowcase((await params).slug);
  if (!showcase) return { title: 'Game Club', robots: { index: false } };
  return clubMetadata(showcase);
}

export default async function PublicClubPage({ params }: PageProps) {
  const showcase = await loadShowcase((await params).slug);
  if (!showcase) notFound();
  const origin = await siteOrigin();
  const appLocale = await getLocale();
  const locale = isSupportedLocale(appLocale) ? appLocale : DEFAULT_LOCALE;
  const t = await getTranslations('publicShowcase');
  const absolute = (path: string) => new URL(path, origin).toString();
  const url = absolute(clubPath(showcase.slug));
  const breadcrumb = breadcrumbJsonLd([
    { name: t('footerHome'), url: absolute(localizedPath('/', locale)) },
    { name: showcase.branch_name ? `${showcase.club_name} · ${showcase.branch_name}` : showcase.club_name, url: absolute(localizedPath(clubPath(showcase.slug), locale)) },
  ]);
  return (
    <>
      <JsonLd data={clubPageJsonLd(showcase, url, locale)} />
      <JsonLd data={breadcrumb} />
      <ShowcaseView showcase={showcase} />
    </>
  );
}
