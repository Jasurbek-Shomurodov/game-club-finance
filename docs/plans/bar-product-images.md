# The bar, image based

Owner, 23 Dec 2026: "can you make bar like this? We need to redesign the bar
with image based. Do not push anything keep in the local I will test in
localhost." Two screenshots came with it: the Daily closeout table on Reports
(date rows with a summary line of label and value pairs, entries under each)
and today's Closing Stock product table (two-letter circles for products).

Reading: products are shown by picture, and the Closing Stock list is grouped
the way Daily closeout is (a group row with its summary, the items under it).

Built local only at first, with no migration, because local dev reads the
production database. The owner approved shipping it on 24 Dec 2026, with one
migration: `232_owner_only_product_insert.sql` (slice 8).

## What was found

- Products have no picture anywhere: no column, no files. `Avatar
  tone="neutral"` (initials) stands in on Closing Stock, Bulk Update, Products
  and Stock Purchase.
- The `showcase` storage bucket has no SELECT policy, so a folder cannot be
  listed from the browser; a picture per product in storage needs a migration
  (a `products.image_url` column or a policy). That is the follow-up once the
  owner approves going live; this plan does not do it.

## Where pictures live (owner, 23 Dec 2026)

This replaces the static files described in the next section.

- The files are in Cloudflare R2, under `library/` in the pictures' own private
  bucket (slice 6), never in the bucket of the database backups.
