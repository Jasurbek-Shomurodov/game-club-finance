// Route: /prices — public, no sign-in. Every club's price list of the landing
// brand on one page, for searches such as "компьютерный клуб цены". Each club's
// prices keep their home on its own page; this page links there.

import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ArrowRight, ArrowUpRight, Clock, MapPin, Send } from 'lucide-react';
import { BookingButton } from '@/components/showcase/BookingButton';
import { JsonLd } from '@/components/showcase/JsonLd';
import { MapChooser } from '@/components/showcase/MapChooser';
import { ShowcaseFaq } from '@/components/showcase/ShowcaseFaq';
import { ShowcaseFooter } from '@/components/showcase/ShowcaseFooter';
import { PriceTable, bookingClubs } from '@/components/showcase/ShowcaseInfo';
import { ShowcaseNav } from '@/components/showcase/ShowcaseNav';
import { formatCurrency } from '@/lib/formatters';
import { DEFAULT_LOCALE, isSupportedLocale } from '@/lib/locale';
import { PRICES_PATH, pricesPageFacts } from '@/lib/pricesPage';
import { landingBrandSlug, readPublicSiteConfig } from '@/lib/publicSite';
import { breadcrumbJsonLd, localizedPath, pricesPageJsonLd } from '@/lib/seo';
import { clubPath, localizedHref, pricesMetadata, siteOrigin } from '@/lib/seoServer';
import { brandFaqFacts } from '@/lib/showcaseFaq';
import { brandLogoUrl, clubLabel, mapLinks, type PublicShowcase } from '@/lib/showcase';
import { fetchPublicBrand } from '@/lib/supabase/publicShowcase';

// The visitor's language picks the texts; the read itself is cached for every visitor.
const loadLandingBrand = cache(async () => fetchPublicBrand(landingBrandSlug(readPublicSiteConfig(process.env)), await getLocale()));

/** "Pixel Gaming · Chilanzar", or the club name when it has no branch. */
const clubHeading = (club: Pick<PublicShowcase, 'club_name' | 'branch_name'>) => (club.branch_name ? `${club.club_name} · ${club.branch_name}` : club.club_name);

export async function generateMetadata(): Promise<Metadata> {
  const brand = await loadLandingBrand();
  if (!brand || pricesPageFacts(brand).clubs.length === 0) return { title: 'Game Club', robots: { index: false } };
  return pricesMetadata(brand);
}

