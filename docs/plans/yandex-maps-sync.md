# Yandex Maps sync

## Goal and user flow

One command keeps every club's Yandex Maps card (Yandex Business, `yandex.uz/sprav`)
in step with the app, answers new Yandex reviews, and posts a summary image to
each club's Telegram group.

1. `npm run yandex:sync -- plan` reads every club that has a Yandex Maps place
   (`club_showcases.yandex_maps_url`), builds the card's full price list from the
   app (zones' hourly prices + active packages/offers) and writes one YML file
   per club, plus a human-readable diff against the card's current list when a
   snapshot of it is given.
2. The Yandex side has **no public API** for price lists or reviews (checked
   Nov 2026: Yandex Business only offers manual edits, an XLS/YML upload that
   fully replaces the list, and a dashboard reply box). So the Yandex steps are
   done in the owner's signed-in Chrome by the agent, following the runbook
   `docs/runbooks/yandex-maps-sync.md`:
   - upload `artifacts/yandex/<orgId>.yml` in "Товары и услуги → Загрузить
     XLS/YML → YML". The upload replaces the whole list, which is what removes
     items the app no longer has;
   - read unanswered reviews with the page snippet in the runbook and save them
     to `artifacts/yandex/reviews-<orgId>.json`;
   - post each reply in the review's reply box.
3. `npm run yandex:sync -- replies` writes a reply for every unanswered review
   with the existing review-reply model chain (`createReviewReplyWriter`), or
   keeps a reply already present in the JSON (so the agent can write or edit
   them). Output: `artifacts/yandex/replies-<orgId>.json`.
4. `npm run yandex:sync -- report` renders one PNG per club (the Google "AI bot"
   digest layout, titled for Yandex Maps) from the run results and sends it to
   the club's Telegram group (`targetChatId(clubId)`). `--dry-run` writes the
   PNGs only.

## Placement

Repo tooling only: `scripts/yandex-maps-sync.ts`, pure logic in
`src/lib/yandexMaps/`. No admin page in this slice. Branches: a club takes part
as soon as its showcase has a Yandex Maps URL (set through a migration, like
migration 140). New branches need nothing else.

## Architecture

- `src/lib/yandexMaps/orgId.ts`: `yandexOrgId(url)` → `"226249440799"` from a
  `…/maps/org/<slug>/<id>/` URL (reuse `normalizeYandexMapsUrl`).
- `src/lib/yandexMaps/priceList.ts` (pure):
  - `buildYandexPriceItems(club)` → items `{ id, name, price, category,
    description, picture }`:
    - one "Игровой час — <zone>" per zone with `price_per_hour`;
    - one item per active offer (`is_active`), name = Russian translation of the
      title when present (`translations.ru.title`), else `title`; description =
      ru description, else description, plus `time_window` when set; price
      required (offers without a price are skipped and reported);
    - category: "Игровое время" for hourly, "Пакеты и акции" for offers;
    - picture: the matching zone's `image_url` (offer title prefix matched with
      the existing `splitOfferTitle` logic), else the club `logo_url`, else none.
    - stable ids: `zone-<uuid>` / `offer-<uuid>`.
  - `buildYandexYml(items, { clubName })` → YML string in the format of Yandex's
    template (`/sprav/templates/price-list-template.xml`): `yml_catalog > shop >
    categories, offers > offer[id] > name, price, currencyId=UZS, categoryId,
    picture?, description?`. XML-escaped.
  - `diffPriceList(current, next)` → `{ added, removed, changed }` by
    normalized name (case/space/dash-insensitive); `current` is the snapshot
    `[{ name, price, description }]` the agent scrapes.
- `src/lib/yandexMaps/reviews.ts` (pure): `YandexReview { key, author, date,
  rating, text }`, `parseYandexReviews(json)`, `toGoogleShape(review)` so the
  existing `reviewReplyPrompt`/`cleanReply` are reused unchanged.
- `src/lib/yandexMaps/digest.ts`: builds a `ReviewDigest` per club from the run
  results (`{ rating, reviewCount, results: ReviewReplyResult[] }`) and a
  caption `🤖 ИИ-бот <club> (<address>): отзывы Яндекс Карт за 26 ноября 2026.
  Ответов отправлено: N. Прайс-лист: +A / −R / ~C.`. Make the digest image's
  source label a parameter of `renderReviewDigestPng` (default "Google Maps")
  instead of copying the renderer.
