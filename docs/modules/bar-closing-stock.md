# Closing Stock: requirements

| | |
|---|---|
| Routes | `/closing-stock`, `?date=YYYY-MM-DD` opens that day (a future date or a malformed value falls back to the business day) |
| Area and nav | Bar (`system-design.md` §1); the sidebar item "Bar" opens it; tab row `useSectionTabs('bar')`: Closing Stock, Write-offs, Stock Purchase, Products, Promotions |
| Who | Feature `closing_stock` (`src/lib/permissions.ts`; owner and admin by default, a viewer only when granted). Owner: edits any date up to today, records and changes write-offs, sees write-off cost and badges. Admin: edits the current business day only, records or adds to write-offs. Viewer (when granted): read-only |
| Code | `src/app/(dashboard)/closing-stock/` (`ClosingStockPage.tsx`, `StockGlance.tsx`, `BulkStockUpdateModal.tsx`, `ClosingStockSkeleton.tsx`, `loading.tsx`, `page.tsx`); shared `src/components/stock-adjustments/StockWriteOffModal.tsx`, `WriteOffDetailsModal.tsx`; `src/lib/closingStock.ts`, `src/lib/stockWriteOffs.ts`, `src/lib/stockWriteErrors.ts`, `src/lib/calculations/stock.ts`, `src/lib/calculations/pageGlance.ts` (`stockGlance`), `src/lib/supabase/closingStockQueries.ts`, `src/lib/supabase/stockOpeningBalances.ts`, `src/lib/promotions.ts`, `src/lib/supabase/promotions.ts` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

