# Inventory and closing-stock guide

Read this before changing products, purchases, stock counts, or bar
financials.

## Inventory model

`products.current_stock` is the live operational balance. Products can either
track inventory or be made to order:

- Tracked products derive sold quantity from opening, additions, explicit
  adjustment, and closing balance.
- Made-to-order products record direct sold quantity without a carried stock
  balance.
- Soft-deleted products are inactive and must have `current_stock = 0`, while
  their historical ledger rows remain unchanged. The open day's closing sheet
  leaves a deleted product out unless today's saved count recorded a sale,
  giveaway, write-off or tech card use (`loadOpenDay`); past dates still show their snapshot.
  Stock value built from saved counts (a past month on the dashboard and its
  last-month comparison, a Telegram report about a past month or an earlier
  day than the last closed one; the running month is live stock, decision D3,
  `inventoryValueOn`) leaves a product out from the business
  date it was deleted (`calculateInventoryValueFromLatestStockCounts`, `asOf`;
  migration 180 returns `deleted_at` in the dashboard snapshot). Its sales, cost
  and purchases stay in every total.

New stock purchase quantities must be positive whole units. Historical
fractional rows remain readable for compatibility.

## Canonical calculations

The implementation is `src/lib/calculations/stock.ts`:

```text
previousStock  = latestClosing + purchasesAfterClosingBeforeSelectedDate
availableStock = previousStock + addedToday + adjustmentQuantity
soldQuantity   = max(0, availableStock - closingStock)
barIncome      = soldQuantity * salePrice
barCost        = soldQuantity * costPrice
barProfit      = barIncome - barCost
```

Closing stock cannot exceed available stock unless an owner records an explicit
adjustment and reason through the supported flow. An adjustment never changes
the staff-entered figure: closing-entry clubs keep the count and recompute sold,
sold-entry clubs keep sold and recompute closing.

Which figure staff enter is the club's `clubs.stock_entry_mode` (migration
223): `sold` (units sold entered, closing calculated), `closing` (closing
counted, sold calculated) or null (not chosen). Null falls back to the name
rule (a club whose name contains "pixel" is `sold`, any other `closing`), so
the effective mode is coalesce(`stock_entry_mode`, name rule) in both
`save_closing_stock_counts` and `usesSoldQuantityEntry`. 223 adds the column
nullable with no default and writes no row, so every club keeps the mode it
had. `usesSoldQuantityEntry` reads it from the memberships read; on a
database before 223 the column is dropped from the read and the name rule
decides.

Direct cost-price changes in the product catalog are owner-only. Owners and
admins with Stock Purchase access can enter each receipt's actual cost through
`record_stock_purchase`; its trusted stock update recalculates average cost.
Admins cannot rewrite existing receipt costs. Migration 058 corrects 056's
purchase restriction while preserving the catalog restriction and RPC-only
ledger writes. Purchase deletion reverses its stock and cost atomically. Each
purchase keeps the product's `cost_before` and `stock_before` from just before
it was averaged in (migration 224, filled by a before-insert trigger; null for
older rows). Deleting the product's latest purchase restores `cost_before`
exactly, however many units were sold since, while `cost_price` is still the
average that purchase produced and no purchase of the product was deleted
without restoring its own snapshot since it was recorded
(`products.purchase_deleted_at` null or earlier than its `created_at`).
Deleting an older one (or a row without the snapshot, or after the cost was
changed, or after such a delete) removes it at its own cost from the stock
value, keeps the current cost when that gives 0 or less, and sets
`products.purchase_deleted_at`, because every purchase recorded before then
may hold a snapshot that included the deleted one. A delete writes nothing to
the other purchases. "Latest" is decided by `created_at`.

Purchase cost updates use weighted average cost:

```text
newCost = (currentStock * currentCost + purchasedQty * purchaseCost)
          / (currentStock + purchasedQty)
```

## Required atomic write paths

Browser code must use these RPCs:

