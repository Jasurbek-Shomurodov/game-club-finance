# Yandex Maps sync

Keeps every club's Yandex Maps card (Yandex Business, `yandex.uz/sprav`) in
step with the app: the full price list, replies to new reviews, and an "AI bot"
image in each club's Telegram group. Plan: `docs/plans/yandex-maps-sync.md`.

Yandex Business has **no public API** for price lists or reviews (checked Nov
2026). Everything that can live in the repo does (`src/lib/yandexMaps/`,
`scripts/yandex-maps-sync.ts`); the Yandex steps are done by an agent in the
owner's signed-in Google Chrome (Claude in Chrome), never the built-in browser
pane. Nothing here types a password: if Chrome is not signed in to Yandex, stop
and ask the owner to sign in.

## Which clubs

A club takes part when its public page has a Yandex Maps place link,
`club_showcases.yandex_maps_url` = `https://yandex.uz/maps/org/<slug>/<orgId>/`
(set through a migration, like `140_showcase_yandex_maps_url.sql`). The
`<orgId>` is the Yandex Business organisation id. Today:

| Club (showcase slug) | Address | Yandex org id |
|---|---|---|
| `pixel-game-club` | Матбуотчилар 17 | `226249440799` |
| `main-game-club` | Заргарлик 30А | `76261965061` |

A new branch needs nothing else once its link is set.

## Files

Everything is written to `artifacts/yandex/` (git-ignored; never commit it).

| File | Written by | Holds |
|---|---|---|
| `<orgId>.yml` | `plan` | The full price list to upload |
| `cards-<orgId>/<itemId>.png` | `plan` | Each item's price card (1080×1080), the picture the YML links to |
| `current-<orgId>.json` | agent (optional) | The card's current list, for the diff |
| `plan-<orgId>.json` | `plan`, then agent | Items, skipped zones/offers, the diff and its counts, `uploaded` |
| `reviews-<orgId>.json` | agent | Unanswered reviews read from the card |
| `replies-<orgId>.json` | `replies`, then agent | One reply per review and whether it is posted |
| `yandex-reviews-<orgId>-<date>.png` | `report` | The Telegram image |
| `sent-<orgId>-<date>.json` | `report --confirm-send` | The Telegram message id; the club is not sent again that business date |

## Commands

The script reads `.env.local` (Supabase service role, AI model keys, Telegram
bot and `TELEGRAM_*_CLUB_ID`/`TELEGRAM_*_CHAT_ID`) and prints no secret. It
reads the production database (read-only) and writes only the files above and,
with `report --confirm-send`, Telegram messages. To draw the cards, `plan`
loads the club's own images (game covers, zone photos, logo) from the showcase
storage bucket; it never downloads artwork from anywhere else.

```bash
npm run yandex:sync -- plan                    # YML + price cards per club + diff against current-<orgId>.json
npm run yandex:sync -- plan --photo-pictures   # pictures are the zone photo / logo instead of the cards
npm run yandex:sync -- plan --card-base-url https://<host>/api/showcase/price-card  # another host for the cards
npm run yandex:sync -- replies                 # replies-<orgId>.json from reviews-<orgId>.json
npm run yandex:sync -- report --dry-run        # PNGs and captions only
npm run yandex:sync -- report --confirm-send   # PNGs sent to each club's Telegram group, once per business date
npm run yandex:sync -- report --confirm-send --resend  # send again although sent-<orgId>-<date>.json exists
npm run yandex:sync -- plan --club <club uuid> # any command, one club only
```

`report` refuses to run without `--dry-run` or `--confirm-send`. It also
refuses to send a club whose `plan-` or `replies-<orgId>.json` was not made
(`generatedAt`) on the club's current business date: run `plan` and `replies`
again first. After a successful send it writes `sent-<orgId>-<date>.json` and
skips that club for the rest of the business date unless `--resend` is given.

## Run order

1. **Read the current price list (optional, for the diff).** In Chrome open
   `https://yandex.uz/sprav/companies`, pick the club, then the sidebar link
   **Товары и услуги** (`/sprav/<orgId>/p/edit/price-lists/`). Navigate by
   clicking sidebar links: a direct load of a deep link sometimes bounces back
   to `/sprav/companies`. Read the list with `get_page_text` and save it as
   `artifacts/yandex/current-<orgId>.json`:

   ```json
   [{ "name": "Игровой час — VIP", "price": "25 000 сум", "description": "…" }]
   ```

   `price` may be a number or the text the page shows. Leave `description`
   out when the page does not show it; descriptions are then not compared.
