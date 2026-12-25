# Products: requirements

| | |
|---|---|
| Routes | `/products` (no query parameters; the command palette hands a search text over in memory through `usePageSearch('products')`) |
| Area and nav | Bar (`system-design.md` §1); tab "Products" of the bar tab row (`useSectionTabs('bar')`). For a viewer, the sidebar "Bar" item opens this page with no tab row |
| Who | Feature `inventory` (`src/lib/permissions.ts`; owner, admin and viewer by default). Owner: everything, including adding a product, cost price, opening stock, tracking mode and deletion. Admin: edits products (no cost, opening stock or tracking mode), makes them active or inactive, reorders, and asks the owner to add a new one (PROD-R38). Viewer: read-only, opens a product's details |
| Code | `src/app/(dashboard)/products/` (`ProductsPage.tsx`, `ProductsSkeleton.tsx`, `loading.tsx`, `page.tsx`); `src/components/bar/ProductPictureField.tsx`, `ProductNameFields.tsx`, `ProductSearchBox.tsx`, `ProductAlsoNamed.tsx`; `src/lib/productNames.ts`, `src/lib/supabase/products.ts`, `src/lib/supabase/barProductSales.ts` (read through `loadProductSales`, `src/lib/usecases/inventory.ts`), `src/lib/productWrites.ts`, `src/lib/productSections.ts`, `src/lib/productSearch.ts`, `src/lib/calculations/stock.ts`, `src/lib/calculations/productSales.ts`, `src/lib/sheetExport.ts`, `src/components/ExportButton` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