- `scripts/yandex-maps-sync.ts`: loads `.env.local` like
  `generate-daily-finance-preview.ts`, service client, subcommands above,
  `--club <id>` to limit. Reads: `club_showcases` (club_id, yandex_maps_url,
  address), `clubs` (name, logo_url), `showcase_pc_zones`, `showcase_offers`,
  every query filtered by `club_id`. Writes only files under
  `artifacts/yandex/` (git-ignored) and Telegram messages in `report`.
  `report` refuses to run without `--confirm-send` unless `--dry-run`.

## Data model

No migration. No new tables in this slice (Yandex itself shows which reviews
already have a reply, so a review is never answered twice).

## Design rules

Telegram copy in Russian, emoji first, amounts with space separators. No
in-app UI, so no locale or skeleton changes.

## Tests

- `priceList.test.ts`: items from zones/offers, ru translation wins, inactive
  and price-less offers skipped, picture fallback, XML escaping, YML shape,
  diff (added/removed/changed, name normalisation).
- `orgId.test.ts`, `reviews.test.ts`, `digest.test.ts` (caption text, counts).
- `reviewDigestImage`: existing tests still pass with the default label; one
  test for the Yandex label.

## Slices

1. Everything above (pure libs + tests + script + runbook + npm script +
   `artifacts/` in `.gitignore` if not already).

## Risks

- Yandex's dashboard can change; the runbook keeps the Chrome steps short and
  the logic in the repo.
- A YML upload replaces photos on existing items; pictures are sent from the
  app so the list keeps images.
- Replies go out publicly: the first live run shows the owner the price-list
  diff and every reply before anything is uploaded or posted.

## Slice 2: branded product cards, zone categories, digest fixes

Why: the strongest club cards on Yandex Maps (True Gamers, checked Nov 2026)
show every package as a branded square tile with the package name in large
type, grouped under one category per zone (BOOTCAMP, NORMAL, SOLO…), with a
short duration line. Ours reuse one zone photo per item or fall back to the
logo (Pro, Комбо), and sit in a single "Пакеты и акции" category.

1. **Branded price-card image** for every price-list item.
   - Pure builder `src/lib/yandexMaps/priceCardImage.ts`: `buildPriceCardSvg`
     and `renderPriceCardPng` (Sharp + the bundled report fonts via
     `@/lib/telegram/reportFontConfig`), 1080×1080: the zone photo as a
     darkened background when there is one (else the brand gradient), club
     logo/wordmark "PIXEL GAMING" on top, the zone as a small uppercase label,
     the package as the big headline ("7 ЧАСОВ", "2+1 ЧАСА", "НОЧНОЙ ПАКЕТ"),
     the time window when set, and the price ("60 000 сум") in a pill. Colours
     from the digest image palette; no new palette. Text must fit: shrink or
     wrap long headlines; test with the longest real names
     ("Комбо: 3+2 часа + сеты ZarKebab").
   - Public route on the public site, no auth, no secrets:
     `GET /api/showcase/price-card/[slug]/[itemId]` (itemId = the YML id,
     `.png` suffix allowed) → PNG, `Cache-Control: public, max-age=86400`.
     Data only from the public showcase payload for that slug (the same source
     the public page uses), so nothing unpublished leaks; 404 for unknown
     slug/item. Remote zone photo fetched with a timeout and only from the
     showcase storage host; on failure fall back to the gradient. Check
     `src/proxy.ts`/middleware host rules so the route answers on
     `pixelgaming.uz`; add it to the e2e public-route coverage if such a list
     exists.
   - `buildYandexPriceItems` gets `cardBaseUrl`; when given, `picture` is
     `<cardBaseUrl>/<slug>/<id>.png`. The script passes
     `https://pixelgaming.uz/api/showcase/price-card` (override with
     `--card-base-url`, omit pictures swap with `--photo-pictures`).
     `plan` also writes the PNGs to `artifacts/yandex/cards-<orgId>/` using the
     same renderer, for review and for manual upload to Google products.