- The app serves them through `GET /api/bar-product-images/[file]`: members of
  at least one club only, and only for a file name that is a value of
  `PRODUCT_IMAGE_FILES` (or an upload's, slice 6). Any other name is a 404 that
  never reaches R2. The browser keeps a picture for a day
  (`private, max-age=86400`).
- `src/lib/barProductImageStore.ts` (server only) signs the read (SigV4) and
  accepts a plain picture file name, never a path. Without the pictures config
  (slice 6), or for a missing file, the drawn tile shows.
- `assets/bar-products/` is a local upload source kept out of git
  (`.gitignore`): the repository is public and the pack shots belong to the
  brands. Nothing in the app reads it. Adding a picture: upload the file to
  `library/` in the pictures bucket, add its line to `PRODUCT_IMAGE_FILES`.

## Where pictures came from at first (replaced by the section above)

A name-keyed library of files (first planned in the repo; they were never
committed):

- Files: `assets/bar-products/<slug>.webp` (or png/jpg), square, product on a
  plain background.
- `src/lib/productImages.ts` (pure, tested):
  - `productImageKey(name)`: lower case, trims, collapses spaces, `,` → `.`,
    so "GAZLI SUV 0,5" and "Gazli suv 0.5" share a key.
  - `PRODUCT_IMAGE_FILES: Record<key, file>`: the manifest. Starts empty (the
    owner has not yet said where pictures come from); adding a picture is one
    file and one line.
  - `productImageSrc(name)`: `/bar-products/<file>` or null.
  - `productArtKind(category, name)`: which drawn tile stands in when there
    is no picture: `water`, `soda`, `juice`, `energy`, `coffee`, `chips`,
    `chocolate`, `candy`, `pastry`, `hotFood`, `dairy`, `other`. Matched from
    the category text in uz/ru/en and a few name words (the club's categories:
    Вода, Выпечка и сладости, Газировка и соки, Горячая еда, Жвачка и конфеты,
    Кофе и чай, Курт, Прочее, Чипсы и сухарики, Шоколад и батончики,
    Энергетики).
- Both clubs sell the same brands, so one library serves both; it is not
  club data and holds nothing private.

## Components (PresentationFoundation)

- `ProductImage`: `{ name, category?, size: 'sm'|'md'|'lg'|'fill', className }`.
  A rounded square. With a picture: a plain `<img>` (`loading="lazy"`,
  `decoding="async"`, `object-contain`, empty alt, since the name is always
  beside it) on `bg-gray-100`; a failed load falls back to the drawn tile.
  Without: the drawn tile, an inline SVG of the kind (simple, two-tone, drawn
  with `currentColor` and system tones only; no hex, no new palette, no new
  keyframes) on a soft tint. `fill` takes the width of its parent with
  `aspect-square` for cards.
- `ProductImageSkeleton` beside it. Test file beside it. Export from the
  barrel; one line in the foundation `README.md` and in `DESIGN.md` §
  components ("Product picture → `ProductImage`; `Avatar` is for people").
- Replace every product `Avatar` with `ProductImage`: Closing Stock table
  row, Bulk Update modal rows, Products list, Stock Purchase (selected product
  and history rows). `Avatar` stays for people; update its doc comment.

## Closing Stock: the picture view

Placement: same page, same Products card. No new route.

- A view switch in the Products card header, beside the search: **Cards**
  (default) and **Table** (`SegmentedControl`, icons + labels). The choice is
  kept in `localStorage` per browser (`closing-stock:view`); read after mount
  so server and client markup agree.
- **Table** is today's table, unchanged except the picture in the product
  cell. Every CLS requirement about the table keeps holding in this view.
- **Cards** (new file `ClosingStockGallery.tsx` beside the page; it gets the
  rows, sections and handlers as props, no reads or formulas of its own):
  - One block per category (the same `rowSections`, same order, CLS-R09). Its
    header is a row in the Daily closeout manner (see the date group rows of
    the closeout table in `src/app/(dashboard)/reports/ReportsPage.tsx`):
    category name in bold, a count pill, then label and value pairs for that
    category from `summarizeStockRows` over its rows: Sold (pcs), Bar income
    (success tone when above 0), Bar profit, Stock value, Left (pcs). The
    header is sticky under the page header while its block scrolls. With one
    category picked the header still shows (it carries the summary).
  - Under it a grid of product cards: 2 per line on phones, 3 from `sm`, 4
    from `lg`, 5 from `xl`, 6 from `2xl`. A card, top to bottom:
    1. `ProductImage size="fill"`; over its corners: stock left as a pill
       (danger tone at 0, warning at 1 to 3, neutral above; hidden for made to
       order) and the row number.
    2. Name (two lines max, full name as `title`), sale price in bold.
    3. Badges exactly as the table's product cell: Made to order, Gift
       (promotions), owner write-off or correction badge (the write-off one
       opens `WriteOffDetailsModal` through the same handler).
    4. A quiet facts line: Opening N · Added +N (with the "Purchases: N"
       warning badge when `hasPurchaseMismatch`) · Closing N or Sold N,
       whichever is calculated; owners and admins also see Cost and stock
       value as the table does.
    5. The entered quantity as the same `Stepper` with the same aria-labels
       as the table (`Closing Stock · <name>` / `Sold Qty · <name>`), full
       card width; plain number when read-only.
    6. The Free (promo) input and promotion select under the same conditions
       as the table (CLS-R28).
    7. Foot: Bar income and Bar profit for the row.
    A row flagged by validation gets the danger ring and is scrolled into
    view as today. Cards use `.stagger` once per load, not on every keystroke.
  - The footer totals (CLS-R12) show as one summary bar under the blocks with
    the same figures as the table footer.
  - Loading: `ClosingStockGallerySkeleton` (header row + a grid of card
    shimmers with a square picture); `ClosingStockSkeleton` and the in-page
    loading state show the gallery shape (the default view). Silent reload
    dims the grid and disables inputs like the table.
- Search, category chips, glance taps, empty states, save, draft, bulk update,
  write-off, leave guard, phone Save bar: untouched, shared by both views.
- Bulk Update modal rows: picture instead of initials.

## Products and Stock Purchase

Pictures only (`ProductImage` in place of the initials). No layout change in
this slice.

## Copy

`closingStock.view.label`, `.cards`, `.table`, and the category summary
labels where no existing key fits (reuse `soldQty`, `barIncome`, `barProfit`,
`stockValue` and friends first). en, ru, uz together.

## Module requirements

`docs/modules/bar-closing-stock.md`:
- kept: every existing ID. CLS-R07, R08, R10, R12, R13 gain "in Table view";
  CLS-R52 names the gallery skeleton.
- added: CLS-R58 view switch and its memory; CLS-R59 category block header
  and its figures; CLS-R60 product card contents and parity with the table
  cells; CLS-R61 product pictures (`ProductImage`, library, drawn fallback).
- `bar-products.md` and `bar-stock-purchase.md`: one added requirement each
  for the picture.

## Tests

- `src/lib/productImages.test.ts`: key normalisation, manifest lookup, every
  club category maps to a kind, unknown → `other`.
- `ProductImage.test.tsx`: picture when the library has one, drawn tile
  otherwise, empty alt.
- `e2e/p0.spec.mjs`: the specs address inputs by aria-label, which both views
  share; check each Closing Stock spec still holds with Cards as the default
  (the phone specs UI-001/UI-002 especially) and fix what the view changes.
  Add one step that switches to Table and back.

## Slices

1. Pictures: `productImages.ts`, `ProductImage`, replace product `Avatar`s on
   the four surfaces, docs, tests.
2. Closing Stock Cards view, switch, skeletons, copy, module file, e2e.

## Follow-ups (not in this work)

- Real pictures: the owner decides (pack shots from the web, or own photos).
- Going live: `products.image_url` + upload on Products (migration), then the
  library becomes the fallback.

## Slice 6: add or replace a picture from the app (owner, 24 Dec 2026)

Goal: on Products, the owner picks a photo for a product (one that has none, or
to replace the current one) and every bar page shows it. Local only for now, no
database change (localhost uses the production database).

### Storage

- A second private R2 bucket only for pictures, named by `R2_IMAGES_BUCKET`
  (the owner will create `game-club-bar-images`), with its own Object Read &
  Write key in `R2_IMAGES_ACCESS_KEY_ID` / `R2_IMAGES_SECRET_ACCESS_KEY`.
  "Images config" = those three plus `R2_ACCOUNT_ID`, all set.
- Layout in that bucket: `library/<file>` (the files of `PRODUCT_IMAGE_FILES`),
  `custom/<file>` (uploads), `custom/index.json` (which product name uses which
  upload).
- Reads: only with images config, from the images bucket. Without it there are
  no pictures and the drawn tiles show (changed 24 Dec 2026 after review: the
  first version fell back to the backup bucket).
- Writes: only with images config; without it the upload answers 503
  `notConfigured`. No read or write uses `R2_BUCKET`, `R2_ACCESS_KEY_ID` or
  `R2_SECRET_ACCESS_KEY`. Guard this with a test. The guard also refuses any
  images bucket whose name contains "backup", because the backup settings are
  not set on Vercel.
- Index: `{ version: 1, items: { [productImageKey(name)]: { file, updatedAt } } }`.
  An upload is a new object `c-<first 32 hex of sha256(key)>-<base36 time>.<ext>`
  (new name each time, so browser caches never show the old picture), then the
  index is rewritten. Use a conditional write (`If-Match` on the index ETag,
  `If-None-Match: *` when it does not exist) and retry once on 412. The old
  object is left in place (no delete permission needed in code paths).
- Pictures stay keyed by product name and shared by both clubs, as the library is.

### API (all under `src/app/api/bar-product-images/`)

- `GET /api/bar-product-images` : signed-in; returns `{ items: { key: file } }`
  from the index (empty when not configured or no index), `Cache-Control:
  private, no-cache`. Also returns `canUpload` (images config present and the
  user is an owner; null when the membership check failed). A user with no club
  membership gets 403.
- `POST /api/bar-product-images` : owner only (owner of at least one club, same
  membership check style as `src/app/api/showcase/refresh/route.ts`; `auth.getUser()`).
  Multipart `name` + `file`. Validate: name non-empty and ≤ 200 chars; file ≤ 1 MB;
  type decided from magic bytes (webp, jpeg, png only), never from the client's
  type or file name. 401/403/400/413/503 with `no-store`. Returns `{ key, file }`.
- `GET /api/bar-product-images/[file]` : keeps the library allowlist; also serves
  a name matching `^c-[0-9a-f]{32}-[0-9a-z]{1,12}\.(webp|jpg|png)$` from
  `custom/` (images config only). Nothing else reaches R2. Custom files may be
  cached `private, max-age=31536000, immutable` (names never repeat).
- Extend `src/lib/barProductImageStore.ts` (server-only): generalise the SigV4
  signer to PUT with a body hash, keep the GET signer's tests green.

### Client

- The browser shrinks the chosen photo before upload: longest side 512 px,
  WebP (JPEG if the browser cannot encode WebP), via canvas; pure sizing maths
  in `src/lib` with tests.
- Overrides reach `ProductImage` through one shared loader (a small provider or
  module-level cached fetch in `src/lib`, loaded once per page view and
  refreshed after an upload); `productImageSrc` takes the overrides and an
  override wins over the library. Not a per-image request.
- Placement (system-design section 2): Products owns the product, so the action
  lives there only: in the product's edit form/row, the picture is shown with a
  "Change picture" / "Add picture" action, visible to owners when `canUpload`.
  Other bar pages only show the result. Use PresentationFoundation components,
  `useToast` for success/failure, a busy state, and a hidden file input behind
  a `Button` (accept image/*). When uploads are not configured, owners see the
  action disabled with a one-line hint.
- Copy in en/ru/uz together. Skeletons unchanged unless the layout changes.

### Requirements and tests

- `docs/modules/bar-products.md`: new requirement (next free PROD id) for the
  owner-only picture change; `bar-closing-stock.md` CLS-R61 wording if needed.
- Tests: store (PUT signing, key naming, index merge, conditional retry, never
  the backup bucket/key for writes), routes (401, 403 non-owner, 400 bad type by
  magic bytes, 413, 503 not configured, 200), `productImageSrc` with overrides,
  sizing maths, ProductImage with an override.
- Not in this slice: removing a custom picture, several pictures per product,
  a database column (comes with the shared catalogue), copying the library to
  the new bucket (done by hand once the key exists).

## Slice 7: tappable product cards on Closing Stock (owner, 24 Dec 2026)

Goal: on the Closing Stock Cards view, tapping a card's picture or name opens
that product, so the owner can add or change its picture without leaving the
count.

- The picture and the name of each card in `ClosingStockGallery` become one
  tappable target (system-design tappability rules: `Card`/foundation `onClick`
  or a foundation button, `.tappable`, never an `onClick` on a `div`). The
  minus, plus and quantity field keep working exactly as now and are not part
  of the target.
- The tap opens a `Modal` on Closing Stock itself (no navigation), so counts
  typed but not saved stay in the page state untouched. The modal shows the
  picture large, the name, category, sale price and current stock (figures the
  page already has; no new reads), the picture action for owners (reuse
  `ProductPictureField`; move it to a shared place under `src/components` since
  two routes now use it), and a link "Open in Products" built with
  `src/lib/detailLinks.ts` if a helper for the product exists, else the plain
  Products path. Leaving by that link follows the page's existing unsaved-count
  guard if there is one; if there is none, show the link only when no count is
  unsaved.
- Everyone who can open Closing Stock can open the modal; only owners see the
  picture action (same `canUpload` rule as Products).
- After an upload the card shows the new picture at once (shared overrides loader).
- Copy in en/ru/uz. Skeleton unchanged (no layout change).
- Module file: new requirement in `docs/modules/bar-closing-stock.md` (next
  free CLS id). Tests: gallery test for the tap target (opens the modal, steppers
  do not), unsaved count survives open/close, owner-only action.

## Slice 8: only the owner adds a bar product (owner, 24 Dec 2026)

Rule from the owner: "admins should not have ability to add new product they
should ask only owner to add". Admins keep editing, archiving and unarchiving.

- The only code path that creates a product is the insert in
  `ProductsPage.tsx` (PROD-R20), allowed today for admin and owner by the RLS
  policy `club_admin_insert_products` (migration 033). Confirm no other path
  (Stock Purchase, Bulk Update, RPCs, API routes, bots) inserts into `products`
  and say so in the hand-back.
- App: "Add product" (page header and the empty state) is shown to owners only.
  Admins see a short plain note in its place ("Only the owner can add a
  product. Ask the owner to add it.", en/ru/uz) built from foundation
  components; the save handler also refuses a create for a non-owner.
  Staff/other roles stay as they are.
- Database: the insert policy becomes owner only (same feature check kept).
  Migration `232_owner_only_product_insert.sql` (drafted outside `migrations/`
  until the owner approved shipping on 24 Dec 2026) alters that one policy in
  place.
- Module file `docs/modules/bar-products.md`: PROD-R01, PROD-R16/R19/R20 and
  any other requirement that says "owners and admins" for adding are edited to
  owner only, in the same change; name the migration.
- Tests: the pure role rule (who may add) in `src/lib` with a unit test; update
  any e2e spec that adds a product as an admin.

## Slice 9: product search in any language

**Goal.** Typing a product in Uzbek Latin, Russian Cyrillic or English finds it,
whatever script the club wrote its name in: "kola", "кола", "cola" and "coca"
all find "Coca cola 0,5" and "Кока кола 0.5"; "suv", "вода" and "water" find
"GAZLI SUV 0,5" and "Газированный 0.5". The shown name does not change: the
product keeps the name the club gave it. No database change, local only.

**Placement.** One pure module `src/lib/productSearch.ts` (+ test), used by
every bar product search: Products (`ProductsPage.tsx` filter), Closing Stock
(`ClosingStockPage.tsx` needle filter, list and Cards view), Bulk Update
(`BulkStockUpdateModal.tsx`), and the Stock Purchase text search
(`fetchProductIdsByName`: keep the repository read, but let it match the club's
product names in memory with the same function instead of a plain `ilike`, or
OR the `ilike` over the expanded variants; whichever keeps one read and the
existing behaviour for archived products). Any other product picker on the bar
pages that filters by name uses it too. Search of people, comments or payment
methods is untouched.

**How it matches.**
- `productSearchFold(text)`: lower case, decimal comma to point, apostrophes
  and hyphens dropped, Cyrillic transliterated to Latin (Russian and Uzbek
  Cyrillic letters), then a light phonetic fold so spellings meet: `c` before
  a/o/u and `ck`/`q` to `k`, `x`/`kh` to `h`, `w` to `v`, `y`/`j`/`й` to `i`,
  `ph` to `f`, `oo`/`ou` to `u`, `ё`/`yo` to `o`... and doubled letters
  collapsed. Tune the fold against the real names below; it must not make
  short queries match everything.
- A small dictionary of word groups that transliteration cannot join, each
  group folded to one token: suv/вода/water; gazli/газированный/газ/sparkling;
  gazsiz/без газ/still; banka/жб/banichniy/can; shisha/бутылка/butilka/bottle;
  katta/кота/котта/большой/big/large; kichik/кичкина/маленький/small;
  choy/чай/tea; kofe/кофе/coffee; qurt/курт; sharbat/сок/sok/juice;
  energetik/энергетик/energy; yong'oq/орех/nut; pista/фисташка/pistachio;
  bodom/миндаль/almond; plus brand spellings seen in the two clubs:
  fuste/фусте/fuse tea; кола/cola/coca; лайс/lays/lay's; гризли/grizzy/grizzly;
  бруни/brunne/brownie; сенгвич/senvich/sandwich/sendvich; хот дог/xot dog/
  hot dog; ред булл/redbull/red bull; палпи/pulpy; швапс/schweppes;
  прингелс/pringles; кирешки/kirieshki; монтелла/montela; мохито/moxito/mojito;
  флеш/flash; горилла/gorilla; адреналин/adrenalin; боржоми/borjome/borjomi;
  чортоқ/chortoq/chirtoq.
- `matchesProductSearch(query, name, category?)`: every word of the folded
  query must be found (as a substring) in the folded name + category, or in the
  dictionary-expanded form. An empty query matches all. The category keeps
  matching where it matches today (Products, Bulk Update), but only from the
  start of a category word: "шок" lists "Шоколад и батончики", "кола" does not.
- For the name, the current plain substring behaviour is a subset: any name that
  matched before still matches.

**Tests.** `productSearch.test.ts` with a table of real names from both clubs
(the pairs in the shared bar list plan) and queries in three scripts, plus
negatives ("fanta" does not find Coca-Cola; "0.5" still narrows by size; one
letter does not match everything by accident beyond today's behaviour). Update
the page tests that cover search (`ProductsPage.test.tsx`,
`ClosingStockPage.test.tsx`, `closingStockView.test.ts` if the filter lives
there).

**Module requirements.** Edit the search requirement in
`docs/modules/bar-products.md`, `bar-closing-stock.md` and
`bar-stock-purchase.md` (new IDs where there is no search requirement yet):
search matches a product's name written in Latin, Cyrillic or English.

**Not in this slice.** Stored per-language names (needs the shared catalogue
and a migration), showing a translated name, search outside the bar pages.

## Slice 10: product pictures on Write-offs and the remaining bar surfaces

**Goal.** Every place on the bar pages that shows a product shows its picture
(`ProductImage`, with uploads through the shared overrides loader), not a letter
circle or a bare name. Local only, no database change, no formula change.

**Where.**
- `src/components/stock-adjustments/StockAdjustmentsLedger.tsx`: the "All
  adjustments" table rows (today `Avatar` with letters such as B2, M) and the
  "Products adjusted most" list get the product picture at the size the other
  bar tables use. Its loading skeleton keeps the same shape.
- `WriteOffDetailsModal.tsx`, `StockWriteOffModal.tsx` (product picker and
  chosen product), `ShortageChargeSheet.tsx`: the product shown gets its picture.
- Audit the other bar surfaces that list products by name and add the picture
  where a row stands for one product: Promotions (`docs/modules/bar-promotions.md`),
  the purchase details, any product list in Reports or money details that
  belongs to the bar. A row that is not one product (a day, a payment, a
  person) stays as it is. People keep `Avatar`.
- The picture for a row comes from the product's current name, as on the other
  pages. A deleted product with no name falls back to the drawn tile.

**Rules.** Keep every requirement in `docs/modules/bar-write-offs.md` (figures,
filters, tappable rows, permissions); add one requirement there for the picture
and one in `bar-promotions.md` if that page changes. Use `ProductImage` from
PresentationFoundation; no new component unless two places need the same
"picture + name" cell, in which case add one small shared cell under
`src/components/bar/`. Update `StockAdjustmentsLedger.test.tsx` and add tests
for any new cell.

## Slice 11: product names per language, search across all of them

**Owner's ask (25 Dec 2026).** A product shows its name in the language the
user selected. Search finds it whichever language or alphabet the query is
typed in, even when the app is in another language. The search bar itself
gets better.

**Data model.** One additive migration (next free number at build time, plus
`npm run migrations:manifest`): three nullable text columns on
`public.products`: `name_uz`, `name_ru`, `name_en`. `name` stays the main
name and is never rewritten by this slice. No backfill in this migration (a
separate, owner-approved data migration fills them later). Existing RLS on
`products` already covers the columns; check that the cost-price column
grants/guards (see `costPricePermissions.test.ts`) do not need the new
columns listed, and that only the owner may edit them if the product update
path has column rules. Keep the migration compatibility fallback (invariant
8): every read must still work when the columns are missing.

**Pure helpers (`src/lib/productNames.ts`, tested).**
- `productDisplayName(product, locale)`: the locale's name when it is a
  non-blank string, otherwise `product.name`.
- `productSearchNames(product)`: `name` plus the three language names, blanks
  dropped, for search.

**Search.** `matchesProductSearch` accepts one name or a list of names; every
caller (Products, Closing Stock list and cards, Bulk Update, Stock Purchase
via `fetchProductIdsByName`, which then selects the name columns too) passes
all names. Also move the command palette (Cmd+K) product results onto
`matchesProductSearch` if it lists products; if it does not list products,
leave it and say so.

**Display.** Every bar surface that shows a product name through
`ProductNameCell`, the Closing Stock cards/list/product window, Products
list, Bulk Update, Stock Purchase, Write-offs, Promotions and the Daily
Report stock table shows `productDisplayName(product, locale)` (`useLocale`
from next-intl). Repositories/readers that feed those surfaces select the
three columns. Reports totals, exports, the Telegram report and the assistant
keep `name` in this slice (list what was left in the hand-back). Pictures
keep keying on `name`, never on the display name.

**Products form (owner only).** Under the Name field, three optional fields
"Name in Uzbek / Russian / English" with a one-line hint that an empty field
shows the main name. Admins see them read-only or not at all, following how
the form already treats owner-only fields. Save through the existing product
update path.

**Search bar.** On Products and Closing Stock: show the count of matches
beside the box when there is a query ("12 of 96"), and an empty state that
says nothing matched and offers a Clear button. When a row matched by a
name other than the one shown, show the matched name as a small second line
("also: Кола 0.5") so the user sees why it is listed. Use `SearchInput` and
PresentationFoundation parts only; no new global CSS.

**Copy.** en/ru/uz together. **Skeletons.** Update if the Products form or
rows change shape. **Module files.** Add requirements to
`docs/modules/bar-products.md` (names per language, owner-only editing,
search across names, match count) and the matching lines in
`bar-closing-stock.md`, `bar-stock-purchase.md`, `bar-write-offs.md`,
`bar-promotions.md`, `daily-report.md` where the shown name changes.

**Tests.** Unit tests for the helpers and the widened search; component
tests for the form fields, match count and "also:" line; a migration test in
the style of `ownerOnlyProductInsertMigration.test.ts`.

**Not in this slice.** Filling the names for existing products, merging the
two clubs' names, a shared catalogue table, Telegram/report names.

**Shared tree.** Other work is uncommitted in this checkout (bar till,
publicSite, proxy, assistant prompt). Do not touch, revert or format those
files; `migrationManifest.json` already has someone else's edit, so add to
it without dropping theirs.
