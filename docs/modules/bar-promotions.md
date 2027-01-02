# Promotions: requirements

| | |
|---|---|
| Routes | `/promotions` (no query parameters) |
| Area and nav | Bar (`system-design.md` §1); tab "Promotions" of the bar tab row (`useSectionTabs('bar')`) |
| Who | Route under feature `closing_stock` (`src/lib/permissions.ts`; owner and admin by default). Owner: adds, edits, turns off and deletes promotions. Admin (and any other member who reaches it): reads the list only. Database: read for members with dashboard, closing_stock, reports, owner_profit or inventory; insert, update and delete owner-only (migration 078) |
| Code | `src/app/(dashboard)/promotions/` (`PromotionsPage.tsx`, `PromotionsSkeleton.tsx`, `loading.tsx`, `page.tsx`); `src/lib/promotions.ts`, `src/lib/supabase/promotions.ts`, `src/lib/supabase/products.ts` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

The owner's bonus rules for the bar ("N free units of a product for a bill of at least X"). A promotion only labels giveaways; the giveaway itself is counted on Closing Stock, where its cost is charged to bar profit.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R01 | Page header "Promotions" with the bar tab row; owners get an "Add promotion" button (outline when the list is empty, since the empty state carries the primary one). | `PromotionsPage.tsx` | `e2e: NAV-001` |
| PROMO-R02 | List card with a title and description, and a table: Name, Rule, Period (from `md`), Status badge, Edit icon (owner). Phone rows are cards. | `PromotionsPage.tsx` | gap |
| PROMO-R03 | Rule text: "<qty> × <product> (sale <price>, cost <cost> UZS) free for a bill of <min spend> UZS or more"; a product not in the active catalog reads "Unknown product" with zero prices. | `PromotionsPage.tsx`, `ruleSummary` message | gap |
| PROMO-R04 | Period reads "<start> – <end>" or "From <start>" when open-ended. | `PromotionsPage.tsx` | gap |
| PROMO-R19 | A promotion's product is shown by its picture (`ProductImage`): beside the rule in the list (32px; on phones the rule takes the card's full width) and beside the product select in the Add / Edit modal once a product is chosen (40px). It is the photo an owner uploaded for its name (PROD-R37), else its photo from the picture library (`src/lib/productImages.ts`, looked up by name), or a drawn neutral tile of the product's kind; a product not in the active catalog shows the plain tile. Added 24 Dec 2026. | `PromotionsPage.tsx`, `src/components/PresentationFoundation/ProductImage.tsx` | `src/app/(dashboard)/promotions/PromotionsPage.test.tsx` (list); modal gap |
| PROMO-R20 | The rule sentence and the product select name the product in the app's language, or by its main name where that one is empty (PROD-R39); its picture goes by the main name. The promotion's own name is as typed. Added 25 Dec 2026. | `PromotionsPage.tsx`, `src/lib/productNames.ts` | `src/app/(dashboard)/promotions/PromotionsPage.test.tsx` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R05 | Status from `promotionStatus(promotion, businessToday)`: inactive (warning) when turned off; scheduled (primary) before its start; ended (neutral) after its end; otherwise active (success). | `src/lib/promotions.ts` | `src/lib/promotions.test.ts` |
| PROMO-R06 | A promotion counts as active on a date when it is on and the date is within start and end (open end allowed) (`isPromotionActiveOn`); Closing Stock offers only those for a product (`promotionsForProduct`, by name). | `src/lib/promotions.ts` | `src/lib/promotions.test.ts` |
| PROMO-R07 | Giveaway cost is not computed here: Closing Stock's "Promo cost" (`summarizeStockRows().giveawayCost`) and `bar_cost` carry it (giveaway × cost price, no income). | `src/lib/calculations/stock.ts` | `src/lib/calculations/stock.test.ts`, `src/lib/supabase/promotionsMigration.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R08 | Status uses the club business date (`useBusinessToday(businessDayStartHour)`); a new promotion starts on it by default. The list has no filters or search; it is ordered newest created first (`fetchPromotions`). | `PromotionsPage.tsx`, `src/lib/supabase/promotions.ts` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R09 | Add / Edit modal fields: Name (required, 120 chars, hint), Product (active catalog, label with sale and cost price; an edited promotion whose product left the active catalog keeps it as "Unknown product"), Free quantity (default 1, digits only), Minimum bill (`CurrencyInput`, hint), Starts on (`DatePicker`), "No end date" checkbox (default on) with Ends on (`DatePicker`, min = start), Active checkbox (default on). | `PromotionsPage.tsx` | gap |
| PROMO-R10 | Validation (`validatePromotionForm`): name required, product required, free quantity a positive whole number, minimum bill zero or more, start required, end not before start; each error has its own message. | `src/lib/promotions.ts` | `src/lib/promotions.test.ts` |
| PROMO-R11 | Save writes `buildPromotionPayload` (trimmed name, numbers parsed with `parseCurrencyInput`, empty end as null): insert with `club_id`, or update `.eq('club_id').eq('id')` where zero updated rows is a failure (RLS). Success: close, toast, `announceActivity(clubId)` (Telegram activity notice for promotions), silent reload. | `handleSave` | `src/lib/promotions.test.ts` (payload) |
| PROMO-R12 | Delete (in the edit modal) confirms, then deletes `.eq('club_id').eq('id')`. Saved giveaways lose their promotion link, also in a month the owner closed (278): nothing else of them changes. When a saved giveaway belongs to an archived product the database refuses, and the page says to turn the promotion off instead (`isArchivedProductWriteError`). | `handleDelete` | `src/lib/promotions.test.ts`, `src/lib/supabase/promotionsMigration.test.ts`, `src/lib/supabase/closeMonthMigration.test.ts` |
| PROMO-R21 | An ingredient (migration 263) is not offered for a promotion, and the database refuses one (trigger `reject_ingredient_promotion`). A product with a tech card shows the cost its ingredients give it. Added 30 Dec 2026. | `PromotionsPage.tsx`, migration 263 | `src/lib/supabase/productTechCardsMigration.test.ts`; UI gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R13 | For the owner a row tap or the Edit icon opens the edit modal; for others rows are not tappable. Nothing on the page links elsewhere. | `PromotionsPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R14 | Only the owner sees Add, Edit and Delete; the database allows insert, update and delete to owners only and refuses promotions that point at another club's product. | `PromotionsPage.tsx`, migration 078 RLS | `src/lib/supabase/promotionsMigration.test.ts` |
| PROMO-R15 | Reads are `.eq('club_id', selectedClubId)` for promotions and the active catalog; switching clubs closes an open editor. A database without the promotions table reads as no promotions. | `loadPromotions`, `fetchPromotions` | `src/lib/supabase/promotions.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| PROMO-R16 | Route `loading.tsx` and the in-page loading render `PromotionsSkeleton` (list card with heading and a table). | `PromotionsSkeleton.tsx` | gap |
| PROMO-R17 | A failed load (promotions or products) shows `LoadErrorAlert` with Retry. An empty list shows "No promotions" with a description and, for the owner, "Add promotion". | `PromotionsPage.tsx` | gap |
| PROMO-R18 | Money uses `formatCurrency` (minimum bill input `formatCurrencyInput` while editing), product cost `formatUnitCurrency`, quantities `formatNumber`, dates `formatDateOnly` in the app locale; copy from `promotions` and `common` messages in en/ru/uz. | `PromotionsPage.tsx` | gap |

## Links into this page

- Closing Stock: the "Promo cost" tile in the stock glance opens `/promotions`.
- Edit history: promotion entries open `/promotions` (`src/lib/entryHistory.ts`).
- Command palette: Promotions page entry.

## Test coverage gaps

1. PROMO-R09 / PROMO-R11 / PROMO-R12: no browser test creates, edits or deletes a promotion, nor checks Closing Stock then offers it. Add an e2e: owner adds a promotion, Closing Stock shows the active-promotions alert and the giveaway field.
2. PROMO-R14 / PROMO-R13: no UI test that an admin sees the list read-only. Add an admin e2e asserting no Add or Edit.
3. PROMO-R02 to PROMO-R04: rule and period text untested. Add a component test with an open-ended and a dated promotion.
4. PROMO-R16 to PROMO-R18: skeleton, error, empty and formatting. Add render tests.