2. **Categories per zone**: category = the zone name ("Стандарт", "VIP",
   "Pro", "PlayStation 5"); offers that match no zone go to "Комбо и акции".
   Category order follows zone sort order. Item name drops the zone prefix
   only if Yandex keeps names unique per list — keep the full name (safer).
3. **Digest image and caption**
   - Reviews newest first; raise the cap so a normal run shows all (keep a hard
     cap of 12, "…и ещё N" beyond).
   - Yandex source copy must not say "каждый день": the run is manual.
   - Price diff detects renames: a removed and an added item with the same
     price whose names share the same word set (ignoring order, punctuation,
     "тариф", and a time window vs "(день)"/"(вечер и ночь)") is a rename, not
     +1/−1. Caption: `Прайс-лист: N позиций` plus only the non-zero parts of
     `новых A, убрано R, цена изменена C, переименовано M`.
4. Tests for all of the above; runbook updated (cards step, Google products
   note).

## Slice 3: hardware in the price item descriptions

Why: Colizeum Tashkent City, the best-run card in Tashkent, names the hardware in every price item ("ПК на базе
RTX 4060, мониторы 27″, 280 Гц…"). Ours only repeat the package.

- `buildYandexPriceItems`: when the item's zone has specs, the description becomes the offer text (as today)
  followed by one spec sentence built from the zone's own fields, in Russian, e.g.
  "Intel Core i5-12400F, GeForce GTX 1660 Super, 16 GB RAM, монитор 25″ MSI 300 Гц." Use cpu, gpu, ram, monitor
  (or monitor_size_inches + monitor_refresh_hz when monitor text is empty); for a PlayStation zone use console and
  controllers ("PlayStation 5, 2 геймпада"). Skip empty parts; no spec fields → description unchanged. The hourly
  zone item ("Игровой час — …") gets the spec sentence as its description. Keep the whole description within 250
  characters (drop peripherals first). Never invent a value.
- Widen `YandexPriceClub.zones` and both loaders (the script's select in `plan()` and
  `yandexPriceClubFromShowcase`, which already has these fields in the public payload) so the script and the route
  build identical items. The price-card image and its version hash do not use the description and must not change.
- Tests for each rule. Runbook line.

## Slice 4: a public price feed for 2GIS

Why: 2GIS business ("Товары и услуги → Добавить → По ссылке") reads a YML or CSV price list from a direct link and
re-reads it by itself (about daily, at most 3 days). So 2GIS can follow the app with no manual upload. Rules from
2GIS's instruction: standard Yandex Market YML, UTF-8, direct HTTP(S) link, a constant file name, one file per
branch.

- Public route, no auth, no secrets: `GET /api/showcase/price-feed/[slug]` (a `.yml` suffix allowed, so the link is
  `https://www.pixelgaming.uz/api/showcase/price-feed/<slug>.yml`). Same data source and loader as the price-card
  route (the published showcase payload only; 404 for an unknown or unpublished slug; 503 `no-store` when the read
  fails). `Content-Type: application/xml; charset=utf-8`, `Cache-Control: public, max-age=300, s-maxage=3600`.
- Body: the same items as the Yandex list (`buildYandexPriceItems`, card pictures on, hardware descriptions), written
  as full standard YML so a strict parser accepts it: `<yml_catalog date="YYYY-MM-DD HH:mm">`, `<shop>` with
  `<name>`, `<company>`, `<url>` (the club's public page), `<currencies><currency id="UZS" rate="1"/></currencies>`,
  `<categories>`, `<offers>`; each `<offer id available="true">` has `<name>`, `<url>` (club page), `<price>`,
  `<currencyId>UZS</currencyId>`, `<categoryId>`, `<picture>`, `<description>`. Add this as an option of the existing
  YML builder (e.g. `buildYandexYml(items, { standardShop: {...} })`) so the Yandex upload file stays byte-identical
  unless the option is given. The date is the request time in the club's time zone helper if one is at hand, else UTC.
- robots.txt: allow `/api/showcase/price-feed/` like the price cards.
- Tests: route (200 XML, 404, 503, headers), builder option (shape, escaping, Yandex file unchanged), robots. Add the
  feed to the PUB e2e check next to the price card. Runbook: a short "2GIS" section (where the link goes, that 2GIS
  re-reads it itself). AGENTS.md "Read by task" row text may mention 2GIS.