The bar's catalog: what each product sells and costs, how much is on the shelf, how fast it sells and when it runs out, and the place to add, edit, order and retire products.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R01 | Page header "Products" with the bar tab row; the owner only gets an "Add product" button (outline when the catalog is empty, since the empty state carries the primary one); admins see a note under the header in its place (PROD-R38). | `ProductsPage.tsx` | `e2e: NAV-001`, `src/app/(dashboard)/products/ProductsPage.test.tsx` |
| PROD-R02 | When the club has saved counts in the last 30 days, a "Sales in the last 30 days" section (with "N days counted") shows four MetricCards: Units sold, Sales income, Profit (label adds the margin %), Top product. | `ProductsPage.tsx` | gap |
| PROD-R03 | Catalog card: title, result count "X of Y" (live status), Export button, and for owners and admins a Reorder toggle; then search, stock chips (All, Low stock, Out of stock, Inactive), category chips (only when categories exist), sort chips (Catalog, Best sellers, Runs out first; only when sales exist). | `ProductsPage.tsx` | gap |
| PROD-R04 | Catalog table columns: Name (in the app's language, PROD-R39, with the product's picture, PROD-R36; inactive names muted), Order (reorder mode), Category badge (from `lg`, only when not sectioned), Sale price, Cost price (from `lg`), Sold in 30 days with income (when sales exist), Current stock badge (or "Made to order") with days left under it, Active status (from `sm`), Edit icon (owner/admin). Header is sticky; phone rows are cards. | `ProductsPage.tsx` | `e2e: UI-002` |
| PROD-R36 | Every catalog row starts with the product's picture (`ProductImage`, 32px): the photo an owner uploaded for its name (PROD-R37), else its photo from the picture library (`src/lib/productImages.ts`: files kept in private R2 storage (`src/lib/barProductImageStore.ts`) and served by `/api/bar-product-images/[file]` to signed-in users only and only for the file names the library lists or an upload was given, looked up by the product's name whatever its case, spacing or decimal comma), or, while the library has none or the photo fails to load, a drawn neutral tile of the product's kind picked from its category and name (`productArtKind`). Added 23 Dec 2026: pictures replace the two-letter initials. | `src/components/PresentationFoundation/ProductImage.tsx`, `src/lib/productImages.ts`, `src/lib/barProductImageStore.ts`, `src/app/api/bar-product-images/[file]/route.ts` | `src/lib/productImages.test.ts`, `src/lib/barProductImageStore.test.ts`, `src/app/api/bar-product-images/[file]/route.test.ts`, `src/components/PresentationFoundation/ProductImage.test.tsx` |
| PROD-R05 | In Catalog sort with no category chip and categories present, the table groups rows under one header per category with its product count (`groupByCategory`). | `ProductsPage.tsx`, `src/lib/productSections.ts` | `src/lib/productSections.test.ts` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R06 | Sales figures come from `buildProductSalesSummary(products, rows)` over `get_bar_product_sales` for the 30 days ending on the business date (`salesPeriodStart`); before migration 149 the daily counts are summed in the browser (`fetchBarProductSales`, read through `loadProductSales`; units, sales and cost held to the Dashboard, the Monthly Report and the assistant by the agreement test). Units = Σ sold; Income = Σ bar income; Profit = Σ (bar income − bar cost), so giveaway and write-off costs reduce it; margin % = profit / income, one decimal, none when income is zero. | `src/lib/calculations/productSales.ts`, `src/lib/usecases/inventory.ts` | `src/lib/calculations/productSales.test.ts`, `src/lib/supabase/barProductSales.test.ts`, `src/lib/usecases/inventory.test.ts`, `src/lib/usecases/agreement.test.ts` |
| PROD-R07 | "Days counted" and the pace use the days the club saved a count (`countedDays`), not 30; days left = floor(current stock / (sold / counted days)) for tracked products that sold; none for made-to-order, unsold or out-of-stock products. Days left of 3 or fewer show in the warning tone. | `buildProductSalesSummary`, `ProductsPage.tsx` | `src/lib/calculations/productSales.test.ts` |
| PROD-R08 | Top product = the product with the highest 30-day income (none when nothing sold). | `bestSeller` in `ProductsPage.tsx` | gap |
| PROD-R09 | Stock badge level from `stockLevel(current_stock, low_stock_threshold)`: out (danger), low (warning, at or under the threshold, default 5 via `resolveLowStockThreshold`), otherwise neutral; shown with "N pcs". | `src/lib/calculations/stock.ts` | `src/lib/calculations/stock.test.ts`, `qa: STOCK-005` |
| PROD-R10 | Unit cost is shown with fractions (`formatUnitCurrency`); stock value is not a column here (Closing Stock and Dashboard own it). | `ProductsPage.tsx` | `qa: STOCK-003`, `qa: STOCK-004` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R11 | Search matches name or category in any language (`matchesProductSearch`: Latin, Cyrillic or English spelling, so "kola", "кола" and "cola" find the same products and "suv", "вода" and "water" find water; every word typed must match; whatever a plain case-insensitive search finds in the name is still found; in the category a typed word must start a word, so "шок" lists "Шоколад и батончики" and "кола" does not), client-side, no extra request. It reads the main name and every language name (PROD-R41). A product picked in the command palette opens the page with the search set to the name shown there. Changed 24 Dec 2026: any language. Changed 25 Dec 2026: every name. | `filteredProducts`, `src/lib/productSearch.ts`, `usePageSearch` | `src/lib/productSearch.test.ts`, `ProductsPage.test.tsx`, `e2e: CMD-001`, `qa: STOCK-007` |
| PROD-R12 | Stock chips: All; Inactive = inactive products; Low / Out = active tracked products at that level only. One category chip at a time; a category that disappears clears its chip. | `filteredProducts` | gap |
| PROD-R13 | Sort: Catalog keeps `sort_order` then name; Best sellers orders by 30-day income; Runs out first orders by days left, products with no runway last. | `filteredProducts` | gap |
| PROD-R14 | The "no results" state offers Clear filters, which resets search, category and stock chip. | `ProductsPage.tsx` | gap |
| PROD-R15 | Reorder mode shows the whole catalog unfiltered, hides the filter rows behind an explanation, and adds up/down buttons per row. | `ProductsPage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R16 | Add (owner only, PROD-R38) / Edit (owner and admin) product modal fields: Name (required, 120 chars), the name in Uzbek, Russian and English (optional, owner only, PROD-R40), Category (80 chars, suggestions from existing categories), Sale price (`CurrencyInput`, required while active), Cost price, Current stock, Low-stock threshold (default 5, blank means default, explicit 0 kept), "Made to order" checkbox, Active checkbox. | `ProductsPage.tsx`, `src/lib/productWrites.ts` | `src/lib/productWrites.test.ts` |
| PROD-R17 | Validation (`validateProductForm`): name required; an active product needs a sale price above zero; an inactive product may keep zero. | `validateProductForm` | `src/lib/productWrites.test.ts` |
| PROD-R18 | Cost price is editable by the owner only (lock icon and hint for others); the update sends cost only when the owner changed it, so an untouched fractional average is not rounded; sale price likewise only when edited. | `buildProductUpdatePayload` | `src/lib/productWrites.test.ts`, `src/lib/supabase/costPricePermissions.test.ts` |
| PROD-R19 | Opening stock and tracking mode are set once, at creation, which is the owner's alone, PROD-R38 (whole units, zero for made-to-order); when editing they are locked, because stock moves only through purchases, counts and write-offs. | `buildProductInsertPayload` | `src/lib/productWrites.test.ts` |
| PROD-R20 | Create (owner only; `handleSave` refuses it for anyone else, PROD-R38) inserts into `products` with `club_id` and `sort_order` = max + 1 (retrying without `sort_order` on an older database); edit updates `.eq('club_id').eq('id')` and treats zero updated rows as a failure (RLS). Success: close, toast, `announceActivity(clubId)` (Telegram activity notice for new products), silent reload. | `handleSave` | `e2e: HIST-001` (product creation recorded); UI gap |
| PROD-R21 | Delete (owner only, in the edit modal) confirms (mentioning units still in stock) and soft-deletes: `is_deleted = true`, `is_active = false`, `deleted_at` now. Ledger history stays; the row leaves the catalog. Errors show a generic message, never raw database text. | `handleDelete` | `src/lib/supabase/productArchive.test.ts` |
| PROD-R22 | An inactive product can be edited and reactivated (info note in the modal); an archived product cannot be saved (warning note, Save disabled, edit icon disabled). | `ProductsPage.tsx` | gap |
| PROD-R37 | The Edit product modal opens, for the owner only, with the product's picture (80px) and a button that sets or replaces it: "Add picture" when the product has none, else "Change picture". The browser shrinks the chosen photo (longest side 512 px, WebP, or JPEG where the browser cannot write WebP) and `POST /api/bar-product-images` stores it at once, apart from the form's Save; the modal is locked meanwhile, a toast says how it went, and every bar page shows the new picture. The same button is in the product modal of Closing Stock (CLS-R62). The picture belongs to the saved product name (`productImageKey`) and is shared by the clubs, so a renamed product looks its picture up by the new name; while the typed name stands for another picture than the saved one, the button is disabled with the hint "Save the new name first". The route accepts a signed-in owner of at least one club, a name up to 200 characters and a WebP, JPEG or PNG (told by its bytes) up to 1 MB. The browser gives an upload 60 seconds, longer than the server's storage requests can take (50), then says it failed. `GET /api/bar-product-images` lists the uploads to members of at least one club (403 for a sign-up with none) and says whether the user can upload; when that check fails it says so, and the button stays on. Pictures are read from and uploaded to only the pictures' own private R2 bucket with its own key (`R2_IMAGES_BUCKET`, `R2_IMAGES_ACCESS_KEY_ID`, `R2_IMAGES_SECRET_ACCESS_KEY`), never to the bucket or with the key of the database backups (a bucket with "backup" in its name is refused); until those are set no picture is read either (every product shows its drawn tile), an upload is answered 503 and the button is disabled with a hint. Added 24 Dec 2026. | `src/components/bar/ProductPictureField.tsx`, `src/lib/productImageOverrides.ts`, `src/lib/productImageUpload.ts`, `src/lib/barProductImageStore.ts`, `src/app/api/bar-product-images/route.ts` | `src/components/bar/ProductPictureField.test.tsx`, `src/lib/productImageOverrides.test.ts`, `src/lib/productImageUpload.test.ts`, `src/lib/barProductImageStore.test.ts`, `src/app/api/bar-product-images/route.test.ts` |
| PROD-R23 | Reorder moves a product up or down by swapping positions (`planProductReorder`), updates the list at once and writes through `updateProductSortOrders` (club-scoped, zero rows is a failure); a failure toasts (a missing `sort_order` column has its own message) and reloads. | `moveProduct` | `src/lib/productWrites.test.ts`, `src/lib/supabase/products.test.ts` |
| PROD-R24 | Export downloads `products-<business date>.xlsx` of the filtered, sorted catalog: name, category, sale price, cost price, current stock (blank for made-to-order), sold in 30 days and income (with totals), status. | `exportProducts`, `sheetFileName` | `src/lib/sheetExport.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R25 | Units sold, Sales income and Profit open `/bar-money-details?from=<30-day start>&to=<business date>` (`moneyDetailsHref('bar', ...)`) when the member may open that page; otherwise they are plain. | `salesDetailsHref` | gap |
| PROD-R26 | Top product opens that product: the edit modal for owners and admins, the details modal for others. | `ProductsPage.tsx` | gap |
| PROD-R27 | A row tap opens the edit modal for owners and admins and the read-only details modal for others; in reorder mode rows are not tappable. | `onRowClick` | gap |
| PROD-R28 | Details modal (non-editors): category, sale price, cost price, margin per unit, current stock or "Made to order", low-stock threshold, and with sales: sold in 30 days, income, profit, runs out in N days; for a tracked product, when the member may open Stock Purchase, a "Buy this product" button to `stockPurchaseHref({ id, shortfall: 0 })` (`/stock-purchase?product=<id>`). | `ProductsPage.tsx` | `src/lib/detailLinks.test.ts` (href) |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R29 | Viewers see the catalog read-only (no Add, Reorder, Edit; skeleton has 5 columns instead of 7). Cost price is visible to every role (column from `lg` and in the details modal). | `ProductsPage.tsx` | `e2e: AUTH-003` (viewer opens Products); cost visibility contradicts `qa: STOCK-006` |
| PROD-R30 | Direct cost-price changes, opening stock, tracking mode and deletion are owner-only in the database too; admins cannot create a product at all (PROD-R38), and the cost trigger would refuse a non-zero cost from them as a second guard. | RLS and triggers (migrations 056, 058) | `src/lib/supabase/costPricePermissions.test.ts`, `src/lib/supabase/productArchive.test.ts` |
| PROD-R38 | Only the owner adds a product (`canAddProduct`). Admins get no "Add product" button; "Only the owner can add a product. Ask the owner to add it." stands under the page header, or in the empty state when the catalog is empty. They keep editing, reordering and making products active or inactive. Products are created nowhere else in the app. The database refuses anyone else's insert too: policy `club_admin_insert_products`, owner only since migration `232_owner_only_product_insert.sql`. Added 24 Dec 2026. | `src/lib/permissions.ts`, `ProductsPage.tsx`, migration 232 | `src/lib/permissions.test.ts`, `src/app/(dashboard)/products/ProductsPage.test.tsx`, `src/lib/supabase/ownerOnlyProductInsertMigration.test.ts` |
| PROD-R39 | A product has one main name and an optional name per app language (`products.name_uz`, `name_ru`, `name_en`, migration 235). Every bar page shows the name of the language the app is in, or the main name where that one is empty (`productDisplayName`): the catalog table, its best-seller figure, edit labels and the viewer's details here, and the pages of CLS-R63, PUR-R49, WO-R43, PROMO-R20 and DR-R36. The main name is never rewritten: pictures (PROD-R36), the Excel export, Reports and Money details, Salaries, History, Telegram and the assistant keep using it. On a database without the columns every read still works and shows main names (`withProductNameColumns`). Added 25 Dec 2026. | `src/lib/productNames.ts`, `src/lib/supabase/products.ts`, `ProductsPage.tsx`, migration 235 | `src/lib/productNames.test.ts`, `src/lib/supabase/products.test.ts`, `src/app/(dashboard)/products/ProductsPage.test.tsx` |
| PROD-R40 | Under Name the product form has "Name in Uzbek", "Name in Russian" and "Name in English" (120 chars each, all optional) with a line saying an empty field shows the main name, which stands faintly in the empty field. Only the owner edits them; an admin sees them locked with the reason, as the cost price. Only the names the owner changed are sent, a cleared one as null, so other edits save on a database without the columns; a name typed there is refused with its own message. The database refuses anyone but the club's owner too (trigger `enforce_product_language_names_owner`, migration 235). Added 25 Dec 2026. | `src/components/bar/ProductNameFields.tsx`, `src/lib/productWrites.ts`, `ProductsPage.tsx`, migration 235 | `src/components/bar/ProductSearch.test.tsx`, `src/lib/productWrites.test.ts`, `src/lib/supabase/productLanguageNamesMigration.test.ts` |
| PROD-R41 | A search finds a product by any one of its names, whatever language the app is in (`productSearchNames` with `matchesProductSearch`; the words typed must all be in the same name, or the category). While there is a query the match count stands beside the box ("12 of 96", other filters included). A row found by a name other than the one shown says so on a small second line ("also: Кола 0.5"). When nothing matches, the empty state names the query when no category or stock filter is on (otherwise it says no products match the filters) and offers Clear filters. Added 25 Dec 2026. | `src/components/bar/ProductSearchBox.tsx`, `src/components/bar/ProductAlsoNamed.tsx`, `src/lib/productNames.ts` | `src/components/bar/ProductSearch.test.tsx`, `src/lib/productSearch.test.ts`, `src/app/(dashboard)/products/ProductsPage.test.tsx`, `src/app/(dashboard)/products/ProductsPageFilters.test.tsx` |
| PROD-R31 | The catalog read is `fetchProductsOrdered(clubId)` (club-scoped, archived excluded, `sort_order` then name, with fallbacks for older databases). Switching clubs closes the editor and leaves reorder mode so nothing saves against the new club. | `src/lib/supabase/products.ts`, `ProductsPage.tsx` | `src/lib/supabase/products.test.ts`, `e2e: AUTH-002` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R32 | Route `loading.tsx` and the in-page loading render `ProductsSkeleton` (sales heading with 4 metric shimmers, catalog card with heading, search, three chip rows and the table). While the sales read is still loading after the catalog, `ProductSalesSkeleton` holds the sales section's place. | `ProductsSkeleton.tsx` | gap |
| PROD-R33 | A failed first load shows `LoadErrorAlert` with Retry; a failed silent reload keeps the catalog and shows the alert above it. A failed sales read leaves the catalog usable without sales tiles, column or sort. | `ProductsPage.tsx` | gap |
| PROD-R34 | An empty catalog shows "No products" with a description and an "Add product" action for the owner, the note of PROD-R38 for admins, and the title alone for viewers. | `ProductsPage.tsx` | `src/app/(dashboard)/products/ProductsPage.test.tsx` |
| PROD-R35 | Sale prices and money use `formatCurrency` (thousands separators), unit cost `formatUnitCurrency`, counts `formatNumber`; copy from `products` and `common` messages in en/ru/uz. | `ProductsPage.tsx` | `e2e: UI-001` |

## Links into this page

- Closing Stock: Stock value KPI and Total products tile, the "View products" empty-state link, and "Open in Products" in a card's product modal (CLS-R62).
- Stock Purchase: the "no tracked products" empty state's "Go to products".
- Dashboard: Inventory value for the current month (`productsHref`, when allowed).
- Command palette: Products page entry and product search results (narrowed with the search text).
- Assistant: "Products and stock" link (`productsHref`).
- Edit history: product entries (`productsHref`).

## Test coverage gaps

1. PROD-R29: cost price shows to viewers, while `qa: STOCK-006` says it must not. Decide the rule, then add a viewer e2e that asserts it.
2. PROD-R20 / PROD-R21 / PROD-R22: no browser test adds, edits, deactivates or deletes a product. Add an e2e that creates a product as owner, edits its sale price, and archives it.
3. PROD-R25 to PROD-R28: no test of where the sales cards, Top product and rows lead. Add a component test with fixture sales.
4. PROD-R12 / PROD-R13 / PROD-R15: stock chips, sort and reorder mode untested in the UI. Add a component test.
5. PROD-R02 / PROD-R08: the sales section and Top product rule. Add a component test.
6. PROD-R32 and PROD-R33: skeleton and error states. Add render tests.
