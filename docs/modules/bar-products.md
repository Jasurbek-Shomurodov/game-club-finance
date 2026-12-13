# Products: requirements

| | |
|---|---|
| Routes | `/products` (no query parameters; the command palette hands a search text over in memory through `usePageSearch('products')`) |
| Area and nav | Bar (`system-design.md` §1); tab "Products" of the bar tab row (`useSectionTabs('bar')`). For a viewer, the sidebar "Bar" item opens this page with no tab row |
| Who | Feature `inventory` (`src/lib/permissions.ts`; owner, admin and viewer by default). Owner: everything, including cost price, opening stock, tracking mode and deletion. Admin: adds and edits products (no cost, opening stock or tracking mode), reorders. Viewer: read-only, opens a product's details |
| Code | `src/app/(dashboard)/products/` (`ProductsPage.tsx`, `ProductsSkeleton.tsx`, `loading.tsx`, `page.tsx`); `src/lib/supabase/products.ts`, `src/lib/supabase/barProductSales.ts` (read through `loadProductSales`, `src/lib/usecases/inventory.ts`), `src/lib/productWrites.ts`, `src/lib/productSections.ts`, `src/lib/calculations/stock.ts`, `src/lib/calculations/productSales.ts`, `src/lib/sheetExport.ts`, `src/components/ExportButton` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

The bar's catalog: what each product sells and costs, how much is on the shelf, how fast it sells and when it runs out, and the place to add, edit, order and retire products.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R01 | Page header "Products" with the bar tab row; owners and admins get an "Add product" button (outline when the catalog is empty, since the empty state carries the primary one). | `ProductsPage.tsx` | `e2e: NAV-001` |
| PROD-R02 | When the club has saved counts in the last 30 days, a "Sales in the last 30 days" section (with "N days counted") shows four MetricCards: Units sold, Sales income, Profit (label adds the margin %), Top product. | `ProductsPage.tsx` | gap |
| PROD-R03 | Catalog card: title, result count "X of Y" (live status), Export button, and for owners and admins a Reorder toggle; then search, stock chips (All, Low stock, Out of stock, Inactive), category chips (only when categories exist), sort chips (Catalog, Best sellers, Runs out first; only when sales exist). | `ProductsPage.tsx` | gap |
| PROD-R04 | Catalog table columns: Name (with avatar; inactive names muted), Order (reorder mode), Category badge (from `lg`, only when not sectioned), Sale price, Cost price (from `lg`), Sold in 30 days with income (when sales exist), Current stock badge (or "Made to order") with days left under it, Active status (from `sm`), Edit icon (owner/admin). Header is sticky; phone rows are cards. | `ProductsPage.tsx` | `e2e: UI-002` |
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
| PROD-R11 | Search matches name or category (case-insensitive, client-side, no extra request). A product picked in the command palette opens the page with the search set to its name. | `filteredProducts`, `usePageSearch` | `e2e: CMD-001`, `qa: STOCK-007` |
| PROD-R12 | Stock chips: All; Inactive = inactive products; Low / Out = active tracked products at that level only. One category chip at a time; a category that disappears clears its chip. | `filteredProducts` | gap |
| PROD-R13 | Sort: Catalog keeps `sort_order` then name; Best sellers orders by 30-day income; Runs out first orders by days left, products with no runway last. | `filteredProducts` | gap |
| PROD-R14 | The "no results" state offers Clear filters, which resets search, category and stock chip. | `ProductsPage.tsx` | gap |
| PROD-R15 | Reorder mode shows the whole catalog unfiltered, hides the filter rows behind an explanation, and adds up/down buttons per row. | `ProductsPage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R16 | Add / Edit product modal fields: Name (required, 120 chars), Category (80 chars, suggestions from existing categories), Sale price (`CurrencyInput`, required while active), Cost price, Current stock, Low-stock threshold (default 5, blank means default, explicit 0 kept), "Made to order" checkbox, Active checkbox. | `ProductsPage.tsx`, `src/lib/productWrites.ts` | `src/lib/productWrites.test.ts` |
| PROD-R17 | Validation (`validateProductForm`): name required; an active product needs a sale price above zero; an inactive product may keep zero. | `validateProductForm` | `src/lib/productWrites.test.ts` |
| PROD-R18 | Cost price is editable by the owner only (lock icon and hint for others); the update sends cost only when the owner changed it, so an untouched fractional average is not rounded; sale price likewise only when edited. | `buildProductUpdatePayload` | `src/lib/productWrites.test.ts`, `src/lib/supabase/costPricePermissions.test.ts` |
| PROD-R19 | Opening stock and tracking mode are set once, by the owner, at creation (whole units, zero for made-to-order); when editing they are locked, because stock moves only through purchases, counts and write-offs. | `buildProductInsertPayload` | `src/lib/productWrites.test.ts` |
| PROD-R20 | Create inserts into `products` with `club_id` and `sort_order` = max + 1 (retrying without `sort_order` on an older database); edit updates `.eq('club_id').eq('id')` and treats zero updated rows as a failure (RLS). Success: close, toast, `announceActivity(clubId)` (Telegram activity notice for new products), silent reload. | `handleSave` | `e2e: HIST-001` (product creation recorded); UI gap |
| PROD-R21 | Delete (owner only, in the edit modal) confirms (mentioning units still in stock) and soft-deletes: `is_deleted = true`, `is_active = false`, `deleted_at` now. Ledger history stays; the row leaves the catalog. Errors show a generic message, never raw database text. | `handleDelete` | `src/lib/supabase/productArchive.test.ts` |
| PROD-R22 | An inactive product can be edited and reactivated (info note in the modal); an archived product cannot be saved (warning note, Save disabled, edit icon disabled). | `ProductsPage.tsx` | gap |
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
| PROD-R30 | Direct cost-price changes, opening stock, tracking mode and deletion are owner-only in the database too; admins cannot set a non-zero cost on create. | RLS and triggers (migrations 056, 058) | `src/lib/supabase/costPricePermissions.test.ts`, `src/lib/supabase/productArchive.test.ts` |
| PROD-R31 | The catalog read is `fetchProductsOrdered(clubId)` (club-scoped, archived excluded, `sort_order` then name, with fallbacks for older databases). Switching clubs closes the editor and leaves reorder mode so nothing saves against the new club. | `src/lib/supabase/products.ts`, `ProductsPage.tsx` | `src/lib/supabase/products.test.ts`, `e2e: AUTH-002` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROD-R32 | Route `loading.tsx` and the in-page loading render `ProductsSkeleton` (sales heading with 4 metric shimmers, catalog card with heading, search, three chip rows and the table). While the sales read is still loading after the catalog, `ProductSalesSkeleton` holds the sales section's place. | `ProductsSkeleton.tsx` | gap |
| PROD-R33 | A failed first load shows `LoadErrorAlert` with Retry; a failed silent reload keeps the catalog and shows the alert above it. A failed sales read leaves the catalog usable without sales tiles, column or sort. | `ProductsPage.tsx` | gap |
| PROD-R34 | An empty catalog shows "No products" with an "Add product" action for owners and admins (description only for them). | `ProductsPage.tsx` | gap |
| PROD-R35 | Sale prices and money use `formatCurrency` (thousands separators), unit cost `formatUnitCurrency`, counts `formatNumber`; copy from `products` and `common` messages in en/ru/uz. | `ProductsPage.tsx` | `e2e: UI-001` |

## Links into this page

- Closing Stock: Stock value KPI and Total products tile, and the "View products" empty-state link.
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
6. PROD-R32 to PROD-R34: skeleton, error and empty states. Add render tests.
