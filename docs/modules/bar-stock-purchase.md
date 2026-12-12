# Stock Purchase: requirements

| | |
|---|---|
| Routes | `/stock-purchase`. Read: `?product=<id>&quantity=<n>` (prefill the form). Read and written: `period` (`all` default, `day`, `month`, `range`), `day`, `month`, `from`, `to`, `category`, `item` (product name), `pay` (payment method) |
| Area and nav | Bar (`system-design.md` §1); tab "Stock Purchase" of the bar tab row (`useSectionTabs('bar')`) |
| Who | Feature `stock_purchase` (`src/lib/permissions.ts`; owner and admin by default; a viewer without it is redirected). Owner and admin record and delete purchases. A member granted the feature without owner/admin role sees a read-only page |
| Code | `src/app/(dashboard)/stock-purchase/` (`StockPurchasePage.tsx`, `StockPurchaseSkeleton.tsx`, `loading.tsx`, `page.tsx`); `src/components/stock-purchase/PurchaseHistoryFilters.tsx`, `PurchaseSpendingSummary.tsx`; `src/lib/supabase/stockPurchases.ts`, `src/lib/supabase/products.ts`, `src/lib/supabase/barProductSales.ts`, `src/lib/calculations/purchaseHistory.ts`, `src/lib/calculations/productSales.ts`, `src/lib/calculations/stock.ts`, `src/lib/productWrites.ts`, `src/lib/stockWriteErrors.ts`; `src/lib/supabase/moneyCollections.ts`, `src/lib/calculations/collectedMoney.ts` (paying from collected bar money); `migrations/203_stock_purchases_from_collected_bar.sql` |
| Verified against | Commit `4ed28ef`, 2026-11-30; database feature check (PUR-R46, migration 220), 2026-12-13 |

## Purpose