| Operation | RPC |
|---|---|
| Record a purchase and update stock/cost | `record_stock_purchase` |
| Record a delivery of several products, all or nothing | `record_stock_purchases` |
| Delete a purchase and repair affected state | `delete_stock_purchase` |
| Save closing counts and validate/cascade history | `save_closing_stock_counts` |

`record_stock_purchase` has a request-id overload (migration 119): the id becomes
the row id, a repeat returns the first result, and the same id on a different
purchase is refused. The page reuses one id across retries of a submit and falls
back to the 034 signature when the overload is missing (`recordStockPurchase`). The
overload also refuses a zero sale price, which the purchase trigger would copy
onto the catalog.

A purchase on the open business day is accepted after that day's closing was saved
(migration 120): the saved row's `added_today` and `closing_stock` move by its
quantity, keeping recorded sales and bar amounts, and deleting it reverses that
delta. If the count already included those units, re-saving the day's closing
corrects it. Deletion is refused when the row no longer holds the quantity. Any
earlier date with a saved count, or a date with a later count, stays closed (`55000`). Only
the request-id overload has this rule; the 034 signature still refuses.

Migration 203 adds `stock_purchases.paid_from_collected` and a 10-argument
overload `record_stock_purchase(..., p_paid_from_collected boolean)`: a cash
purchase paid from collected bar money (201) leaves the bar till alone and comes
out of collected bar money, which may not go below zero. Since migration 255 an
ordinary purchase may not take the bar till below zero either (see "Bar money is
never overspent" in `domain-finance.md`), so the day's closing stock is saved first
when its sales are to pay for the delivery. The 120 signature now
calls it with `false`. `recordStockPurchase` sends the new argument only for such
a purchase and never retries it through an older signature.

`record_stock_purchases` (migration 258) records up to 40 purchases of one day and
source in one transaction by calling the 10-argument overload for each line, so its
rules are the same. The MCP server uses it (`recordStockPurchases`,
`docs/modules/mcp.md`); the page still records one product at a time. The rows share
`created_at`, by which Telegram tells them as one delivery.

Do not split an RPC into separate inserts/updates. The functions lock and
validate related rows so concurrent writes cannot leave partial ledger state.

The dashboard and closing page also use read RPCs
`get_dashboard_snapshot` and `get_stock_opening_balances` for performance.
`get_latest_stock_closings` remains available for older clients. Their
direct-query paths are deployment compatibility fallbacks, not alternative
business definitions.

Migration 057 includes receipts on dates with no closing in the next opening
balance, while `added_today` and purchase-cost cards remain selected-date totals.
Both the read fallback and atomic save use this rule. With no earlier closing,
the current day uses live stock minus same-day purchases; a new historical
closing uses only earlier purchase receipts. Current saved rows refresh their
opening and closing by the same delta, preserving recorded sold quantities.

Apply 057 before deploying the frontend. It does not rewrite saved history or
infer physical stock/sales for dates affected by the old bug. Reconcile affected
historical counts separately using verified stock and sales; purchase receipts
alone do not establish actual sales. Existing historical openings also remain
snapshots when that row is edited, so old rows remain editable. Editing
a historical closing validates/recalculates later openings including intervening
receipts; inserting a missing closing splits the interval without double counting.

Migration 054 removes per-history-row permission lookups from these reads while
preserving the existing RLS results and stock write rules. Apply it to the
database to obtain the speed improvement; a frontend rebuild alone cannot
change query execution inside Supabase.

## Promotions and giveaways (migration 078)

`promotions` holds owner-managed bonus rules (`/promotions`, `inventory`
feature): a product, free units per bill, minimum bill, period, active flag.
A promotion only labels giveaways; the ledger fact is
`daily_stock_counts.giveaway_quantity`, entered by owners/admins on the
closing page ("Free (promo)") and validated by `save_closing_stock_counts`
and the row-integrity trigger:

```text
soldQuantity = previous + added + adjustment - giveaway - closing
barIncome    = sold * salePrice
barCost      = (sold + giveaway) * costPrice   -- giveaway_cost = giveaway * costPrice
```

Giveaways carry no income. Their cost is inside `bar_cost`, so dashboard,
reports, owner money and Telegram totals charge it without separate handling;
`giveaway_cost` repeats it for a "promo cost" line. Forward recalculation of
later rows keeps each row's saved giveaway. Rows saved before 078 have
`giveaway_quantity = 0` and are unchanged. Apply 078 before deploying the
frontend: the older RPC ignores the giveaway and rejects the mismatching sold
quantity.

Deleting a promotion clears `promotion_id` on saved giveaways. Counts of an
archived product accept no writes, so such a delete is refused; the page says so
(`isArchivedProductWriteError`) and the owner turns the promotion off instead.

## Ingredients and tech cards (migration 263)

An **ingredient** is a tracked product with `products.is_ingredient`: bought,
counted and written off like any other, in `products.unit` (`pcs`, `g`, `ml`),
never sold, given away or put in a promotion, with no sale price. Both columns
are fixed once the product exists. A **tech card** (`product_recipe_items`, saved
whole by the owner through `set_product_recipe`) lists what one unit of a
made-to-order product takes of each ingredient; cards do not nest.

```text
used(ingredient, day) = sum over products of amount per unit x (sold + giveaway)
closing(ingredient)   = previous + added + adjustment - used    -- sold 0, income 0
bar_cost(ingredient)  = writeoff_cost - charge_credit
cost_price(product)   = sum(amount per unit x ingredient average cost)
```

What was used is thus charged once, on the product. `save_closing_stock_counts`
saves the products first, then every ingredient they use, sent or not; of an
ingredient it takes only the adjustment from the client. The amounts a count was
worked out with stay in `daily_recipe_usage`: the open day (and a day's first
count) takes the current card and costs, a saved past day keeps its own, and one
saved before the card existed used nothing. `daily_stock_counts.recipe_used_quantity`
holds what the day used. Ingredients follow the sold-entry chain in every club.
More use than there is is refused (`ingredient_below_zero`).

A card set or changed during the day applies to all of that day's sales, those
saved before the change included: the next save of the open day takes the new
ingredients for every unit sold and gives the old ones back. This is on purpose,
as the day is still open. It is also why an ingredient that today's saved counts
used (more than 0 of) cannot be deleted or made inactive until the next business day
(`ingredient_used_today`), and one in a live card not at all
(`ingredient_in_recipe`). A past day that used an ingredient deleted since can be
saved again only while its use stays the same (`ingredient_archived`).

A past day before an ingredient's first count opens with what there was then
(`ingredient_opening_before_counts`), so its catalog stock is not lost in the later
days; other products open such a day from their receipts alone.

Ingredients in grams or millilitres are bought by the total paid. The unit cost is
`unitCostOfTotal`: exact where the division ends, otherwise cut after ten decimals
and never rounded up, because the bar till is checked to the last fraction (255).
Their stock and cost are never typed on Products.

`src/lib/calculations/recipes.ts` has the formulas, `src/lib/closingStockRecipes.ts`
applies them to the sheet so it shows what the save stores, and
`src/lib/repositories/recipes.ts` reads them (nothing on a database before 263).
`get_bar_product_sales` still returns an ingredient's row, with nothing sold and its
write-off as cost, so the period's profit equals the Dashboard's; its pace comes from
`fetchIngredientUse`. Never add grams to pieces: totals of units skip
`g` and `ml`, or give each unit apart (`amountsByUnit`).

## Write-offs (kamomad / eskirgan)

The closing page has no per-row adjustment column. What was counted on the
shelf, and spoiled (`expired`) bar units, are recorded through the Write-off dialog, opened
from Closing Stock or from the bar section's own `/write-offs` page,
which stores them in the existing adjustment fields of that day's count, so no
schema change was needed.

Nobody enters a shortage or a correction (1 January 2027: 11 counted packs were
saved as 2 missing). The dialog takes the count; `stockCountOutcome` says what it
means, and `saveStockAdjustment` sends the count itself to `record_stock_count`
(migration 269) with the stock the screen showed, the row's own shortage or
correction included:

```text
total = saved adjustment + (counted - stock shown)
total < 0  -> shortage of -total;  total > 0 -> correction of total;  0 -> no record
counted = stock shown  -> nothing is saved but a changed note, a record stays
after the save closing_stock must equal counted, else nothing is saved; it does
only when the stock shown was the stock there is
```

Never compare a count with the stock without the record: once sales used up what a
correction added, that is below 0. The function saves through `record_stock_write_off`, and
refuses a screen that was out of date (`stock_changed_since_count`) and a row that
holds an expired or free-text adjustment (`count_has_write_off`). Units sold before a
count and entered after it would come off twice, first as missing and then as sold, so on
the open day the dialog asks for a sold product's sales up to the count as well and
`saveStockAdjustment` calls `record_stock_count_with_sales` (migration 274):

```text
new sales  = sold so far today - saved sold   -- never below 0
should be left = stock shown - new sales      -- below 0 when the app had too little
total = saved adjustment + (counted - should be left)
after the save closing_stock = counted and sold_quantity = sold so far today
```

It is one save of the row through `save_closing_stock_counts`, never the sales and then
the count: an activity notice is made from each audit row, and the stock in between
may be below 0. The adjustment it saves is the one `record_stock_count` makes of
`counted + new sales`, looked at and undone first. Ingredients, past days and
databases before 274 use `record_stock_count`. Sales of the day before, and an
ingredient's use, that are entered later still come off a count, and the dialog warns
about them. Free units given and not entered look missing, as before. Never send the difference as if it were counted, and never prefill a
count with it. An expired item, and a removal from the list, call
`record_stock_write_off` directly for one product: it locks and reads the **saved** row
(or builds the open-day row the save path would), sets the adjustment to the
requested total, moves closing stock by the difference and keeps the saved
`sold_quantity`, then saves that one row through `save_closing_stock_counts`.
A page loaded before another device saved the day's sales can no longer
overwrite them. Closing Stock refuses a write-off while the sheet has unsaved
counts or an applied draft (`hasUnsavedSheetCounts`): save the counts first.
A past day with no saved counts (clean sheet) is still saved whole as its first
count, so it does not become a one-product snapshot:

```text
adjustment_quantity = -writeOffQuantity
adjustment_reason   = "shortage" | "expired" [": note"]
closingStock       -= writeOffQuantity     -- sold and bar money unchanged
```

The units leave stock without a sale. Like a giveaway, their cost is charged
to bar profit (migration 141):

```text
writeoff_cost = stock_write_off_quantity(adjustment, reason) * cost_price
bar_cost      = (sold + giveaway) * cost_price + writeoff_cost - charge_credit
```

`charge_credit` (migration 228) is 0 unless the shortage is charged to staff:
see the next section.

`stock_write_off_quantity` counts only "shortage"/"expired" reasons, so older
negative adjustments with free text keep `writeoff_cost = 0` and their saved
snapshot. The TS mirror is `stockWriteOffQuantity` in `calculations/stock.ts`.
The loss is shown on the closing page KPI and in Reports → Write-offs
(`summarizeStockWriteOffs`), where free-text adjustments appear as "Other".
The Telegram daily report sends the report date's write-offs and corrections
as one extra image after the main report (see the Telegram runbook).

Corrections (migration 167): when more units are counted than expected, the
count saves a positive adjustment with reason
`correction` [`: note`]. The units join closing stock; sales, bar cost and bar
profit are unchanged (`stock_write_off_quantity` ignores positive adjustments).
`applyStockWriteOff` handles both signs from the unadjusted closing stock, and
`rowStockAdjustment` reads either kind. Admins may record or add to a
correction exactly as they may add to a write-off.

Who records them (migration 164): owners and admins with the `closing_stock`
feature, on the current business day for admins. An admin may create a
write-off or add to one of the same reason (and change its note); reducing,
removing or switching a write-off, and every other adjustment, stay owner-only
in `save_closing_stock_counts` (`stock_write_off_is_addition`, mirrored by
`isWriteOffAddition` in `src/lib/stockWriteOffs.ts`). Viewers cannot save stock
counts, so they only see `/write-offs`. The `/write-offs` page shows today and
saves just the one product's row; past days are corrected on Closing Stock.
The cost, the closing-page KPI, the row badge and the Reports tab stay
owner-only.

## Bar shortages charged to employees (migration 215)

The owner can make staff answer for missing bar units without touching the
stock count: on `/write-offs` a shortage row (negative adjustment, reason
`shortage`) is charged to one or more employees as a debt. Expired units,
corrections and free-text adjustments cannot be charged. The charge is its own
append-only ledger (`stock_shortage_charges` per person, `stock_shortage_charge_lines`
per stock row) pointing at the write-off; only `charge_stock_shortage` writes
it, and a guard on `daily_stock_counts` refuses reducing, removing or switching
a shortage below its live charged units (adding units is fine and reads
"Partly charged").

```text
unit price   = saved count's sale_price ('sale', default) or cost_price ('cost')
charge total = round(sum(units x unit price))              -- whole UZS
shares       = whole UZS per person, sum <= total          -- the rest stays the club's loss
row status   = not / partly / fully charged (shortageChargeStatus)
```

Each person's share is a `shortage_charge` salary entry in the same "owes" pot
as an employee loan, repaid by loan repayments (see `domain-finance.md`).

Since migration 228 a charge comes off bar cost of the write-off's day
(owner's rule, 17 Dec 2026; it replaces "bar cost and bar profit do not
change"):

```text
charged money(row) = sum of live lines on the row of
                     charge.amount x line.amount / sum(line.amount of that charge)
charge_credit(row) = round(least(charged money(row), writeoff_cost), 2), 0 or more
bar_cost(row)      = (sold + giveaway) x cost_price + writeoff_cost - charge_credit
bar_profit(row)    = bar_income - bar_cost
```

The database keeps it: `daily_stock_counts.charge_credit` (checked `0 <=
charge_credit <= writeoff_cost`) is worked out by
`validate_daily_stock_count_integrity()` on every save, which stores
`bar_cost`/`bar_profit` net of it. Writers (`save_closing_stock_counts`,
`record_stock_write_off`, `delete_stock_purchase`, the page's upserts) keep
sending the cost before the credit; the trigger also accepts a row an update
leaves alone with its old net cost. A new charge re-saves its rows when it
commits (deferred constraint trigger on `stock_shortage_charge_lines`), and
deleting a charge's salary entry re-saves them again, putting the cost back.
`writeoff_cost` stays the loss at cost: the Write-off cost tile and Reports →
Write-offs still show it whole; "Charged to staff" is shown beside it.

Where it shows: the Write-offs ledger (status, names, "Charged to staff",
charging), Reports → Write-offs (the same, read-only), Closing Stock's Bar
profit (the saved net figure, with "Charged to staff +X", names for the owner;
`summarizeStockRow` takes the saved credit, capped at the row's write-off cost),
every page that shows bar cost ("Charged to staff −X"), Owner Profit's
write-offs card (loss at cost, charged to staff, left in bar cost, repaid so
far) and the daily Telegram report (`👤 На сотрудников: …` with the write-offs, ending with what came off
bar cost; `👤 Возмещено сотрудниками: −X` under bar cost and `+X (снижена
себестоимость)` under the month's bar profit). Formulas live in
`src/lib/calculations/shortageCharges.ts` and `calculations/stock.ts`
(`rowChargeCredit`); reads in `src/lib/supabase/shortageCharges.ts`.

## Historical snapshot rule

For an open business day, purchases are the live source of `added_today`. Once a
saved stock count is historical, its `added_today`, `closing_stock`, sales, cost,
and profit are an accounting snapshot. Later purchase metadata edits may expose
a mismatch, but must not silently rewrite that saved result.

Owner edits to a past closing are handled atomically and may validate/recalculate
the forward stock chain. Preserve the database behavior in migrations 034 and
038 and the matching tests. The chain follows the entered figure (migration
223): a `closing` club keeps each later day's count and recomputes its opening,
sold quantity and bar amounts (refused when a later count becomes invalid); a
`sold` club keeps each later day's sold quantity, giveaway, adjustment and bar
income/cost/profit, and recomputes its opening and closing, so reported sales
never change; it refuses the change (23514, hint `later_stock_below_zero`,
detail `{"date", "product_id"}`) when a later closing would go below 0. Write-offs
go through the same save, so a past write-off follows the same rule. The chain runs for every product in the payload, so
a past date that already has saved counts sends only the rows that differ from
the loaded snapshot (`planBarDaySave`, `changedClosingStockRows`); with no difference nothing is
saved. A past date with no saved counts is saved whole, because that page lists
only saved rows afterwards.

`products.current_stock` is never below zero (a check since migration 269) and
follows the product's latest count (migration 118): when
the written row has no later count, live stock becomes its closing plus receipts
dated after it. Saving an older date, or updating a past row without changing its
closing, leaves live stock alone. This writes `products` only, never saved counts.

## Relevant files

- `src/app/(dashboard)/products/page.tsx`: product catalog and soft deletion.
- `src/app/(dashboard)/stock-purchase/StockPurchasePage.tsx`: purchase UI/RPCs.
- `src/app/(dashboard)/closing-stock/`: closing workflow. `ClosingStockPage.tsx` lays it out,
  `useClosingSheet.ts` holds the sheet, `useSheetWriteOff.ts` saves the write-off dialog's record.
- `src/lib/usecases/barDay.ts`, `src/lib/calculations/barDayView.ts`: the day's sheet, read and built
  once for Closing Stock and Write-offs.
- `src/lib/barDaySave.ts`: the day's save, the only caller of `save_closing_stock_counts`.
- `src/lib/closingStock.ts`: editable rows, drafts, validation and save payloads.
- `src/lib/closingStockKept.ts`: counts typed and not saved, kept in the browser and offered back.
- `src/lib/supabase/stockOpeningBalances.ts`: opening read RPC and paginated fallback.
- `src/lib/calculations/stock.ts`: pure formulas.
- `src/lib/calculations/barMoney.ts`: bar cash and purchase cutoff.
- `migrations/034_atomic_closing_stock_save.sql`: atomic stock model.
- `migrations/038_stock_snapshot_and_payment_method_integrity.sql`:
  historical snapshot and archive rules.

## Verification focus

Test current-day purchases, purchase deletion, historical closings, forward
stock-chain edits, made-to-order sales, soft deletion, adjustments, weighted
cost, and the bar-money cutoff. See `docs/agents/testing.md` for commands.

## Sales pace and stock runway

The Products page reads each product's last 30 days of bar sales
(`get_bar_product_sales`, migration 149; before it the daily counts are summed
in the browser) and `src/lib/calculations/productSales.ts` turns them into
units sold, margin and "days left". The pace divides by the days the club
actually saved a closing count, not by 30: sales exist only on counted days.
Made-to-order and unsold products have no runway. A failed sales read leaves
the catalog usable without these columns.

Stock Purchase reuses the same 30-day sales for its **Suggested to buy** list
(`buildPurchaseSuggestions`): products whose stock does not cover the next
seven days at that pace, with the missing quantity and its cost at the current
cost price. Tapping one only fills the form; nothing is recorded until the
purchase is saved. A product that did not sell is never suggested.