export default async function PricesPage() {
  const brand = await loadLandingBrand();
  const facts = brand ? pricesPageFacts(brand) : null;
  // No published brand, or no club with a price list: there is no page to show.
  if (!brand || !facts || facts.clubs.length === 0) notFound();

  const [t, tc, appLocale, origin, homeHref] = await Promise.all([
    getTranslations('publicShowcase'),
    getTranslations('common'),
    getLocale(),
    siteOrigin(),
    localizedHref('/'),
  ]);
  const locale = isSupportedLocale(appLocale) ? appLocale : DEFAULT_LOCALE;
  const absolute = (path: string) => new URL(path, origin).toString();
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const booking = bookingClubs(brand.clubs, brand.name);
  const hasFaq = brandFaqFacts(brand).length > 0;
  const clubHrefs = await Promise.all(facts.clubs.map((club) => localizedHref(clubPath(club.slug))));
  const mapLabels = { title: t('mapChooserTitle'), yandex: t('mapYandex'), google: t('mapGoogle') };

  const title = t('prices.title', { brand: brand.name, count: facts.clubs.length });
  const introParts = [
    facts.minPrice !== null ? t('prices.introFrom', { price: money(facts.minPrice) }) : null,
    facts.sharedHours ? t('prices.introHours', { count: facts.clubs.length, hours: facts.sharedHours }) : null,
  ].filter((part): part is string => part !== null);
  const intro = introParts.length > 0 ? introParts.join(' ') : t('pricesDescription');

  const navLinks = [
    ...facts.clubs.map((club) => ({ href: `#prices-${club.slug}`, label: clubLabel(club) })),
    ...(hasFaq ? [{ href: '#faq', label: t('faq.nav') }] : []),
  ];
  const breadcrumb = breadcrumbJsonLd([
    { name: t('footerHome'), url: absolute(localizedPath('/', locale)) },
    { name: t('navPrices'), url: absolute(localizedPath(PRICES_PATH, locale)) },
  ]);
  const catalog = pricesPageJsonLd(
    { name: title, url: absolute(localizedPath(PRICES_PATH, locale)) },
    facts.clubs.map((club) => ({ club, name: clubHeading(club), url: absolute(localizedPath(clubPath(club.slug), locale)) })),
    locale,
  );

  return (
    <div id="top" className="sc-root relative min-h-screen">
      <JsonLd data={breadcrumb} />
      <JsonLd data={catalog} />
      <ShowcaseNav
        clubName={brand.name}
        homeHref={homeHref}
        links={navLinks}
        action={booking.length > 0 ? (
          <BookingButton clubs={booking} className="sc-cta inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white">
            {t('bookTelegram')}
            <ArrowRight size={16} aria-hidden="true" className="cta-arrow" />
          </BookingButton>
        ) : undefined}
      />

      <main>
        <header className="mx-auto w-full max-w-5xl px-4 pb-4 pt-24 sm:px-6 sm:pt-28 lg:px-8">
          <p className="sc-eyebrow">{t('navPrices')}</p>
          <h1 className="sc-display mt-3 text-3xl font-black leading-tight text-white sm:text-5xl">{title}</h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-white/75 sm:text-lg">{intro}</p>
        </header>

        {facts.clubs.map((club, index) => {
          const maps = mapLinks(club);
          const canBook = booking.some((entry) => entry.slug === club.slug);
          return (
            <section key={club.slug} id={`prices-${club.slug}`} aria-labelledby={`prices-${club.slug}-title`} className="scroll-mt-20 px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
              <div className="mx-auto max-w-5xl">
                <h2 id={`prices-${club.slug}-title`} className="sc-display text-2xl font-bold text-white sm:text-3xl">{clubHeading(club)}</h2>
                {(club.address || club.opening_hours) && (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm leading-6 text-white/75">
                    {club.address && (
                      <p className="flex min-w-0 items-start gap-2">
                        <MapPin size={16} className="mt-1 shrink-0 text-white/45" aria-hidden="true" />
                        {maps ? <MapChooser address={club.address} links={maps} labels={mapLabels} /> : <span className="min-w-0 break-words">{club.address}</span>}
                      </p>
                    )}
                    {club.opening_hours && (
                      <p className="flex items-center gap-2">
                        <Clock size={16} className="shrink-0 text-white/45" aria-hidden="true" /> {club.opening_hours}
                      </p>
                    )}
                  </div>
                )}
                <div className="mt-6">
                  <PriceTable club={club} heading="h3" />
                </div>
                <div className="mt-6 flex flex-wrap gap-2">
                  {canBook && (
                    <BookingButton
                      clubs={booking}
                      initialSlug={club.slug}
                      ariaLabel={`${t('bookTelegram')}: ${clubLabel(club)}`}
                      className="sc-cta inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white"
                    >
                      <Send size={16} aria-hidden="true" /> {t('bookTelegram')}
                    </BookingButton>
                  )}
                  <a
                    href={clubHrefs[index]}
                    aria-label={t('prices.aboutClubLabel', { club: clubLabel(club) })}
                    className="sc-chip inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold"
                  >
                    {t('prices.aboutClub')} <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                </div>
              </div>
            </section>
          );
        })}

        {/* The brand's questions, shown again; their FAQPage data stays on the home page only. */}
        <ShowcaseFaq brand={brand} id="faq" structuredData={false} />
      </main>

      <ShowcaseFooter
        name={brand.name}
        logoUrl={brandLogoUrl(brand)}
        description={brand.tagline}
        hours={null}
        phone={null}
        email={brand.email}
        socials={{
          telegram: null,
          telegramChannel: brand.telegram_channel_url,
          telegramGroup: brand.telegram_group_url,
          instagram: brand.instagram_url,
          youtube: brand.youtube_url,
        }}
        pages={[
          { href: homeHref, label: t('footerHome') },
          { href: `${homeHref}#locations`, label: t('navLocations') },
          ...facts.clubs.map((club, index) => ({ href: clubHrefs[index], label: clubLabel(club) })),
        ]}
        help={[
          ...(hasFaq ? [{ href: '#faq', label: t('faq.nav') }] : []),
          ...brand.clubs.flatMap((club) => (club.telegram_url ? [{ href: club.telegram_url, label: t('bookTelegramClub', { club: clubLabel(club) }), external: true }] : [])),
        ]}
        locations={brand.clubs.flatMap((club) => (club.address
          ? [{ label: clubLabel(club), clubName: club.club_name, address: club.address, yandexMapsUrl: club.yandex_maps_url, googleMapsUrl: club.google_maps_url, phone: club.phone, hours: club.opening_hours }]
          : []))}
      />
    </div>
  );
}