2. **`npm run yandex:sync -- plan`.** It prints, per club, the item count,
   zones or offers skipped for having no price, which games have a cover and
   which popular ones do not, and the change against the saved list (`+`
   added, `−` removed, `~` price or description changed, `↻` renamed: same
   price, same words in another order or with "тариф" or "(день)" instead of
   the time window). Items:
   - one **category per zone** in the zone order of the public page
     ("Стандарт", "VIP", "PlayStation 5"…), then one per other title prefix
     ("Pro" for "Pro · 1 час" when the page lists no Pro zone), then
     **"Комбо и акции"** for offers with no zone ("Комбо: 7 часов + сет");
   - in each zone, "Игровой час — <zone>" when the zone has an hourly price,
     unless an active offer of that zone is already a 1-hour package (then
     that offer is the hour price and the zone is listed as skipped), then
     the zone's active offers with a price, named by the Russian title with
     the app's " · " written as " — " and the time window in brackets:
     "Стандарт — 1 час (06:00–18:00)". The full name is kept (zone included).
     The description is the offer's text followed by one sentence naming the
     zone's hardware from its own fields ("Intel Core i5-12400F, GeForce GTX
     1660 Super, 16 GB RAM, монитор 25″ MSI 300 Гц."; a PlayStation zone:
     "PlayStation 5, 2 геймпада."); "Игровой час — <zone>" gets that sentence
     alone. Empty fields are left out, and within 250 characters the
     peripherals go first. To change it, fill in the zone's specs in the app,
     not the card. Names are unique: if two still
     match, the price is added ("… — 10 000 сум"), then a number;
   - **pictures are the branded price cards**,
     `https://www.pixelgaming.uz/api/showcase/price-card/<slug>/<itemId>.png?v=<hash>`
     (the `v` changes whenever the card does, so Yandex loads the new one).
     A versioned card is cached at the edge for good; an address with no or
     an old `v` redirects (307) to the current one, and a failed database
     read answers 503 without caching.
     The same cards are written to `artifacts/yandex/cards-<orgId>/`: look at
     a few before uploading. A club whose public page is not published gets
     the zone photo or logo instead, because the route serves only published
     pages; so does every club with `--photo-pictures`.
   - The card: dark navy square with a neon frame, the club logo and
     "PIXEL GAMING", the zone, the package in large capitals ("7 ЧАСОВ"), the
     time window and the price in a pill. Behind it, darkened, a cover of a
     popular game the club lists on its page: CS2, Dota 2, Warcraft III /
     ICCup, PUBG, Valorant, Fortnite, GTA (then Мир танков, Need for Speed,
     WoW, Lineage II) for computer items; the PlayStation zone's own picture,
     then EA FC / FIFA, for console items. Items of one zone take consecutive
     covers and each zone starts one further on, so the choice is the same on
     every run while the list is the same. No cover → the zone photo → the
     plain gradient. To vary the cards, add the missing popular games with a
     cover on the club's public page settings (Games).
3. **Show the owner the diff and get a yes before uploading** (first live
   run at least, and whenever something is removed).
4. **Upload the YML.** Товары и услуги → **Загрузить XLS/YML** → tab **YML** →
   **Загрузить YML** (file up to 15 MB) → choose `artifacts/yandex/<orgId>.yml`
   → **Загрузить прайс-лист**. Yandex's dialog says a new upload fully erases
   and replaces the previous list: that is how items the app no longer has
   disappear. Wait for the list to show the new items, and check a price or
   two against the plan output. Then set `"uploaded": true` in
   `artifacts/yandex/plan-<orgId>.json`: only then does the report caption
   mention the price-list change.
5. **Read unanswered reviews.** Sidebar → **Отзывы**
   (`/sprav/<orgId>/p/edit/reviews/`). Each review shows author, date, text,
   then **Ответ компании** and a date when it is already answered;
   unanswered ones show quick-reply chips and an empty reply box. Read the
   page with `get_page_text` (scroll to load older reviews when needed) and
   save `artifacts/yandex/reviews-<orgId>.json`:

   ```json
   {
     "rating": 4.9,
     "reviewCount": 128,
     "reviews": [
       { "author": "Азиз", "date": "12 ноября 2026", "rating": 5, "text": "Отличный клуб" }
     ]
   }
   ```

   Only unanswered reviews are needed; one marked `"answered": true` is
   ignored. `rating`/`reviewCount` are the card's (shown in the dashboard
   header or on the public card) and may be left out. A review may carry
   `"reply"` to use the owner's own words instead of a written one, and
   `"key"` to name it; without a key it is "author|date|first 40 characters".
6. **`npm run yandex:sync -- replies`.** Writes a reply to each review with
   the same prompt and model chain as the Google replies
   (`createReviewReplyWriter`), oldest first, and prints each review with its
   reply. A reply already in `replies-<orgId>.json` (or in the review's
   `reply`) is kept, so edits survive a rerun. To change a reply, edit it in
   `replies-<orgId>.json`.
7. **Show the owner every reply and get a yes before posting** (first live
   run at least). Replies are public.
8. **Post each reply** in the review's reply box on the Отзывы page and send
   it. After each one is visible under the review as **Ответ компании**, set
   `"posted": true` on that entry in `replies-<orgId>.json`. Only posted
   replies count as sent in the report; a reply left unposted shows as
   "Ошибка ответа".
