# Public site SEO (pixelgaming.uz)

## Goal and user flow

Someone in Tashkent searches "компьютерный клуб Ташкент", "kompyuter klub
Toshkent", "компьютерный клуб Чиланзар", "компьютерный клуб цены", "PS5 клуб
Ташкент" or "gaming club Tashkent" in Google or Yandex, or receives a link to
the site in Telegram. The result (or the link preview) names the club, the
district, the price and the hours, and the page it opens answers that query in
its first heading.

The site already has: canonical + hreflang (ru plain, `?lang=uz`, `?lang=en`),
Organization / WebSite / EntertainmentBusiness+InternetCafe / FAQPage JSON-LD,
robots, sitemap with alternates, IndexNow, Search Console and Yandex Webmaster
verification. None of that regresses.

### Audit findings this plan fixes (live site, 8 Dec 2026)

| Sev | Finding |
|---|---|
| S1 | `/club/square` has the same `<title>` as `/` ("Pixel Gaming — компьютерный клуб в Ташкенте"); club titles carry no district or landmark |
| S1 | The `<h1>` of `/` is only "Pixel Gaming"; the `<h1>` of a club page is its slogan ("Твой игровой дом"). Neither holds the search phrase or the place |
| S1 | Link previews (og:image / twitter:image) are stock Unsplash photos at 1600 px wide, not a 1200×630 card with the club's name, place and price |
| S1 | No page answers "prices" as a query (competitors: Colizeum `/price/`, F5 `/price`); prices live only inside club pages and collapsed club tabs |
| S2 | 30 of 36 images on `/` and 18 of 21 on a club page have `alt=""` (game covers, hero, club photos) |
| S2 | JSON-LD: `streetAddress` repeats the city, `addressLocality` is always English, Google Maps place is not in `sameAs`/`hasMap`, no `BreadcrumbList`, no per-zone prices, clubs are not tied to the organization by `@id`, no `inLanguage` |

What top clubs do (checked 8 Dec 2026: colizeumarena.com, cyberxcommunity.ru,
f5center.com, truegamers.ru/.ae): the search phrase in the H1 and title
("Компьютерные клубы Colizeum в Москве", "Компьютерный клуб м. Сокол | F5");
one page per location named by metro or district; a separate prices page; a
PlayStation page; FAQ with FAQPage markup; WebSite + Organization +
BreadcrumbList JSON-LD; language folders with hreflang. Few of them mark up
each club as a LocalBusiness with hours and prices; this site already does.

Not done on purpose: `aggregateRating` (Google ignores a business's rating of
itself on its own site and it is against the review-snippet rules); `geo`
coordinates (not stored; needs a migration, see "Later").

## Placement

Public site only (`docs/modules/public-site.md`). No admin page changes. One
new public page, `/prices`, linked from the footer "Pages" column of the brand
page and of each club page, and listed in the sitemap. The club's prices keep
their home in the club page's Prices section; `/prices` shows the same
`PriceTable` per club and links back to each club.

## Architecture

- `src/lib/seo.ts` (pure): JSON-LD additions, address cleaning, breadcrumb and
  offer-catalog builders.
- `src/lib/seoServer.ts`: titles, OG image addresses, metadata for `/prices`.
- `src/app/og/[kind]/[slug]/[file]/route.ts` (new): `GET /og/brand/<slug>/<locale>.png`
  and `GET /og/club/<slug>/<locale>.png`, a 1200×630 PNG. The address ends in
  `.png`, so the proxy matcher skips it (no host routing, no sign-in) and
  robots.txt allows it (not under `/api/`). Built only from the published page
  (`fetchPublicBrand` / `fetchPublicShowcase`), 404 for an unknown slug, kind
  or locale. Reuse the font loading and `ImageResponse` approach of
  `src/lib/yandexMaps/priceCardImage.ts` (Cyrillic and Uzbek Latin must render).
  `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800`.
- `src/app/(public)/prices/page.tsx` (new) + `loading.tsx`/skeleton.
- `src/lib/publicSite.ts`: add `/prices` to `PUBLIC_PAGES`.
- `src/app/sitemap.xml/route.ts`, `src/lib/indexNow.ts`: add `/prices`.
- No state, no client components beyond what exists.

## Data model

No migration. Everything reads `get_public_showcase` / `get_public_brand`.

## Design rules

- Public site look (`showcase.css`, `sc-*` classes, components in
  `src/components/showcase`). No new keyframes or palettes.
- All new copy in `publicShowcase` of `en.json`, `ru.json`, `uz.json` with the
  same shape. Uzbek in Latin script with ‘ (as existing strings).
- Prices through `formatCurrency`; nothing invented: every fact in a title,
  heading, card or JSON-LD comes from the published page data or an existing
  message.