Records bar stock bought (units, unit cost, how it was paid) so live stock and the weighted average cost move atomically, and shows what was bought and spent over any period, with a suggestion of what to buy next.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R01 | Page header "Stock Purchase" with the bar tab row. A member who cannot write sees an info alert "read-only" above the form. | `StockPurchasePage.tsx` | `e2e: STOCK-001` |
| PUR-R02 | Purchase form card "Add stock purchase": Date, Product, Quantity (pcs), Cost price per unit, Sale price per unit, Payment method, Comment; a summary strip (Total cost, Total sale value, Estimated profit, and "New average buy price" once product, quantity and cost are set); Reset and "Record Purchase" buttons; a "How it works" disclosure with three hints. | `StockPurchasePage.tsx` | `e2e: STOCK-001` |
| PUR-R03 | With a product selected, a side card (beside the form from `2xl`) shows the product: stock level badge (Out / Low / In stock), sale price, cost price, new average cost, then tiles Current stock, Low-stock alert, Stock value, and when sales are known "Sold in 30 days" and "Stock lasts N days". | `StockPurchasePage.tsx` | gap |
| PUR-R04 | Below the form, a "Suggested to buy" card (only when there are suggestions): count badge (shown + more), description, one row per product with units left or "Out of stock", units sold in 30 days, approximate cost and a "Buy N" button; footer with "+N more" and the approximate total. | `StockPurchasePage.tsx` | `src/lib/calculations/productSales.test.ts` (list); UI gap |
| PUR-R05 | History card "Recent purchases": search box, the filter bar (period chips, day/month/range pickers, Category, Product, Payment selects, Clear filters), the spending summary, the purchases table and a paging footer ("Showing X to Y of Z", Previous, "Page N of M", Next). | `StockPurchasePage.tsx`, `PurchaseHistoryFilters.tsx`, `PurchaseSpendingSummary.tsx` | gap |
| PUR-R06 | Spending summary: three StatTiles (Spent total, Purchases, Units bought), then a By day / By month toggle and a breakdown table (period, purchases, units, total), 7 rows with "Show all (N)" / "Show less". | `PurchaseSpendingSummary.tsx` | `src/lib/calculations/purchaseHistory.test.ts` (sums); UI gap |
| PUR-R07 | Purchases table columns: #, Date, Product, Quantity, Cost per unit, Sale per unit, Total cost, Payment badge (cash green, terminal blue, card purple), and a Delete icon for writers; phone rows are cards; 10 rows per page. | `StockPurchasePage.tsx` | `e2e: UI-002` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R08 | Summary strip: Total cost = quantity × cost; Total sale value = quantity × sale price (the typed price, else the catalog price); Estimated profit = quantity × (sale − cost), coloured by sign (`toneForAmount`). | `StockPurchasePage.tsx` | gap |
| PUR-R09 | New average buy price = `calculateWeightedAverageCost(currentStock, currentCost, quantity, purchaseCost)`, the same rule the RPC applies. | `src/lib/calculations/stock.ts` | `src/lib/calculations/stock.test.ts`, `src/lib/supabase/costPricePermissions.test.ts` |
| PUR-R10 | Side card: stock level from `stockLevel(current_stock, low_stock_threshold)`, threshold from `resolveLowStockThreshold` (default 5), stock value = current stock × cost price; sold and days left from `buildProductSalesSummary` over the last 30 days (`salesPeriodStart`), paced by the days the club counted. | `StockPurchasePage.tsx` | `src/lib/calculations/stock.test.ts`, `src/lib/calculations/productSales.test.ts` |
| PUR-R11 | Suggestions = `buildPurchaseSuggestions(products, salesSummary)`: products whose stock does not cover the next 7 days at the 30-day pace, shortfall units and their cost at current cost price, most needed first, 6 shown plus "more", total covering all. A product that did not sell is never suggested; no sales data means no card. | `src/lib/calculations/productSales.ts` | `src/lib/calculations/productSales.test.ts` |
| PUR-R12 | Spending figures come from `summarizePurchaseSpending` over every purchase matching the filters (read past the 1,000-row cap with `fetchAllRows`): total = Σ quantity × unit cost, grouped per business date and per month, newest first. | `src/lib/calculations/purchaseHistory.ts` | `src/lib/calculations/purchaseHistory.test.ts` |
| PUR-R13 | Table Total cost = quantity × cost per unit; Sale per unit is the purchase's own sale price, else the product's current one. | `StockPurchasePage.tsx` | gap |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R14 | The form date defaults to the club business date (`useBusinessToday`), follows it across the rollover until the user picks a date, and cannot be after it. | `StockPurchasePage.tsx` `dateTouched` | gap |
| PUR-R15 | History period chips: All (default), Day, Month, Range; Day and Month pickers default to the business date and cannot go past it; a reversed range is ordered. Category (with "No category"), Product (names in the chosen category, archived products included) and Payment (club-enabled methods) narrow further. Clear filters returns to the defaults and is disabled when nothing is active. | `PurchaseHistoryFilters.tsx`, `purchaseDateBounds`, `purchaseProductIds`, `purchasePaymentMethods` | `src/lib/calculations/purchaseHistory.test.ts` |
| PUR-R16 | Filters are read from the URL on open (`purchaseFiltersFromParams`, malformed dates and unknown methods dropped) and mirrored back with `history.replaceState` (`purchaseFiltersToParams`): only the active period's dates are written, defaults are omitted, and unrelated parameters are kept. | `src/lib/calculations/purchaseHistory.ts` | `src/lib/calculations/purchaseHistory.test.ts` |
| PUR-R17 | Search is debounced 300 ms and matches the product name across the whole club catalog (archived included, `fetchProductIdsByName`, wildcards matched literally) or a payment method name; a query matching nothing lists nothing. A search or filter change returns to page 1. | `resolveSearch` | `src/lib/supabase/products.test.ts` |
| PUR-R18 | The spending breakdown opens by month when the period is All, by day otherwise. | `PurchaseSpendingSummary.tsx` `defaultGrouping` | gap |
| PUR-R19 | Switching clubs clears the item fields, the page and the category and product filters (which name the old club's catalog); a filter brought in by a link on first load is kept. | `StockPurchasePage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R20 | The product select lists active, stock-tracked, non-archived products in catalog order (`fetchActiveProductsOrdered(..., { tracksInventoryOnly: true })`). Selecting one prefills cost and sale price from the catalog, keeping fractional average costs exact while untouched (`prefillAmount`, `resolvePrefilledAmount`). | `selectProduct` | `src/lib/supabase/products.test.ts`, `src/lib/productWrites.test.ts` |
| PUR-R21 | Validation: date, product, quantity and cost are required; quantity must be a positive whole number (`isWholePositiveStockQuantity`); a sale price the user edited must be above zero (`isInvalidPurchaseSalePrice`). Quantity input keeps digits only (`cleanQuantityInput`); money inputs use `CurrencyInput`. Comment: an auto-growing note (`Textarea`, two rows to start), max 250 characters. | `handleSubmit` | `src/lib/calculations/stock.test.ts`, `src/lib/productWrites.test.ts` |
| PUR-R22 | The sale price is sent only when the user changed it (`isPrefilledAmountEdited`); untouched, `p_sale_price` is null so the catalog price is not overwritten. A changed sale price shows the saved price as a hint. | `requestedSalePrice` | `src/lib/productWrites.test.ts` |
| PUR-R23 | Save calls the atomic `record_stock_purchase` RPC through `recordStockPurchase` with a client request id reused across retries of one submit (cleared on any edit and on success); a database without the request-id overload falls back to the older signature. | `src/lib/supabase/stockPurchases.ts` | `e2e: STOCK-001`, `src/lib/supabase/stockPurchases.test.ts`, `src/lib/supabase/stockSyncAndPurchaseRequestMigration.test.ts` |
| PUR-R24 | Save errors: `55000` (a closing already saved for that date or a later one) shows "blocked by closing"; others map through `classifyStockWriteError` (permission, future date, product unavailable, not found, insufficient stock, invalid) or a generic failure. A "product unavailable" error reloads the product list. | `handleSubmit`, `writeErrorMessage` | `src/lib/stockWriteErrors.test.ts`, `src/lib/supabase/stockSyncAndPurchaseRequestMigration.test.ts` |
| PUR-R25 | On success: toast "Purchase recorded", item fields cleared (date and payment method kept), `announceActivity(clubId)` (Telegram purchase notice via activity notices), then products, page 1 of purchases and spending reload. | `handleSubmit`, `reloadAfterMutation` | `e2e: STOCK-001` (toast, stock moved) |
| PUR-R26 | Reset clears every field and returns the date to the business day and the payment method to the club default (`defaultPaymentMethod`). Payment choices are the club's enabled methods only. | `resetForm`, `src/lib/paymentMethods.ts` | `src/lib/paymentMethods.test.ts` |
| PUR-R27 | "Buy N" on a suggestion selects that product, fills the shortfall quantity and scrolls to the form; nothing is saved until Record Purchase. | `applySuggestion` | gap |
| PUR-R28 | `?product=<id>&quantity=<n>` selects that product once the list arrives (writers only, product must be in the list), fills a positive whole quantity, and scrolls to the form. | `linkedProduct` effect | `src/lib/detailLinks.test.ts` (href only); UI gap |
| PUR-R29 | Delete (table icon or the detail modal) asks for confirmation naming product, quantity and date, then calls `delete_stock_purchase(p_club_id, p_purchase_id)`, which reverses stock and cost atomically (the cost as PUR-R47 says). `55000` shows "blocked by closing"; a not-found error reloads. On success: toast, `announceActivity`, reload, and step back a page if the last row of a page was removed. | `handleDeletePurchase` | `src/lib/supabase/costPricePermissions.test.ts`, `src/lib/supabase/stockSyncAndPurchaseRequestMigration.test.ts`; UI gap |
| PUR-R47 | Each purchase keeps the product's `cost_before` and `stock_before`, taken on insert just before it is averaged in (`trg_stock_purchase_snapshot_cost`; null for purchases recorded before 224). Deleting the product's latest purchase (no other live purchase of it created at or after it, and no purchase of it deleted under the rule below since it was recorded: `products.purchase_deleted_at` null or earlier than its `created_at`) sets `products.cost_price` back to `cost_before`, whether the day's count was saved before or after the purchase and however many units were sold (10 at 1 000 + 10 at 2 000, 5 or 10 sold, delete: 1 000), as long as `cost_price` is still the average that purchase produced (worked out again from the snapshot with 025's `update_stock_on_purchase` branches, within 0.000001). Otherwise (an older row, a later purchase on top, an earlier purchase deleted since, or a cost the owner set in the catalog since: 10 at 1 000 + 10 at 2 000, cost set to 1 800, delete: 1 600, not 1 000) the cost is `(current stock × cost − quantity × purchase cost) / stock left`, and when that is 0 or less, or no stock is left, the current cost is kept instead of 0; such a delete sets `products.purchase_deleted_at` (`clock_timestamp()` under the product lock), so no purchase recorded before it is restored from its snapshot again, even when the delete left the cost unchanged (10 at 1 000, +10 at 2 000, +10 at 3 000 = 2 000; delete the first: 2 000; delete the second: 1 000, not 1 500). A delete that restored its snapshot sets no mark, so deleting the newest purchase and then the one before it restores both (5 sold: 1 500, then 1 000), and a purchase recorded after a mark restores its own snapshot. A delete writes nothing to the other purchases (no "edited purchase" row in History); a later purchase's snapshot that included a deleted earlier one is not restored because the cost no longer equals the average it produced (10 at 1 000, +10 at 2 000, +10 at 4 000; delete the first: 2 500; delete the second: 1 000, not 1 500). The snapshot columns are not listed in a deleted purchase's History entry, and `purchase_deleted_at` is not a watched product column (no History row or Telegram notice of its own). Accepted limit: "latest purchase" is decided by `created_at`, so two purchases of one product saved at the same instant take rule 2 or, in a rare interleaving, rule 1 with the earlier snapshot (qa 2026-12-12, review 13 Dec, migration 224). Stock and the saved count move as before; the 220 feature check stays. | migration 224 (`delete_stock_purchase`, `stock_purchase_cost_snapshot`, `products.purchase_deleted_at`); `HIDDEN_FIELDS` in `src/lib/entryHistory.ts` | `src/lib/supabase/stockPurchaseDeleteCostMigration.test.ts`, `src/lib/entryHistory.test.ts` |
| PUR-R42 | "Paid from" (migration 203): shown only to a writer who may collect (owner, or the `collection` feature) while collected bar money on the form date is above zero (`fetchCollectionBalances(...).bar.collected`, `offersCollectedBarPurchase`), or once chosen. Choices "Bar till" (the default, as before) and "Collected bar money"; the hint shows what collected bar money holds on that day. Choosing collected sets the payment method to cash and locks it. Reset and a club switch return to "Bar till"; after a save the choice is kept with the date and payment method. | `StockPurchasePage.tsx` (`choosePaidFrom`), `src/lib/calculations/collectedMoney.ts` | `src/lib/calculations/collectedMoney.test.ts`; UI gap |
| PUR-R43 | Saving from collected sends `p_paid_from_collected: true` through `recordStockPurchase` (the 203 overload, never retried through an older signature, so it is never recorded against the bar till). A purchase costing more than collected bar money holds is stopped before saving (`exceedsCollectedBar`); the database refusal (`COLLECTED_INSUFFICIENT`) shows "collected bar money holds less" and reloads the balance. The balance reloads after every save and delete. | `handleSubmit`, `src/lib/supabase/stockPurchases.ts` | `src/lib/supabase/stockPurchases.test.ts`, `src/lib/calculations/collectedMoney.test.ts` |
| PUR-R44 | Database: `stock_purchases.paid_from_collected` (default false) cannot change after saving; paying from collected needs cash, a date from 2 July 2026, and the `collection` feature or the owner role; the bar till leaves such a purchase out and collected bar money subtracts it, never below zero on its day or a later day of the month (`assert_collected_never_negative(club, 'bar', date)`); ordinary purchases stay unchecked by the bar till. A request id reused with the other source is refused (`23505`). Deleting it (PUR-R29) gives the money back to collected bar money. The 119/120 and 034 signatures keep working. | migration 203 (`record_stock_purchase`, `stock_purchases_collected_guard`, `stock_purchases_never_negative`, `method_daily_balances`) | `src/lib/supabase/stockPurchaseFromCollectedMigration.test.ts` |
| PUR-R45 | A purchase paid from collected bar money shows a "Paid from collected bar money" badge under its payment badge in the history table, and "Paid from: Collected bar money" in the details modal. On Collected it is a bar expense move (COL-R56). | `StockPurchasePage.tsx` | UI gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R30 | Tapping a purchase row opens the purchase details modal: product, total cost, date, quantity, cost per unit, sale per unit and margin per unit (when a sale price is known), payment, recorded at (date and time), comment; Delete (writers) and Close. | `StockPurchasePage.tsx` | gap |
| PUR-R31 | The details modal's "Open the day" button opens `closingStockHref(purchase.date)` (`/closing-stock?date=`). | `StockPurchasePage.tsx` | gap |
| PUR-R32 | With no stock-tracked product, an empty state replaces the form with a "Go to products" link to `/products`. | `StockPurchasePage.tsx` | gap |
| PUR-R33 | Spending tiles and breakdown rows are plain figures (no destination). | `PurchaseSpendingSummary.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R34 | Without `stock_purchase` the shell redirects away (viewer default); the database refuses `record_stock_purchase` for a viewer. | `src/lib/permissions.ts`, RPC | `e2e: AUTH-003` |
| PUR-R46 | The database needs the `stock_purchase` feature too (migration 220, qa 2026-12-12): every `record_stock_purchase` signature (203's overload, which the 120 signature calls, and the 034 signature without a request id) and `delete_stock_purchase` refuse (42501) a caller without it, after the role check: an admin whose Team access leaves Stock Purchase out, and a non-member (whose null role the 034 signature and the delete let through before). Owners always have it. A retried request id still answers its first purchase. | migration 220 (`record_stock_purchase`, `delete_stock_purchase`) | `src/lib/supabase/stockPurchaseFeatureCheckMigration.test.ts` |
| PUR-R35 | `canWrite` is owner or admin: others get a disabled form, no delete controls and no suggestions. Suggestions also need a stock-count read feature (`canReadStockCounts`). | `StockPurchasePage.tsx` | gap |
| PUR-R36 | Admins enter each receipt's actual cost; only the owner changes the catalog cost directly (Products). The RPC computes the weighted average; admins cannot rewrite an existing receipt. | RPC `record_stock_purchase`, migration 058 | `src/lib/supabase/costPricePermissions.test.ts` |
| PUR-R37 | Every read (products, filter catalog, spending, purchases, sales) is `.eq('club_id', selectedClubId)`; rows answering for a previous club are never shown (`clubId` stamped on each result). | `StockPurchasePage.tsx` | `e2e: AUTH-003` (cross-club product read empty) |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PUR-R38 | Route `loading.tsx` and the Suspense fallback render `StockPurchaseSkeleton` (form with six fields and totals strip, history card with search, period chips, three filters, spending tiles, table, paging). In-page: product select shows "Loading", spending tiles shimmer, the table shows `TableSkeleton` on first load and dims (`busy`) while paging. | `StockPurchaseSkeleton.tsx`, `StockPurchasePage.tsx` | gap |
| PUR-R39 | Errors: product list failure shows a retryable `LoadErrorAlert`; purchases or filter-catalog failure shows its own retry; spending failure shows its own retry inside the summary. A failed sales read just hides the suggestions and sales tiles. | `StockPurchasePage.tsx`, `PurchaseSpendingSummary.tsx` | gap |
| PUR-R40 | Empty history shows "No purchases" with a description. | `StockPurchasePage.tsx` | gap |
| PUR-R41 | Money shows thousands separators (`formatCurrency`), unit costs keep fractions (`formatUnitCurrency`), quantities use `formatNumber`, dates `formatDateOnly`/`formatYearMonth`, recorded time `formatDateTime`, all in the app locale; copy from `stockPurchase` and `common` messages in en/ru/uz. | `StockPurchasePage.tsx` | `qa: STOCK-004` |

## Links into this page

- Closing Stock: the "Stock purchased" KPI opens `purchaseHistoryHref(date)` = `/stock-purchase?period=day&day=<date>`.
- Products: the read-only product modal's "Buy this product" opens `stockPurchaseHref({ id, shortfall: 0 })` = `/stock-purchase?product=<id>` (tracked products, when the viewer may open this page).
- Edit history: a purchase entry without a date opens `/stock-purchase` (`src/lib/entryHistory.ts`).
- Command palette: "Record purchase" action (writers) and the Stock Purchase page entry.

## Test coverage gaps

1. PUR-R29: no browser test deletes a purchase and checks stock and cost go back. Extend `STOCK-001` to delete the purchase and re-read the product.
2. PUR-R24: no browser test of the "blocked by closing" message for a purchase dated on a closed past day. Add an e2e that records a purchase on a past date with a saved count.
3. PUR-R16 / PUR-R15 / PUR-R05: no UI test that filters round-trip through the URL and narrow the table and totals. Add an e2e opening `/stock-purchase?period=day&day=<fixture day>`.
4. PUR-R28 / PUR-R27: prefill from `?product&quantity` and from a suggestion is untested. Add a component test.
5. PUR-R08, PUR-R03, PUR-R13: summary strip and side card figures. Add a component test with a fixed product.
6. PUR-R30 / PUR-R31: details modal content and its Closing Stock link. Add a component test.
7. PUR-R35, PUR-R38 to PUR-R40: read-only mode, skeleton, error and empty states. Add render tests.