9. **Not sent for the Pixel clubs since 23 Dec 2026**: the owner stopped the
   Yandex "AI bot" image in the club groups, because review results go to the
   shared Pixel Gaming group (the daily battle image). Do not run
   `report --confirm-send` for them; `report --dry-run` still draws the PNGs.
   How it worked: **`npm run yandex:sync -- report --dry-run`**, look at the PNGs, then
   **`report --confirm-send`**. Each club with a Telegram group
   (`targetChatId`) gets one image: the Google "AI bot" layout titled
   "Яндекс Карты", with the card's rating, review count, replies sent and
   each review with its reply (newest first, up to 12, then "…и ещё N"),
   captioned
   `🤖 ИИ-бот <club> (<address>): отзывы Яндекс Карт за 26 ноября 2026. Ответов отправлено: N. Прайс-лист: 14 позиций, новых 2, убрано 1, цена изменена 3, переименовано 4.`
   with only the non-zero parts of the price line (the price part only when
   the plan is marked `"uploaded": true` and had a saved current list to diff
   against). The image does not promise a daily time: this run is manual. The date is the club's business
   date. A second `--confirm-send` the same business date skips clubs already
   sent (see `sent-<orgId>-<date>.json`) unless `--resend`.

A review is never answered twice: Yandex itself shows which reviews already
have a reply, and only unanswered ones are read in step 5.

## Telling the club groups about each reply

After replies go out on Google Maps, Yandex Maps or 2GIS, post each one to the
club's Telegram group (Square → the `TELEGRAM_PIXEL_CHAT_ID` group "Pixel Gaming
Square", Algoritm → the `TELEGRAM_MAIN_CHAT_ID` group "Pixel Gaming (Algoritm)",
the groups the daily report goes to). Write a JSON array to
`artifacts/reviews/<date>.json`:

```json
[{ "club": "square", "platform": "2ГИС", "stars": 5, "reviewer": "Aziz Bek", "review": "…", "reply": "…" }]
```

`club` is `square` or `algoritm`; `platform` is `Google Maps`, `Яндекс Карты`
or `2ГИС`. Then, on the owner's Mac (it needs `.env.local`):

```bash
npm run reviews:notify -- artifacts/reviews/<date>.json                 # prints the messages
npm run reviews:notify -- artifacts/reviews/<date>.json --confirm-send  # sends them, in file order
```

Each message reads "🤖 ИИ-бот Pixel Gaming ответил на отзыв в {platform}",
the rating with a 🟢/🟡/🔴 dot, the review and our reply. Sent replies are
recorded in `artifacts/reviews/sent-notices.json`, so a second run of the same
file sends nothing again; a failed send stops the run and the rest go on the
next run. A send that timed out may still have been posted: it is marked
`"outcome": "unknown"` and not sent again, so check the group and delete its
entry to post it. Add an optional `"id"` (the review's id or date) when two
reviews could look the same (same name, no text, same reply).

## When it breaks

- **Yandex changed its dashboard.** The repo logic does not depend on the
  page; update the Chrome steps above and keep the JSON shapes.
- **Upload rejected.** Offer ids are Latin letters and digits, at most 20
  characters (`z`/`o` + 19 hex digits of the row id), currency `UZS`, prices
  whole sums; the file follows Yandex's own template
  (`https://yandex.uz/sprav/templates/price-list-template.xml`). Report the
  dialog's error text before changing the format.
- **Photos lost after an upload.** The upload replaces photos too; every item
  is sent with its card (or, with `--photo-pictures`, the zone photo or club
  logo). Open a card URL from the YML in Chrome: a 404 means the page is not
  published or the item is no longer on it; rerun `plan` and upload again.
- **A card looks wrong.** The route draws from the published page only: fix
  the offer, zone or game in the app, rerun `plan` (the `?v=` changes) and
  upload again. A cover that does not load (not in the showcase bucket, too
  slow) falls back to the gradient.

## 2GIS

2GIS business reads a price list from a link and re-reads it by itself (about
daily, at most every 3 days), so it follows the app with no upload and no run
of this script. Each branch has its own feed, the same items as the Yandex
list (price cards as pictures, hardware in the descriptions) as standard YML:

```
https://www.pixelgaming.uz/api/showcase/price-feed/<slug>.yml
```

In the branch's 2GIS business account: **Товары и услуги → Добавить → По
ссылке**, paste the club's link (`pixel-game-club`, `main-game-club`), save.
The address never changes. The feed lists only what the club's published
public page shows; a change in the app reaches the feed within about an hour
(edge cache) and 2GIS on its next read. A 404 means the page is not published
or the slug is wrong; a 503 is a failed database read, try again later.

## Google products

The same cards suit Google Business Profile → **Products** (Товары), which has
no API either: upload the PNGs from `artifacts/yandex/cards-<orgId>/` by hand
in the owner's Chrome, one product per item, with the name and price from
`plan-<orgId>.json`.
- **`replies` writes nothing.** No AI model key in `.env.local`: write the
  replies by hand in `replies-<orgId>.json` (or as `reply` in the reviews
  file) and rerun.
- **`report` not sent.** `TELEGRAM_BOT_TOKEN` missing, or the club has no
  `TELEGRAM_*_CLUB_ID` → `TELEGRAM_*_CHAT_ID` pair in `.env.local`.
