import { getTranslations } from 'next-intl/server';
import { ArrowDown, Milestone, MonitorPlay, Phone, Send } from 'lucide-react';
import { lowestHourlyPrice, mapLinks, telHref, totalConsoleCount, totalPcCount, type PublicShowcase } from '@/lib/showcase';
import { BookingButton } from './BookingButton';
import { CountUp } from './CountUp';
import { GameBrowser } from './GameBrowser';
import { PhotoGallery } from './PhotoGallery';
import { HeroBackdrop, Marquee, SectionTitle, StatGrid, ZoneGrid, riseDelay, type Stat } from './ShowcaseParts';
import { AmenityList, FindUs, PriceTable, RatingBadge, bookingClubs, hasPrices } from './ShowcaseInfo';
import { ShowcaseFooter } from './ShowcaseFooter';
import { ShowcaseNav } from './ShowcaseNav';
import { ShowcaseActionBar } from './ShowcaseActionBar';
import { ShowcaseFaq } from './ShowcaseFaq';
import { clubFaqFacts } from '@/lib/showcaseFaq';
import { SectionTiles, firstImage } from './ShowcaseSections';
import { localizedHref } from '@/lib/seoServer';

/** The public page of one club: /club/<slug>. */
export async function ShowcaseView({ showcase, pricesHref = null }: {
  showcase: PublicShowcase;
  /** The prices page of the brand this club belongs to (pricesPageHref); null when there is none. */
  pricesHref?: string | null;
}) {
  const t = await getTranslations('publicShowcase');
  const tc = await getTranslations('common');
  const allClubsHref = await localizedHref('/');
  const pcCount = totalPcCount(showcase.zones);
  const consoleCount = totalConsoleCount(showcase.zones);
  const pcZones = showcase.zones.filter((zone) => zone.kind === 'pc');
  const playstationZones = showcase.zones.filter((zone) => zone.kind === 'playstation');
  const fromPrice = lowestHourlyPrice(showcase.zones);
  const phoneLink = telHref(showcase.phone);
  const booking = bookingClubs([showcase]);
  const priced = hasPrices(showcase);
  // Without Telegram there is nothing to book through: the main action is a call.
  const callCta = booking.length === 0 && phoneLink ? { href: phoneLink, label: t('call') } : null;
  const bookButton = (className: string, icon = true) => (booking.length > 0 ? (
    <BookingButton clubs={booking} className={className}>
      {icon && <Send size={18} aria-hidden="true" />} {t('bookTelegram')}
    </BookingButton>
  ) : undefined);

  const navLinks = [
    showcase.games.length > 0 ? { href: '#games', label: t('navGames') } : null,
    pcZones.length > 0 ? { href: '#zones', label: t('navZones') } : null,
    playstationZones.length > 0 ? { href: '#playstation', label: t('navPlaystation') } : null,
    priced ? { href: '#prices', label: t('navPrices') } : null,
    showcase.gallery.length > 0 ? { href: '#photos', label: t('galleryTitle') } : null,
    clubFaqFacts(showcase).length > 0 ? { href: '#faq', label: t('faq.nav') } : null,
    { href: '#contacts', label: t('navContacts') },
  ].filter((link): link is { href: string; label: string } => link !== null);

  const stats = ([
    pcCount > 0 ? { value: <CountUp value={pcCount} />, label: t('statPcs') } : null,
    consoleCount > 0 ? { value: <CountUp value={consoleCount} />, label: t('statConsoles') } : null,
    showcase.games.length > 0 ? { value: <CountUp value={showcase.games.length} />, label: t('statGames') } : null,
    fromPrice !== null
      ? { value: <><CountUp value={fromPrice} format="grouped" /><span className="ml-1 text-xs font-semibold text-white/60 sm:text-base">{tc('currency')}</span></>, label: t('statFromPrice') }
      : null,
    showcase.opening_hours ? { value: showcase.opening_hours, label: t('statHours') } : null,
  ] as Array<Stat | null>).filter((stat): stat is Stat => stat !== null);

  // The section a visitor is sent to must exist: a club with only consoles has no "#zones".
  const secondaryCta = pcZones.length > 0
    ? { href: '#zones', label: t('seePcs') }
    : playstationZones.length > 0
      ? { href: '#playstation', label: t('seeConsoles') }
      : { href: '#contacts', label: t('howToFind') };
  const headline = showcase.headline ?? showcase.club_name;
  // Under a headline the line names the club; when the club name is the headline it is not repeated.
  const keywordLine = !showcase.headline
    ? t('hero.clubKeywordPlain')
    : showcase.branch_name
      ? t('hero.clubKeywordBranch', { name: showcase.club_name, branch: showcase.branch_name })
      : t('hero.clubKeyword', { name: showcase.club_name });
  const sectionTiles = [
    showcase.games.length > 0 ? { href: '#games', label: t('navGames'), image: firstImage(showcase.games, []) } : null,
    pcZones.length > 0 ? { href: '#zones', label: t('navZones'), image: firstImage([], pcZones) } : null,
    playstationZones.length > 0 ? { href: '#playstation', label: t('navPlaystation'), image: firstImage([], playstationZones) } : null,
    priced ? { href: '#prices', label: t('navPrices'), image: firstImage([], showcase.zones) } : null,
    showcase.gallery.length > 0 ? { href: '#photos', label: t('galleryTitle'), image: showcase.gallery[0] } : null,
  ].filter((tile): tile is { href: string; label: string; image: string | null } => tile !== null);
  const directionsHref = mapLinks(showcase)?.yandex ?? null;

  return (
    <div id="top" className="sc-root relative min-h-screen pb-24 sm:pb-0">
      <ShowcaseNav
        clubName={showcase.club_name}
        links={navLinks}
        cta={callCta}
        action={bookButton('sc-cta inline-flex min-h-10 items-center rounded-xl px-4 text-sm font-semibold text-white', false)}
      />

      <section className="relative isolate flex min-h-[100svh] items-center overflow-hidden pb-20 pt-28">
        <HeroBackdrop imageUrl={showcase.hero_image_url} />

        <div className="mx-auto w-full max-w-7xl px-4 text-center sm:px-6 lg:px-8">
          <p className="sc-rise sc-glass mb-6 inline-flex items-center gap-2.5 rounded-full px-4 py-1.5 text-sm font-medium text-white/80" style={riseDelay(0.05)}>
            <span className="sc-pulse-dot h-2 w-2 rounded-full bg-lime-400" aria-hidden="true" />
            {showcase.opening_hours ? t('openHours', { hours: showcase.opening_hours }) : t('welcome')}
          </p>

          <h1 className="sc-rise sc-display mx-auto max-w-5xl text-[2.6rem] font-black leading-[1.02] text-white sm:text-7xl lg:text-8xl" style={riseDelay(0.15)}>
            <span className="sc-gradient-text">{headline}</span>{' '}
            {/* What a search asks for, inside the heading: "Pixel Gaming gaming club · Chilanzar". */}
            <span className="sc-rise sc-display mt-4 block text-lg font-semibold uppercase tracking-[0.3em] text-white/60 sm:text-xl" style={riseDelay(0.25)}>
              {keywordLine}
            </span>
          </h1>

          <p className="sc-rise mx-auto mt-6 max-w-2xl text-base leading-7 text-white/70 sm:text-lg sm:leading-8" style={riseDelay(0.35)}>
            {showcase.tagline ?? t('defaultTagline')}
          </p>

          {(showcase.landmark || showcase.rating) && (
            <div className="sc-rise mt-5 flex flex-wrap items-center justify-center gap-3 text-sm text-white/80" style={riseDelay(0.4)}>
              <RatingBadge club={showcase} />
              {showcase.landmark && (
                <span className="inline-flex items-center gap-1.5"><Milestone size={15} className="text-violet-300" aria-hidden="true" /> {showcase.landmark}</span>
              )}
            </div>
          )}

          <div className="sc-rise mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center" style={riseDelay(0.45)}>
            {bookButton('sc-cta inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-base font-semibold text-white')}
            {callCta && (
              <a href={callCta.href} className="sc-cta inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-base font-semibold text-white">
                <Phone size={18} aria-hidden="true" />
                {callCta.label}
              </a>
            )}
            <a
              href={secondaryCta.href}
              className="sc-glass inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-base font-semibold text-white transition-colors hover:bg-white/10"
            >
              <MonitorPlay size={18} aria-hidden="true" />
              {secondaryCta.label}
            </a>
          </div>

          <StatGrid stats={stats} className="sc-rise mx-auto mt-14 max-w-4xl" style={riseDelay(0.6)} />
        </div>

        <a href={showcase.games.length > 0 ? '#games' : '#contacts'} className="sc-scroll-cue absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full p-2 text-white/60 hover:text-white" aria-label={t('scrollDown')}>
          <ArrowDown size={22} aria-hidden="true" />
        </a>
      </section>

      <div className="relative -mt-8 pb-4 sm:-mt-12">
        <SectionTiles tiles={sectionTiles} label={t('sectionsLabel')} />
      </div>

      <Marquee items={showcase.games.map((game) => game.title)} />

      {showcase.games.length > 0 && (
        <section id="games" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="pointer-events-none absolute left-1/2 top-24 h-72 w-[40rem] max-w-full -translate-x-1/2 rounded-full bg-violet-600/20 blur-[120px]" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl">
            <SectionTitle eyebrow={t('gamesEyebrow')} title={t('gamesTitle')} description={t('gamesDescription', { count: showcase.games.length })} />
            <GameBrowser games={showcase.games} />
          </div>
        </section>
      )}

      {pcZones.length > 0 && (
        <section id="zones" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="pointer-events-none absolute right-0 top-1/3 h-96 w-96 rounded-full bg-violet-500/10 blur-[120px]" aria-hidden="true" />
          <div className="pointer-events-none absolute bottom-0 left-0 h-96 w-96 rounded-full bg-violet-600/10 blur-[120px]" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl">
            <SectionTitle eyebrow={t('zonesEyebrow')} title={t('zonesTitle')} description={t('zonesDescription', { count: pcCount })} />
            <ZoneGrid zones={pcZones} />
          </div>
        </section>
      )}

      {playstationZones.length > 0 && (
        <section id="playstation" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="pointer-events-none absolute left-0 top-1/4 h-96 w-96 rounded-full bg-violet-600/15 blur-[120px]" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl">
            <SectionTitle eyebrow={t('playstationEyebrow')} title={t('playstationTitle')} description={t('playstationDescription', { count: consoleCount })} />
            <ZoneGrid zones={playstationZones} />
          </div>
        </section>
      )}

      {priced && (
        <section id="prices" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="relative mx-auto max-w-5xl">
            <SectionTitle eyebrow={t('offersEyebrow')} title={t('pricesTitle')} description={t('pricesDescription')} />
            <PriceTable club={showcase} heading="h3" />
          </div>
        </section>
      )}

      {showcase.gallery.length > 0 && (
        <section id="photos" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="relative mx-auto max-w-7xl">
            <SectionTitle eyebrow={t('galleryEyebrow')} title={t('galleryTitle')} />
            <PhotoGallery photos={showcase.gallery} clubName={showcase.club_name} />
          </div>
        </section>
      )}

      {showcase.amenities.length > 0 && (
        <section id="amenities" className="relative scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="relative mx-auto max-w-5xl">
            <SectionTitle eyebrow={t('amenitiesEyebrow')} title={t('amenitiesTitle')} />
            <AmenityList amenities={showcase.amenities} />
          </div>
        </section>
      )}

      <ShowcaseFaq club={showcase} id="faq" />

      <section id="contacts" className="relative scroll-mt-16 px-4 pb-16 pt-12 sm:px-6 sm:pb-24 lg:px-8">
        <div className="relative mx-auto max-w-6xl">
          <SectionTitle eyebrow={t('navContacts')} title={`${t('contactsTitle')} ${showcase.club_name}`} description={t('contactsDescription')} />
          <FindUs club={showcase} booking={booking} />
        </div>
      </section>

      <ShowcaseActionBar booking={booking} clubSlug={showcase.slug} directionsHref={directionsHref} phoneHref={phoneLink} />

      <ShowcaseFooter
        name={showcase.club_name}
        logoUrl={showcase.logo_url}
        description={showcase.tagline}
        hours={showcase.opening_hours}
        phone={showcase.phone}
        email={showcase.email}
        socials={{ telegram: showcase.telegram_url, instagram: showcase.instagram_url, youtube: showcase.youtube_url }}
        pages={[
          { href: '#top', label: t('footerHome') },
          ...navLinks.filter((link) => link.href !== '#contacts'),
          ...(pricesHref ? [{ href: pricesHref, label: t('footerPrices') }] : []),
          { href: allClubsHref, label: t('footerAllClubs') },
        ]}
        help={[
          { href: '#contacts', label: t('howToFind') },
          ...(showcase.telegram_url ? [{ href: showcase.telegram_url, label: t('bookTelegram'), external: true }] : []),
        ]}
        locations={showcase.address ? [{ label: null, clubName: showcase.club_name, address: showcase.address, yandexMapsUrl: showcase.yandex_maps_url, googleMapsUrl: showcase.google_maps_url }] : []}
      />
    </div>
  );
}
