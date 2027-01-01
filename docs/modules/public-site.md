# Public site (pixelgaming.uz): requirements

| | |
|---|---|
| Routes | `/` (landing brand page), `/brand/<slug>`, `/club/<slug>`, `/prices` (every club's prices), `/privacy`, `/robots.txt`, `/sitemap.xml` (+ `/sitemap.xsl`), `/indexnow-key.txt`, `/og/<brand|club>/<slug>/<ru|uz|en>.png` (link-preview cards); every page accepts `?lang=uz` / `?lang=en` (Russian at the plain path); in-page hashes `#club-<slug>`, `#prices-<slug>` (on `/prices`), `#sec-<name>`, `#games`, `#zones`, `#playstation`, `#prices`, `#photos`, `#faq`, `#contacts`, `#locations`, `#top` |
| Area and nav | Public, outside the admin app; no sidebar. Served on `PUBLIC_SITE_HOSTS` (`pixelgaming.uz`, `www.pixelgaming.uz`) and on the admin host at the same paths |
| Who | Anyone, signed in or not. No sign-in link. Reads only `get_public_showcase` / `get_public_brand` RPCs of published pages |
| Code | `src/app/(public)/*` (`layout`, `page`, `club/[slug]`, `brand/[slug]`, `prices/page`, `privacy`, `error`, `not-found`, `showcase.css`); `src/components/showcase/*` (`BrandView`, `ShowcaseView`, `BookingButton`, `MapChooser`, `MapFrame`, `GameBrowser`, `ClubTabs`, `PhotoGallery`, `ShowcaseNav`, `ShowcaseActionBar`, `ShowcaseFooter`, `ShowcaseInfo`, `ShowcaseFaq`, `ShowcaseParts`, `ShowcaseSections`, `JsonLd`, `BrandJsonLd`); `src/app/robots.ts`, `src/app/sitemap.xml/route.ts`, `src/app/og/[kind]/[slug]/[file]/route.ts`; `src/lib/{showcase,showcaseFaq,seo,seoServer,publicSite,locale,sitemapXml,indexNow,ogCard,ogCardImage,pricesPage}.ts`; `src/lib/supabase/publicShowcase.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` (component files modified in the working tree were read from `HEAD`) |

## Purpose

Tells a visitor where the clubs are, whether they are open, what an hour
costs, what hardware and games they have, and gets them to book through
Telegram, get directions or call in one tap.

## Requirements

### Routing, domains and caching

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R01 | On a public host `/` renders the brand page of `PUBLIC_SITE_BRAND_SLUG` (default `pixel-gaming`) without login; `/club/*`, `/brand/*` and `PUBLIC_PAGES` pass; any other path redirects to `ADMIN_SITE_URL` + path + query | `src/proxy.ts`, `lib/publicSite.ts` | `src/proxyPublicSite.test.ts`, `src/lib/publicSite.test.ts` |
| PUB-R02 | `/` (any host) shows the landing brand; when that brand is not published it redirects to `/login` | `(public)/page.tsx` | `src/proxy.test.ts` |
| PUB-R03 | An unknown or unpublished `/club/<slug>` or `/brand/<slug>` is a 404 in the public site's own look with a "Back home" link to the localized `/`; never the admin sign-in | `(public)/not-found.tsx`, `club/[slug]/page.tsx`, `brand/[slug]/page.tsx` | `e2e: PUB-001` |
| PUB-R04 | A render error shows the public error card with a Retry button (`reset`); when the root layout itself fails, the plain screen of SHELL-R68 shows instead, in three languages with a reload button and nothing of the admin app (since 1 Jan 2027) | `(public)/error.tsx`, `src/app/global-error.tsx` | `e2e: PUB-006` (root); gap (card) |
| PUB-R05 | Public data reads are cached 60 s per slug under `PUBLIC_SHOWCASE_TAG` (shared by every visitor and language); an admin save clears the tag through `/api/showcase/refresh` (except in a stored copy's render, PUB-R48) | `lib/supabase/publicShowcase.ts` | `src/lib/supabase/publicShowcase.test.ts`, `src/app/api/showcase/refresh/route.test.ts` |
| PUB-R06 | A brand with no published club, or a failed RPC, reads as not found (except in a stored copy's render, PUB-R48) | `lib/supabase/publicShowcase.ts` | `src/lib/supabase/publicShowcase.test.ts` |
| PUB-R07 | Public pages ship only the `common`, `publicShowcase` and `privacy` message namespaces (proxy sets `x-site-section`) | `src/proxy.ts`, `lib/locale.ts` | `src/lib/locale.test.ts` |
| PUB-R08 | On phones and tablets (`(hover: none), (max-width: 767px)`) live blurs, blend modes and repainting animations are off; only the standard `backdrop-filter` is written | `(public)/showcase.css` | gap |
| PUB-R09 | The public pages do not export the admin install manifest; they keep the club or brand logo as icon | `(public)/layout.tsx`, `lib/appInstall.ts` | `src/lib/appInstall.test.ts` |

### Locales

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R10 | Language: `?lang=` (copied by the proxy into `x-app-locale`, client copies dropped) wins over the `locale` cookie and Accept-Language; Russian lives at the plain path, Uzbek and English at `?lang=uz` / `?lang=en` | `src/proxy.ts`, `src/i18n.ts`, `lib/seo.ts` (`localizedPath`) | `src/lib/locale.test.ts`, `src/lib/seo.test.ts` |
| PUB-R11 | Headline, tagline, branch, landmark, address, zone names and offers show in the visitor's language, falling back to Russian then the plain value (`pickLocalized`, `parsePublicShowcase`, `parsePublicBrand`) | `lib/showcase.ts` | `src/lib/showcasePublic.test.ts`, `src/lib/showcase.test.ts` |
| PUB-R12 | A dark `LanguageSwitcher` (RU, UZ, EN) sits in the top bar and on `/privacy`; internal links keep only the address language (`localizedHref`); the server re-renders on language change (`LocaleServerRefresh`) | `ShowcaseNav.tsx`, `privacy/page.tsx`, `lib/seoServer.ts` | `src/lib/seoServer.test.ts` |
| PUB-R46 | On a `PUBLIC_SITE_HOSTS` host, a public page (`/`, `/club/*`, `/brand/*`, `PUBLIC_PAGES`) whose `?lang=` is no language (junk such as `en-Home`, or empty) gets a 301 to the same path on the same host without it, other parameters kept; a repeated `lang` keeps its first real language; `?lang=ru`, admin paths and the admin host are untouched | `lib/publicSite.ts` (`searchWithoutStrayLang`), `src/proxy.ts` | `src/lib/publicSite.test.ts`, `src/proxyPublicSite.test.ts` |

### Brand page (`/` and `/brand/<slug>`)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R13 | Top bar (4rem, transparent then frosted): brand name links `#top`; section links Prices, Zones, Games, Find us, FAQ only when some club has that content; on phones the links are in a Sections menu; booking button when any club has Telegram | `BrandView.tsx`, `ShowcaseNav.tsx` | `e2e: PUB-002` |
| PUB-R14 | Hero: "N clubs across the city" pill; the `<h1>` holds the brand name and, as a smaller second line, the search phrase `hero.brandKeyword` ("компьютерные клубы в Ташкенте", one club: "компьютерный клуб в Ташкенте"); tagline (or default), facts line from `brandInsights`: PCs, consoles, games, "from <min price> UZS" (`formatCurrency`), each only when non-zero | `BrandView.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| PUB-R15 | One quick card per club (`#locations`): photo (hero, else first gallery, else zone image), Google rating badge (opens the place), Open now / Closed now from `openStatus`, rendered with the page and worked out again in the browser every minute (`OpenStatusBadge`, so a stored copy stays right), logo, club and branch name, address as a `MapChooser`, landmark, hours, chips (from price, PCs, consoles, top GPU, max Hz from `clubInsights`), and actions Book (Telegram), Route (map chooser), Call (`tel:`), plus "Prices and details" that opens that club below | `BrandView.tsx` (`QuickClubCard`) | `src/lib/showcase.test.ts`, `src/components/showcase/OpenStatusBadge.test.tsx` |
| PUB-R16 | Club switch (`ClubTabs`): sticky tabs under the top bar, one per club (label plus address and hours); `#club-<slug>` opens that club and scrolls to it; `#sec-<name>` scrolls to that section of the open club; the hash is updated with `replaceState` | `ClubTabs.tsx` | gap |
| PUB-R17 | Each club panel: open status, club name, headline, "Full page" link to the localized `/club/<slug>`, then sections Prices (`PriceTable`), Hardware (`ZoneGrid`), Games (`GameBrowser`), Photos (`PhotoGallery`), Amenities, Find us (`FindUs`), each only when it has content | `BrandView.tsx` (`ClubPanel`) | gap |
| PUB-R18 | Brand FAQ compares the clubs (prices per club, locations, hours only when shared) and is also emitted as FAQPage JSON-LD | `ShowcaseFaq.tsx`, `lib/showcaseFaq.ts` | `src/lib/showcaseFaq.test.ts` |
| PUB-R19 | Footer: brand wordmark and logo, tagline, email, socials (Telegram channel, group, Instagram, YouTube), Pages (Home, Locations, sections, and "Price list" `footerPrices` to the localized `/prices` when this is the landing brand and some club has prices: `pricesPageHref`), Help (FAQ, "Book in <club>" per club), each club's address (map chooser), phone and hours, and a Privacy link | `ShowcaseFooter.tsx`, `BrandView.tsx`, `lib/seoServer.ts` (`pricesPageHref`) | `src/lib/seoServer.test.ts`, `e2e: PUB-004` |

### Club page (`/club/<slug>`)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R20 | Top bar links: Games, Zones, PlayStation, Prices, Photos, FAQ (each only with content), Contacts; action is the booking button, or a Call link when the club has no Telegram but has a phone | `ShowcaseView.tsx` | `e2e: PUB-002` |
| PUB-R21 | Hero: "Open <hours>" or welcome pill; the `<h1>` holds the headline (or club name) and a second line under it: `hero.clubKeyword` "Компьютерный клуб <name>" (`hero.clubKeywordBranch` adds " · <branch>" when the club has one), or, when the club name is already the headline, `hero.clubKeywordPlain` "Компьютерный клуб в Ташкенте"; tagline (or default), rating badge and landmark, Book / Call CTA, a secondary CTA to the first existing section (PCs, else consoles, else contacts), stats with count-up: PCs, consoles, games, from price + currency, hours | `ShowcaseView.tsx`, `lib/showcase.ts` (`totalPcCount`, `totalConsoleCount`, `lowestHourlyPrice`) | `src/lib/showcase.test.ts`, `e2e: PUB-002` |
| PUB-R22 | Below the hero: section tiles with images, a marquee of game titles, then sections Games, Zones (PC), PlayStation, Prices, Photos, Amenities (each only with content), FAQ, Contacts; `scroll-mt` keeps headings below the bar | `ShowcaseView.tsx`, `ShowcaseSections.tsx` | `e2e: PUB-003` |
| PUB-R23 | Prices table: one row per zone, single hour first then packages in display order, day and night rates as columns, the saving of a package against single hours (never negative), offers without a zone as specials, "—" for missing cells | `ShowcaseInfo.tsx` (`PriceTable`), `lib/showcase.ts` | `src/lib/showcasePublic.test.ts`, `e2e: PUB-003` |
| PUB-R24 | Zone cards (`ZoneGrid`): photo, name, count, hourly price, specs (PC: CPU, GPU, RAM, monitor, peripherals; PlayStation: console, controllers, TV) | `ShowcaseParts.tsx` | `e2e: PUB-003` |
| PUB-R25 | Game browser: search by title, genre chips (when more than one genre), status line (installed count, found count, no match), 12 covers until "Show all" (filters show every match) | `GameBrowser.tsx` | gap |
| PUB-R26 | Photo gallery: first photo large, the rest in a grid; tapping opens a full-screen viewer with previous/next buttons and arrow keys | `PhotoGallery.tsx` | gap |
| PUB-R27 | Club FAQ ("Questions and answers") from the club's data: price, consoles, hours, booking, address, games; questions without an answer are left out; FAQPage JSON-LD | `ShowcaseFaq.tsx`, `lib/showcaseFaq.ts` | `src/lib/showcaseFaq.test.ts` |
| PUB-R28 | Contacts (`FindUs`): address, landmark, hours, phone (`formatPhone`, `tel:` link), Book, Yandex and Google buttons, Call, and an embedded map (`MapFrame`, shimmer until drawn) | `ShowcaseInfo.tsx`, `MapFrame.tsx` | gap |
| PUB-R29 | Footer: logo, tagline, hours, phone, email, socials (Telegram, Instagram, YouTube), Pages (Home, sections, "Price list" to the localized `/prices` when the club is one of the landing brand's and that page exists, "All clubs" to the localized `/`), Help (How to find us, Book), address with map chooser, Privacy link | `ShowcaseView.tsx`, `ShowcaseFooter.tsx`, `club/[slug]/page.tsx` | `e2e: PUB-004` |

### Booking, maps and phone actions

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R30 | Book button opens a dialog: club choice (when several), zone (Any or a zone name), Today / Tomorrow (Today disabled when no hour is left), start time from `bookingTimeSlots` (next full hour in Tashkent today, every hour tomorrow), duration 1, 2, 3, 5, 7 h (default 2), people 1 to 10 (default 1), and a live preview of the message | `BookingButton.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts`, `e2e: PUB-003` |
| PUB-R31 | Send opens the club's Telegram in a new tab with the message prefilled (`telegramDraftUrl`, only for a personal `t.me/<user>` link; other links open as they are), copies the message to the clipboard, and closes. Nothing is reserved; the admin confirms in the chat | `BookingButton.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts`, `e2e: PUB-003` |
| PUB-R32 | Booking is offered only for clubs with a Telegram link (`bookingClubs`); the message names "<brand> — <branch>" on the brand page | `ShowcaseInfo.tsx` (`bookingClubs`) | gap |
| PUB-R33 | Map chooser: tapping an address (or Route) opens a small menu, portalled to body and placed above when there is no room below, with Yandex Maps and Google Maps links; saved place links win, else a search for "<club>, <address>" (`mapLinks`) | `MapChooser.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| PUB-R34 | Phone action bar (phones only, fixed at the bottom): Book, Directions (Yandex link), Call; missing ones drop out and the remaining one becomes primary | `ShowcaseActionBar.tsx` | gap |

### Privacy

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R35 | `/privacy`: back link to the localized home, language switcher, title, "updated <date>" (`formatDateOnly`, constant `UPDATED_ON` 2026-10-29), intro, sections visitors, admin, google, storage, removal, contact. Linked from every footer and the Google OAuth consent screen | `(public)/privacy/page.tsx` | gap |

### SEO metadata

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R36 | Brand, club, prices and privacy pages are indexable with a canonical on the www origin, hreflang alternates for ru/uz/en and an Open Graph locale; every other page (and unknown slugs) is `noindex`. Titles carry the search phrase and the place: the brand page `seo.brandTitle` ("<brand> — компьютерные клубы в Ташкенте: цены и адреса", singular for one club), a club with a branch `seo.clubTitle` ("Компьютерный клуб <name> · <branch>, Ташкент"), a club without one `seo.title`, the prices page `prices.metaTitle` ("Цены — компьютерные клубы <brand>, Ташкент: час и пакеты", "цена часа" when nothing but the hour is priced); descriptions from the saved taglines (`snippetText`), on the prices page what an hour costs in each club (`prices.metaDescription`) | `lib/seoServer.ts`, `lib/seo.ts` | `src/lib/seoServer.test.ts`, `src/lib/seo.test.ts`, `e2e: PUB-002` |
| PUB-R37 | JSON-LD: brand page has organization (naming each club as `subOrganization` by `@id`), website (`inLanguage` ru/uz/en) and every club as a local business tied back by `parentOrganization` `@id`; club page has the local business plus a `BreadcrumbList` (Home → club, addresses in the page language via `localizedPath`). Each club: address with the street only (`streetAddress` drops a leading or trailing city) and the city in the page language as `addressLocality`/`addressRegion`, `areaServed` city, `knowsLanguage`, phone, opening hours (`openingHoursSpecification`), `hasMap` (Google Maps place, else Yandex), both map places in `sameAs`, `priceRange`, the cheapest hour as `makesOffer` and `hasOfferCatalog` (an hour of each priced zone, then each priced package with its time window and description). Nothing is invented: no rating, no coordinates. The script tag cannot be broken out of | `BrandJsonLd.tsx`, `JsonLd.tsx`, `club/[slug]/page.tsx`, `lib/seo.ts` | `src/lib/seo.test.ts` |
| PUB-R38 | `/robots.txt` on a public host allows `/`, `/api/logo-icon` (the site icon), `/api/showcase/price-card/` and `/api/showcase/price-feed/`, disallows other `/api/`, and names the sitemap; on any other host it disallows everything | `src/app/robots.ts` | `src/app/robots.test.ts` |
| PUB-R39 | `/sitemap.xml` on a public host lists `/` (weekly, 1.0), `/prices` (weekly, 0.7, only while some club has a price list), each published club (weekly, 0.8) and `/privacy` (yearly, 0.2) with hreflang alternates and the `/sitemap.xsl` stylesheet; empty elsewhere | `src/app/sitemap.xml/route.ts`, `lib/sitemapXml.ts` (`publicSitemapPages`) | `src/lib/sitemapXml.test.ts` |
| PUB-R40 | Admin saves ping IndexNow with every language of the home page, each club and, only when the sitemap lists it (some club has a price list, `pricesPageFacts`), `/prices` | `lib/indexNow.ts`, `api/showcase/refresh` | `src/lib/indexNow.test.ts` |
| PUB-R47 | Vercel's firewall refuses (403), before the app runs, the AI-training and SEO crawlers named in `vercel.json` `routes` on `admin.pixelgaming.uz`; the public site refuses no crawler, so AI models can learn about the clubs. `/api/`, `/.well-known/` and `/robots.txt` are never refused | `vercel.json` | `src/lib/crawlerRules.test.ts` |
| PUB-R48 | On a public host, a visitor whose user agent names a crawler or link previewer (`isCrawler`), and a person with no `locale` cookie (no language picked with the switcher) and no Supabase session cookie, gets a stored copy of `/`, `/prices`, `/privacy`, `/club/<slug>` or `/brand/<slug>`, one per address language or preferred language, other query parameters ignored. A copy is renewed by the first visit after 6 hours (that visit still gets the old copy), cleared at once when a public page is saved and never shared between deployments; a 404 or redirect is passed on and not stored. The copy is read with its title, canonical and `og:` tags in `<head>`. A change made outside the Public page editor can lag by that long, except one shipped with a deployment (a migration): the new deployment's copies are read straight from the database, never from the minute's cache. A copy whose read fails is not stored. A page unpublished straight in the database, without the editor or a deployment, keeps its old copy until the next save or deployment. A missing page keeps its own 404 page (PUB-R03). When the copy cannot be read, a crawler gets a 503 and a person is sent to the page itself (`?fresh=1`). Its "open now" is corrected in the browser (`OpenStatusBadge`). A person who picked a language or is signed in, and Next's own page-data fetches, get a freshly rendered page. Reason: a fresh render costs up to half a second of Vercel Active CPU per visit (2027-01-01) | `lib/crawlerCopy.ts`, `api/page-copy/[...page]/route.ts`, `proxy.ts`, `showcase/OpenStatusBadge.tsx` | `src/lib/crawlerCopy.test.ts`, `src/app/api/page-copy/[...page]/route.test.ts`, `src/proxyPublicSite.test.ts`, `src/lib/supabase/publicShowcase.test.ts`, `src/components/showcase/OpenStatusBadge.test.tsx` |
| PUB-R44 | Link previews: brand and club pages set `og:image` and `twitter:image` (`summary_large_image`) to a 1200×630 card in the page language at `/og/<brand|club>/<slug>/<locale>.png` (alt = the page title); JSON-LD `image` keeps the real photos. The card is drawn from the published page and the publicShowcase messages only: the site's near-black canvas with a violet glow, the logo (only from the showcase bucket, else none), then for a club "<name> · <branch>", `hero.clubKeywordPlain`, address, `openHours`, a lime `fromPrice` pill and PCs and consoles; for a brand its name, `hero.brandKeyword`, PCs · consoles, the lowest `fromPrice` and each club's branch. Noto Sans draws Cyrillic and Uzbek Latin (‘ ʻ). An unknown kind, slug or language or an unpublished page is a 404 (cached 60 s); cards are cached `max-age=3600, s-maxage=86400, stale-while-revalidate=604800`. The `.png` address skips the proxy (no host routing, no sign-in) and is not under `/api/`, so robots.txt leaves it open | `og/[kind]/[slug]/[file]/route.ts`, `lib/ogCard.ts`, `lib/ogCardImage.ts`, `lib/seoServer.ts`, `vercel.json` | `src/lib/ogCard.test.ts`, `src/app/og/[kind]/[slug]/[file]/route.test.ts`, `src/lib/seoServer.test.ts`, `src/app/robots.test.ts` |
| PUB-R45 | `/prices` (public, `PUBLIC_PAGES`, every host): the landing brand's clubs that have a price list (`pricesPageFacts`, `hasPriceList`), in the brand's order; a 404 in the public look when the brand is unpublished or no club has prices. Top bar: brand name to the localized `/`, a link per club (`#prices-<slug>`) and FAQ, booking button when any club has Telegram. Exactly one `<h1>` `prices.title` ("Цены компьютерных клубов <brand> в Ташкенте", singular for one club), intro `prices.introFrom` ("Час игры — от <min zone hour>", `formatCurrency`) and `prices.introHours` only when every listed club keeps the same hours, else `pricesDescription`. Per club: `<h2>` "<club> · <branch>", address (map chooser) and hours, the club page's `PriceTable` (`h3`), Book (Telegram clubs only) and "About the club" to the localized `/club/<slug>`. Then the brand FAQ without its FAQPage JSON-LD (only `/` carries it) and the brand footer (Pages: Home, Locations, each club). JSON-LD: `BreadcrumbList` (Home → Prices) and an `OfferCatalog` holding each club's catalog (`pricesPageJsonLd`). Metadata as PUB-R36 with the brand's og card (PUB-R44). No `loading.tsx` or skeleton, as on the club and brand pages: a streamed loading state would send HTTP 200 before `notFound()` runs, so an empty `/prices` must stay a real 404 status. Fits 375 px with no horizontal scroll | `(public)/prices/*`, `lib/pricesPage.ts`, `lib/seo.ts`, `lib/seoServer.ts` (`pricesMetadata`) | `src/lib/pricesPage.test.ts`, `src/lib/seo.test.ts`, `src/lib/seoServer.test.ts`, `src/lib/publicSite.test.ts`, `src/proxyPublicSite.test.ts`, `e2e: PUB-004, PUB-005` |

### States and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUB-R41 | Prices use `formatCurrency` with the UZS label; counts and hours use the translated plural messages; phones use `formatPhone` | `BrandView.tsx`, `ShowcaseView.tsx`, `ShowcaseInfo.tsx` | gap |
| PUB-R42 | Images load behind a shimmer (`ShimmerImage`); missing images fall back to a gradient or icon. Alt text: game covers carry the game title, a quick card's photo `photoAlt` ("<club> — компьютерный клуб, <branch or address>"), club logos in the quick card and footer `logoAlt` ("Логотип <name>"), zone photos the zone name, gallery photos `galleryAlt`; hero backdrops and section tiles (whose label is text) stay `alt=""` | `ShimmerImage.tsx`, `GameBrowser.tsx`, `BrandView.tsx`, `ShowcaseFooter.tsx` | gap |
| PUB-R43 | Every page fits 375 px with no horizontal scroll; dialogs return focus to their trigger | `ShowcaseDialog.tsx`, `showcase.css` | gap |

## Entry points

- Search engines and map listings (Google, Yandex) to `https://www.pixelgaming.uz/` and `/club/<slug>`, with `?lang=` per language.
- Admin Public page "Open public page" and "Open brand page" buttons (new tab).
- Footer "All clubs", club panel "Full page", not-found "Back home".
- Footer "Price list" on the brand and club pages to `/prices`; "About the club" on `/prices` back to each club page.
- Yandex price list images come from `/api/showcase/price-card/<slug>/<itemId>.png` (see `showcase-admin.md`).
- 2GIS reads each club's price list from `/api/showcase/price-feed/<slug>.yml` (see `showcase-admin.md`).
- Telegram, WhatsApp, Facebook and search engines fetch the link-preview card `/og/<kind>/<slug>/<locale>.png` named in each page's `og:image` (PUB-R44).

## Test coverage gaps

1. PUB-R16 club switch hashes: e2e that `#club-<slug>` opens that club and `#sec-prices` scrolls to its prices.
2. PUB-R34 phone action bar: e2e at 375 px that Book, Directions and Call show and lead to the right places.
3. PUB-R25 game browser: component test for search, genre filter and the 12-cover limit.
4. PUB-R28, PUB-R33 contacts and map chooser: e2e that the chooser opens with both map links.
5. PUB-R04 error boundary and PUB-R35 privacy page: render tests.
6. PUB-R32 booking only with Telegram: unit test for `bookingClubs`.
7. PUB-R26 gallery viewer keyboard: component test for arrow keys and focus return.
8. PUB-R08 phone performance CSS: a check that `showcase.css` has no `-webkit-backdrop-filter` source line.
9. PUB-R41 to PUB-R43 formatting and widths: add the public pages to `e2e: UI-001`.