## Slices

### Slice 1: titles, headings, alts, JSON-LD

1. **Titles** (`seoServer.ts`, messages `publicShowcase.seo`):
   - brand: `seo.brandTitle` with `{name}` and `{count}` (ICU plural):
     ru "Pixel Gaming — компьютерные клубы в Ташкенте: цены и адреса" (one
     club: "компьютерный клуб в Ташкенте: цены и адрес"), uz "{name} —
     Toshkentdagi kompyuter klublari: narxlar va manzillar", en "{name} —
     gaming clubs in Tashkent: prices and locations".
   - club with a branch name: `seo.clubTitle` `{name}`, `{branch}`: ru
     "Компьютерный клуб {name} · {branch}, Ташкент", uz "{name} kompyuter
     klubi · {branch}, Toshkent", en "{name} gaming club · {branch},
     Tashkent". Without a branch keep `seo.title`.
   - Keep `seo.title` (used as fallback).
2. **H1** (keep the look; PUB-R14, PUB-R21 change):
   - Brand hero: the `<h1>` holds the brand name (as now) and a second line
     inside the same `<h1>`, smaller (`block`, about `text-lg sm:text-2xl`,
     `text-white/80`, normal tracking): `hero.brandKeyword` with `{count}`:
     ru "компьютерные клубы в Ташкенте" / one: "компьютерный клуб в Ташкенте",
     uz "Toshkentdagi kompyuter klublari" / "Toshkentdagi kompyuter klubi",
     en "gaming clubs in Tashkent" / "gaming club in Tashkent".
   - Club hero: the line under the headline that shows the club name moves
     inside the `<h1>` as a second `block` span with the same classes it has
     now, and reads `hero.clubKeyword`: ru "Компьютерный клуб {name}" plus
     " · {branch}" when the club has a branch (uz "{name} kompyuter klubi",
     en "{name} gaming club"). It shows also when the club has no headline
     (then the first line is the club name as now and the second line is the
     keyword line without repeating the name: ru "Компьютерный клуб в
     Ташкенте", uz "Toshkentdagi kompyuter klubi", en "Gaming club in
     Tashkent").
3. **Alts**: game covers `alt={game.title}`; brand quick-card photo
   `alt` = `photoAlt` ("{club} — компьютерный клуб, {place}" with branch or
   address; uz/en likewise); section tiles keep `alt=""` (the tile has its
   label as text); hero backdrops stay decorative; logos in the quick card and
   footer `alt` = `logoAlt` ("Логотип {name}").
4. **JSON-LD** (`seo.ts`, tests in `seo.test.ts`):
   - `clubJsonLd(club, url, options)` gains a `locale`: `addressLocality` is
     "Ташкент" / "Toshkent" / "Tashkent"; `streetAddress` drops a leading or
     trailing city name ("Ташкент, ", "Toshkent, ", ", Tashkent") so the city
     is said once; add `addressRegion` the same city.
   - `hasMap`: Google Maps place when saved, else Yandex. `sameAs` also gets
     `google_maps_url`.
   - `parentOrganization: { '@id': '<site>/#organization' }` when a brand is
     given; the Organization gets `subOrganization: [{ '@id': clubId }]`.
   - `inLanguage` on WebSite; `areaServed: { '@type': 'City', name: <city> }`
     and `knowsLanguage: ['uz', 'ru', 'en']` on each club.
   - `hasOfferCatalog`: one `Offer` per zone with a price ("{zone} — 1 hour",
     `price`, `priceCurrency: 'UZS'`, `unitText: 'HOUR'`), plus one per offer
     with a price (`name` = offer title, `description` when present). Keep
     `makesOffer` as is.
   - Club page: a second JSON-LD block `BreadcrumbList` (Home → club name),
     localized addresses via `localizedPath`.
   - Brand page: `WebPage` is not needed; leave.
5. Update `docs/modules/public-site.md`: PUB-R14, R21, R36, R37 edited; note
   the alt rule under PUB-R42.

Tests: `seo.test.ts` (address cleaning per language, hasMap choice, offer
catalog, breadcrumb, subOrganization), `seoServer.test.ts` (titles with and
without branch, plural). Run `e2e` grep for the old heading/title texts and
update any spec that asserts them.

### Slice 2: link-preview cards (og:image)

1. Route `src/app/og/[kind]/[slug]/[file]/route.ts` as in Architecture.
   Card content (dark background in the site's violet, logo when it is a
   showcase-bucket image, else none):
   - brand: name; `hero.brandKeyword`; facts line from `brandInsights`
     (PCs, consoles, "from <price>"); each club's branch name.
   - club: "Pixel Gaming · <branch>" (club name, branch); `hero.clubKeyword`;
     address; hours; "from <price> / hour"; PCs and consoles.
   Text through next-intl messages for the locale in the address
   (`getTranslations({ locale, namespace: 'publicShowcase' })`).
2. `seoServer.ts`: `openGraph.images` / `twitter.images` become
   `[{ url: '/og/<kind>/<slug>/<locale>.png', width: 1200, height: 630, alt: <title> }]`
   for brand and club pages. JSON-LD `image` keeps the real photos.
3. Pure layout data in `src/lib/ogCard.ts` (what lines the card shows) with a
   unit test; a route test for 404s and the content type (mirror
   `price-card/.../route.test.ts`).
4. Module file: new PUB-R44 (link-preview cards). `robots.test.ts` unchanged
   (the path is not under `/api/`); add an assertion that `/og/` is not
   disallowed.

### Slice 3: `/prices` page

1. `src/app/(public)/prices/page.tsx`: loads the landing brand (as `/`);
   404 (`notFound`) when not published. Layout: `ShowcaseNav` (brand name →
   localized `/`, booking button as on the brand page), `<h1>`
   `prices.title` ru "Цены компьютерных клубов {brand} в Ташкенте" (one club:
   "Цены компьютерного клуба {brand} в Ташкенте"), intro line
   `prices.intro` (hours only when shared by all clubs; "from <min price>"),
   then per club with prices: `<h2>` "{club} · {branch}", address + hours
   line, `PriceTable club={club} heading="h3"`, PlayStation prices as the
   club page shows them, buttons "Book" (existing `BookingButton`) and
   "About the club" → localized `/club/<slug>`; then the brand FAQ
   (`ShowcaseFaq` brand facts) and `ShowcaseFooter` as on the brand page.
   Clubs without prices are left out; no clubs with prices → `notFound`.
2. Metadata via `plainPublicMetadata`-style helper `pricesMetadata(brand)`:
   title `prices.metaTitle` ru "Цены — компьютерный клуб {brand}, Ташкент:
   час, пакеты, ночь", description `prices.metaDescription` built from data
   ("Час на ПК от {price}…" per club), canonical `/prices`, hreflang, og card
   of the brand.
3. JSON-LD: `BreadcrumbList` (Home → Prices) and an `ItemList`/`OfferCatalog`
   per club reusing the slice-1 builder; FAQPage is emitted only on `/`, not
   repeated here (render the FAQ without its JSON-LD, or omit the FAQ block
   if the component cannot do that).
4. `PUBLIC_PAGES` + `/prices`; sitemap entry (`weekly`, 0.7) with alternates;
   IndexNow payload includes `/prices` in every language (only when the
   sitemap lists it: some club has a price list); footer "Pages"
   column on brand and club pages gets "Prices" → localized `/prices`
   (`footer.prices` message; reuse an existing "Prices" label if there is
   one).
5. ~~`loading.tsx` with a page-specific skeleton (`PricesSkeleton`, wrapped in
   `SkeletonStatus`) matching: heading, intro, two table blocks.~~ Dropped in
   review: a route-level `loading.tsx` starts streaming before `notFound()`
   runs, so an empty `/prices` answered HTTP 200 instead of 404. Like the club
   and brand pages, `/prices` has no loading state; e2e PUB-005 checks the
   404 status.
6. Tests: `publicSite.test.ts`, `proxyPublicSite.test.ts` (`/prices` passes on
   the public host), `sitemapXml`/route expectations, `indexNow.test.ts`;
   e2e: extend the public-site spec (PUB-00x) to open `/prices`, see the H1
   and a price row. Module file: new PUB-R45 (prices page), PUB-R19, R29,
   R39, R40 edited; routes row updated.

## Module requirements

Kept: every PUB requirement not listed. Changed: PUB-R14, R19, R21, R29, R36,
R37, R39, R40, R42. Added: PUB-R44 (og cards), PUB-R45 (`/prices`).

## Risks and open questions

- The H1 second line changes the hero by one line of text on each page; the
  slogan stays the visual headline.
- `ImageResponse` font coverage: the card must be rendered in a test or
  locally for ru and uz (ʻ/‘ characters) before shipping.
- Telegram caches previews per URL; old previews stay until Telegram
  refetches (`@WebpageBot`).

## Later (not in this plan)

- Language folders (`/uz/`, `/en/`) instead of `?lang=`; a routing change.
- `geo` coordinates and `postalCode` per club (migration + admin field).
- A PlayStation page ("PS5 клуб Ташкент") and district landing text.
- Real club photos in place of the stock hero images (admin "hero_stock" gap).
- Listing consistency (Google, Yandex, 2GIS name/address/phone/hours vs site).