What is left in the bar at the end of a business day, and therefore what sold, what it earned and what it cost. Saving the day's counts is the bar's accounting snapshot; once a day is past, its saved counts are append-only history that only the owner corrects.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R01 | Page header "Closing Stock" with the bar tab row; a "Unsaved changes" warning badge shows in the header meta while the sheet is dirty. | `ClosingStockPage.tsx` | `e2e: NAV-001` |
| CLS-R02 | Header actions: date picker; primary "Save Stock Counts" (hidden below `sm`, replaced by the phone Save bar); outline "Write-off"; outline "Save draft" (only while the day has no saved counts); "More actions" menu holding "Bulk Update". Action buttons other than the date picker are hidden when the page is read-only, loading or failed. | `ClosingStockPage.tsx` | `e2e: STOCK-010` |
| CLS-R03 | Banner: past date and editable (owner) shows the info "historical edit" note; past date read-only shows a warning "read-only snapshot"; current date read-only (viewer) shows a "viewer read-only" note. | `ClosingStockPage.tsx` | gap |
| CLS-R04 | When promotions active on the selected date exist, an info alert lists each one: name, free quantity, product, minimum bill in UZS, plus a hint to record giveaways. | `ClosingStockPage.tsx`, `isPromotionActiveOn` / `promotionsForProduct` in `src/lib/promotions.ts` | `src/lib/promotions.test.ts` (rules only); UI gap |
| CLS-R05 | Five headline MetricCards in one row from `lg` (two per line on phones): Total sold (pcs), Bar income, Bar profit, Stock value, Stock purchased (pcs). They describe the whole day; search and category filters do not change them. | `ClosingStockPage.tsx` `kpis` | gap |
| CLS-R06 | A collapsible stock glance (open by default) under the KPIs: a summary line with counts of products out and low; three StatTiles (Total products, Promo cost, and for owners only Write-off cost); three cards: stock value by category donut, top 5 sellers of the day by bar income with bars, and an "attention" chip list of out-of-stock then low-stock products (12 shown, then "+N more"). Hidden when the day has no rows. | `StockGlance.tsx` | `src/components/charts/glance.test.tsx`, `src/lib/calculations/pageGlance.test.ts` |
| CLS-R07 | Products card: title, search box, a category chip row (All plus each category, only when categories exist), then the count table. With all categories shown, the table reads as one sticky section header per category with its product count. | `ClosingStockPage.tsx` | gap |
| CLS-R08 | Table columns: #, Product (sticky), Sale price, Cost basis (with closing value at cost under it, or "not in stock value" for made-to-order), Opening stock, Added today, Free (promo), Closing stock (badge: You enter / Calculated / Snapshot), Sold (badge "You enter" in sold-entry mode or when a made-to-order row is shown), Bar income, Bar profit. Header row and the first two columns stay sticky while the table scrolls both ways. | `ClosingStockPage.tsx` | gap |
| CLS-R09 | Row order: made-to-order products first, then `sort_order`, then name. Row numbers follow the category-sectioned order so they stay stable while filtering. | `sortRowsByProductOrder`, `rowNumberById` in `ClosingStockPage.tsx` | gap |
| CLS-R10 | Product cell shows: name, "Made to order" badge, a Gift badge with the names of promotions active for that product, for owners a write-off or correction badge (`Shortage −N`, `Expired −N`, `Correction +N`, note as tooltip), and the unit cost. | `ClosingStockPage.tsx` | `e2e: STOCK-009` (admin sees no badge) |
| CLS-R11 | On a past date, a saved row whose `added_today` differs from that date's purchase receipts shows a warning badge "Purchases: N" under Added today; the saved snapshot is not changed. | `buildEditableClosingStockRows` (`hasPurchaseMismatch`) in `src/lib/closingStock.ts` | `src/lib/closingStock.test.ts` |
| CLS-R12 | A footer total row for the filtered rows: product count, stock value, opening, added, giveaways, sold, income, profit (`summarizeStockRows` over the filtered rows). | `ClosingStockPage.tsx` `filteredTotals` | `src/lib/calculations/stock.test.ts` (function); UI gap |
| CLS-R13 | On phones the table becomes stacked cards (`.stack-table`), each cell labelled with its unit; the steppers take a full line while the day is editable; a sticky bottom Save bar sits above the bottom nav and steps aside while a field is being typed in, so it never floats over the fields above the keyboard. | `ClosingStockPage.tsx` | `e2e: UI-001`, `e2e: UI-002` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R14 | Every row's sold quantity, income, cost and profit come from `summarizeStockRow` (via `closingStockRowTotalsInput`): tracked `sold = max(0, opening + added + adjustment − giveaway − closing)`; made-to-order uses the entered sold quantity (`calculateDirectSalesSummary`). Income = sold × sale price; cost = (sold + giveaway) × cost price + write-off cost; giveaways carry no income. | `src/lib/calculations/stock.ts` | `src/lib/calculations/stock.test.ts`, `e2e: STOCK-001` |
| CLS-R15 | KPI Total sold, Bar income, Bar profit, Stock value and Stock purchased are `summarizeStockRows` totals (`sold`, `income`, `profit`, `stockValue`, `added`) over every row of the day. Stock value and added count tracked products only; made-to-order adds sales but no stock. Bar profit is accounting profit (includes giveaway and write-off cost), not cash left. | `ClosingStockPage.tsx`, `summarizeStockRows` | `src/lib/calculations/stock.test.ts`, `e2e: STOCK-001` |
| CLS-R57 | Owner only: when live shortage charges (migration 215) cover the day's write-offs, the Bar profit card shows a helper "<amount> UZS charged to staff: <names>" (`fetchShortageChargesOfDay`, the same figure as the daily report's line). Display only: Bar profit keeps the write-off cost at cost; the charge comes back through salaries (OWN-R58). No helper when nothing is charged, before 215, or when the read fails. | `ClosingStockPage.tsx` `loadDay`, `src/lib/supabase/shortageCharges.ts` | `src/lib/calculations/shortageCharges.test.ts` (`shortageChargesOfDay`); UI gap |
| CLS-R16 | Promo cost tile = `summarizeStockRows().giveawayCost` (giveaway × cost price), danger tone when above zero. Write-off cost tile (owner only) = `writeOffCost`, counting only `shortage`/`expired` reasons (`stockWriteOffQuantity`); corrections and free-text adjustments cost nothing. | `ClosingStockPage.tsx`, `stockWriteOffQuantity` | `src/lib/calculations/stock.test.ts`, `src/lib/stockWriteOffs.test.ts` |
| CLS-R17 | A saved row uses the sale and cost price saved on that count, never later catalog prices; the row, KPIs and toasts all use them. | `buildEditableClosingStockRows`, `productFromSavedCount` | `src/lib/closingStock.test.ts`, `src/lib/supabase/closingStockQueries.test.ts` |
| CLS-R18 | Opening stock on the open day is the latest closing plus receipts dated after it and before the day (`get_stock_opening_balances`, fallback `calculateStockOpeningBalances`); with no earlier closing it is live stock minus today's purchases (`calculateClosingStockDefaults`). Added today is the selected date's purchase quantity. | `loadOpenDay`, `src/lib/supabase/stockOpeningBalances.ts` | `src/lib/supabase/stockOpeningBalances.test.ts`, `src/lib/calculations/stock.test.ts`, `src/lib/closingStock.test.ts` |
| CLS-R19 | The glance uses `stockGlance`: value by category = closing × cost for tracked rows with value above zero, top sellers by income then quantity, out = closing 0 or less, low = 1 to 3 left (fixed line of 3, not the product's own low-stock threshold). | `src/lib/calculations/pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |
| CLS-R20 | Stock purchased KPI counts units (`totals.added`); the day's purchase cost (`calculatePurchaseCostsByProduct`) feeds the totals input but is not shown as its own figure. | `ClosingStockPage.tsx` | `src/lib/closingStock.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R21 | Default date is the club's business date (`useBusinessToday` with `businessDayStartHour`); the date picker cannot go past it. The business-day rollover is paused while the sheet has unsaved edits. | `ClosingStockPage.tsx` | gap |
| CLS-R22 | `?date=` is read once on open (`isoDateParam`); a later pick is kept in state, not written back to the URL. Switching clubs resets to that club's business day in the same render. | `ClosingStockPage.tsx` `dateSelection` | gap |
| CLS-R23 | Changing the date with unsaved edits asks to discard them (danger confirm); cancelling keeps the date. Leaving the page inside the app with unsaved edits asks the same (`useLeaveGuard`: any in-app link such as the sidebar, bottom bar or top bar, a section tab, a command-palette jump, a club switch); cancelling stays with the edits (qa 2026-12-12). Reloading or closing the tab triggers the browser's `beforeunload` warning. | `handleDateChange`, `confirmDiscard`, `useLeaveGuard` (`LeaveGuard.tsx`), `beforeunload` effect | `e2e: STOCK-011` |
| CLS-R24 | Search matches product name (case-insensitive substring); one category chip at a time; both filter only the table and its footer. A category that disappears from the rows clears its chip. "Clear filters" in the no-match state resets both. | `ClosingStockPage.tsx` `filteredRows` | gap |
| CLS-R25 | Tapping a top seller or an attention chip in the glance clears the category and searches for that product; tapping a donut slice selects that category chip and clears the search. | `StockGlance.tsx`, `findProduct`, `selectCategoryFromGlance` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R26 | Entry mode comes from the club's `stock_entry_mode` (migration 223, read with the memberships): `sold` enters sold quantity and closing is calculated, `closing` enters the closing count and sold is calculated (`usesSoldQuantityEntry`). Null means not chosen: the name rule decides (a club whose name contains "pixel" is `sold`, any other `closing`), so the effective mode is coalesce(`stock_entry_mode`, name rule) here and in `save_closing_stock_counts`. 223 writes no row: every club, existing or new, stays null until the column is set; on a database before 223 (the column is dropped from the read) the name rule decides as well. Made-to-order rows always enter sold quantity and show no stock. | `src/lib/closingStock.ts`, `src/lib/supabase/memberships.ts` | `src/lib/closingStock.test.ts`, `src/lib/supabase/memberships.test.ts`, `src/lib/supabase/stockEntryModeMigration.test.ts` |
| CLS-R27 | Count and sold inputs are steppers that accept whole numbers only (at most six digits); `.`, `,`, `e`, `+` keys are blocked and wheel scrolling blurs the field. | `isWholeNumberInput`, `Stepper` usage | `src/lib/closingStock.gaps.test.ts` |
| CLS-R28 | Free (promo) input shows only when the product has an active promotion, already has a giveaway, or promotions failed to load. With more than one active promotion a select labels the giveaway; with exactly one it is applied automatically. Giveaways reduce closing (sold entry) or sold (count entry). | `updateGiveaway`, `withGiveaway` | `src/lib/closingStock.test.ts` |
| CLS-R29 | Save validates the rows it sends (`validateClosingStockRows`): closing required, sold required, adjustment reason required, closing above available stock, negative available stock, sold mismatch; the failing row is flagged and the message names the product. | `validateClosingStockRows` | `src/lib/closingStock.test.ts`, `src/lib/closingStock.gaps.test.ts` |
| CLS-R30 | Save writes through the atomic RPC `save_closing_stock_counts(p_club_id, p_date, p_counts)` only, built by `buildClosingStockUpserts`; inactive and archived rows are left out of the payload. | `persistStockCounts` | `e2e: STOCK-001`, `src/lib/closingStock.test.ts` |
| CLS-R31 | A date with saved counts sends only rows that differ from the loaded snapshot plus products not yet saved (`closingStockRowsToSave`); with nothing changed it toasts "No changes" and saves nothing. A date with no saved counts is saved whole. | `closingStockRowsToSave`, `changedClosingStockRows` | `src/lib/closingStock.test.ts` |
| CLS-R32 | Before saving, the page re-reads the saved values of the products it sends (`fetchSavedCountValues`, read cache skipped). If any changed since load (`staleClosingStockProductIds`), the save is refused and a warning names them with a "Reload counts" button that reloads and puts back every edit except the stale products (`reapplyClosingStockEdits`). | `persistStockCounts`, `handleReloadStaleDay` | `src/lib/closingStock.test.ts` |
| CLS-R33 | Save errors are mapped by `classifyStockWriteError` to: permission, admin past date, adjustment owner-only, future date, product unavailable, later count invalid, later stock below zero (CLS-R56: names the product and the later day, `laterStockBelowZeroDay`), invalid, or a generic failure; shown as an alert and an error toast. A failed day load blocks every save. | `saveErrorMessage` | `src/lib/stockWriteErrors.test.ts` |
| CLS-R34 | Save draft stores the sheet in `localStorage` keyed by club and date; it is offered only while the day has no saved counts. A draft is reapplied on load only for a day with no saved counts and only for users who may edit it; a draft saved under the previous business day's hours is ignored. A successful save clears the draft. | `saveClosingStockDraft`, `applyBrowserDraft`, `clearClosingStockDraft` | `src/lib/closingStock.test.ts`, `src/lib/closingStock.gaps.test.ts` |
| CLS-R35 | Bulk Update (More actions) opens a modal listing writable products in catalog order frozen at open, with search by name or category, a stepper per product capped at what is left, "Available N" or "Made to order" per row, and footer totals (items, order total at sale price). Saving applies `applyBulkStockOrder` (adds to sold, reduces tracked closing) and saves through the same path as CLS-R30. | `BulkStockUpdateModal.tsx`, `applyBulkStockOrder`, `calculateBulkStockOrderSummary` | `e2e: STOCK-010`, `src/lib/closingStock.test.ts` |
| CLS-R36 | Write-off opens the shared write-off dialog for tracked, writable products: product select (with units left), reason Shortage / Expired / Correction, quantity stepper (capped at units left except for a correction), note (200 chars), owner-only loss at cost, and a "recorded today" list. Owners may reduce, remove (trash button) or switch; admins may only record or add to the same reason (`isWriteOffAddition`), and an older free-text adjustment is disabled for them. | `StockWriteOffModal.tsx`, `src/lib/stockWriteOffs.ts` | `e2e: STOCK-008`, `e2e: STOCK-009`, `src/lib/stockWriteOffs.test.ts` |
| CLS-R37 | A write-off is refused while the sheet has unsaved counts or an applied draft (`hasUnsavedSheetCounts`): save first. Otherwise it calls `record_stock_write_off` for that one product (`stockWriteOffRpcArgs`), which applies it to the saved count and keeps the saved sold quantity; the sheet then reloads. A past day with no saved counts is instead saved whole through `save_closing_stock_counts` with the write-off applied. | `handleWriteOffSave` | `e2e: STOCK-008`, `src/lib/closingStock.test.ts`, `src/lib/supabase/writeOffsMigration.test.ts` |
| CLS-R38 | Write-off refusals: more than the stock left (with the available count), and a row holding an older positive free-text adjustment; both checked in the browser first (`applyStockWriteOff`) and again by the database. | `applyStockWriteOff`, `classifyStockWriteError` | `src/lib/stockWriteOffs.test.ts`, `src/lib/stockWriteErrors.test.ts` |
| CLS-R39 | After a successful save, bulk save or write-off, the page calls `announceActivity(clubId)` (Telegram activity notices of migration 183) and reloads silently. A write-off (new, changed or removed) also posts `/api/stock-write-offs` so the club group gets an instant notice; a correction alone does not (`shouldNotifyStockAdjustment`); a correction set, changed or removed is announced by the activity notice (`✏️ Изменён остаток бара`), while a plain re-count is never announced. Notices are best-effort and never undo the save. | `persistStockCounts`, `handleWriteOffSave`, `notifyStockWriteOff` | `src/lib/stockWriteOffs.test.ts`; UI gap |
| CLS-R56 | Changing a past day (a re-saved count or a write-off) recalculates the later saved days of the products sent, in the database (`save_closing_stock_counts`, which `record_stock_write_off` saves through). A `closing` club keeps each later day's counted closing and recomputes its opening, sold quantity and bar amounts, refused when a later count becomes invalid (later count invalid). A `sold` club keeps each later day's sold quantity, giveaway, adjustment and bar income, cost and profit as reported, and recomputes its opening and closing instead (live stock follows the latest one); when a later closing would go below 0 the whole change is refused (23514, hint `later_stock_below_zero`, detail with that day and product) and nothing is saved (qa 2026-12-12, migration 223). | migration 223 | `src/lib/supabase/stockEntryModeMigration.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R40 | Total sold and Bar income open `/bar-money-details?from=<date>&to=<date>` (`moneyDetailsHref('bar', dayRange(date))`). | `ClosingStockPage.tsx` | gap |
| CLS-R41 | Bar profit opens `/financial-analysis?month=<YYYY-MM>` of the selected date (`financialAnalysisHref`). | `ClosingStockPage.tsx` | gap |
| CLS-R42 | Stock value and Total products open `/products`; Promo cost opens `/promotions`; Write-off cost (owner) opens `/reports?from=<date>&to=<date>&view=writeOffs` (`reportsHref`). | `ClosingStockPage.tsx` | gap |
| CLS-R43 | Stock purchased opens `/stock-purchase?period=day&day=<date>` (`purchaseHistoryHref`). | `ClosingStockPage.tsx` | gap |
| CLS-R44 | While the sheet is dirty, KPI cards and glance tiles lose their links so a tap cannot drop unsaved counts. | `href={dirty ? undefined : ...}` | gap |
| CLS-R45 | An owner tapping a write-off badge opens `WriteOffDetailsModal` (reason, product, cost, date, quantity, unit cost, note) with a button to `closingStockHref(date)`. Correction badges are not tappable. | `ClosingStockPage.tsx`, `WriteOffDetailsModal.tsx` | gap |
| CLS-R46 | The "no products" empty state offers owners and admins a "View products" link to `/products`. | `ClosingStockPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R47 | Editable means owner on any date up to today, or admin on the current business date (`canEditStockCounts`); everyone else is read-only (no Save, Write-off, Draft, More actions; inputs become plain numbers). The database enforces the same (admin past date refused). | `ClosingStockPage.tsx`, `save_closing_stock_counts` | `src/lib/supabase/writeOffsMigration.test.ts` (admin current day); UI gap |
| CLS-R48 | Write-off button shows for owners and admins who can save the day (`canWriteOff`); cost figures, the Write-off cost tile and row badges are owner-only. | `ClosingStockPage.tsx` | `e2e: STOCK-009` |
| CLS-R49 | Every read and write is scoped to `selectedClubId` (`loadClosingStockDay`, `fetchPromotions`, the RPCs); RLS is the boundary. Switching clubs closes the bulk and write-off dialogs and reloads. | `loadDay`, effect on `[date, selectedClubId]` | `src/lib/supabase/closingStockQueries.test.ts`, `e2e: AUTH-002` (club switch, bar pages) |
| CLS-R50 | A past date shows only the saved snapshot (products from the saved rows); an owner opening a past date with nothing saved gets the active catalog with that date's openings to save a first count. The open day adds inactive or archived products that already have a count today, but leaves out a deleted product whose count recorded no sale, giveaway or write-off. | `loadHistoricalDay`, `loadOpenDay` | `src/lib/supabase/closingStockQueries.test.ts` |
| CLS-R51 | Inactive and archived products stay on screen read-only and are never sent in a save. | `isReadOnlyClosingStockProduct` | `src/lib/closingStock.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CLS-R52 | Route `loading.tsx` and the Suspense fallback render `ClosingStockSkeleton` (5 KPI shimmers, the glance skeleton with 3 tiles and 3 cards, the products card with search, 5 chips and a 10-column table). In-page loading uses `MetricGridSkeleton`, `StockGlanceSkeleton` and `TableSkeleton`. A silent reload dims the table and disables inputs. | `ClosingStockSkeleton.tsx`, `ClosingStockPage.tsx` | gap |
| CLS-R53 | A failed load replaces the page body with `LoadErrorAlert` and a Retry; a failed promotions read only shows a warning and leaves giveaways enterable. | `ClosingStockPage.tsx` | gap |
| CLS-R54 | Empty states: a non-owner on a past date with no saved counts sees "No snapshot for <date>"; no products sees "No products" (with the products link, CLS-R46); no filter match sees "No match" with Clear filters. | `ClosingStockPage.tsx` | `src/lib/supabase/closingStockQueries.test.ts` (non-owner empty day) |
| CLS-R55 | Money uses `formatCurrency` with thousands separators (KPIs through `MetricMoney`), unit cost uses `formatUnitCurrency` to keep fractions, quantities use `formatNumber`, the date in messages uses `formatDateOnly` in the app locale. All copy comes from `closingStock`, `glance.stock` and `common` messages in en/ru/uz. | `ClosingStockPage.tsx`, `StockGlance.tsx` | `src/lib/formatters.test.ts` |

## Links into this page

- Daily Cash: the bar sales tile opens `closingStockHref(form.date)` (when allowed).
- Daily Report: the stock figures open `closingStockHref(date)`.
- Dashboard: Inventory value for a past month opens `closingStockHref(range.to)` (current month opens `/products`).
- Stock Purchase: the purchase detail modal's "Open the day" button opens `closingStockHref(purchase.date)`.
- Write-offs page, Reports Write-offs tab and this page: `WriteOffDetailsModal` opens `closingStockHref(entry.date)`.
- Edit history: stock count and purchase entries open `closingStockHref(date)` (`src/lib/entryHistory.ts`).
- Command palette: "Count stock" action and the Closing Stock page entry.
- Test checklist page: three items link to `/closing-stock`.

## Test coverage gaps

1. CLS-R47 / CLS-R03: no browser test that an admin cannot edit a past date and sees the read-only snapshot. Add an e2e that opens `/closing-stock?date=<yesterday>` as admin and expects no Save button and the warning banner.
2. CLS-R40 to CLS-R44: no test of where the KPIs and glance tiles lead, nor that they lose links while dirty. Add a component test of `ClosingStockPage` KPI hrefs (clean and dirty).
3. CLS-R23 / CLS-R21: no test of the discard-changes confirm on date change or the paused rollover (leaving through an in-app link is covered by STOCK-011). Add an e2e that edits a count, picks another date, and checks the confirm.
4. CLS-R22: no test that `?date=` opens that day. Add an e2e opening `closingStockHref(fixture day)`.
5. CLS-R39: no test that a write-off posts `/api/stock-write-offs` and the route itself is untested. Add a route unit test for `src/app/api/stock-write-offs/route.ts` and assert the request in `STOCK-008`.
6. CLS-R05, CLS-R07 to CLS-R10, CLS-R12, CLS-R24, CLS-R25: table, filters and glance interactions have no UI test. Add a component test rendering the page with a fixture day.
7. CLS-R45 / CLS-R46: write-off badge details and the empty-state link. Add a component test.
8. CLS-R52 / CLS-R53: skeleton shape and load-error retry. Add a render test of `ClosingStockSkeleton` and a load failure.
