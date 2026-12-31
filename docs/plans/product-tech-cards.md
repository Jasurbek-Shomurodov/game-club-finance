# Tech cards for made-to-order bar products

Owner, 29 December 2026: "Let's make 2 different coffees, both made to order: one with
3in1, the other with maccoffee + sugar. Both should have tech cards like sugar 80 grams +
50 gram maccoffee + reusable cup, or 3v1 + reusable."

## Goal and user flow

1. The owner adds ingredients on Products (3 in 1 sachet, MacCoffee, sugar, cup): counted
   stock, in pieces, grams or millilitres, never sold on their own.
2. The owner opens a made-to-order product and fills its tech card: ingredient + whole
   amount per unit sold.
3. Ingredients are bought on Stock Purchase like any product (100 pcs x 1 800).
4. Staff enter only how many coffees sold on Closing Stock. The app takes the ingredients
   out of stock and works out the coffee's cost from them.
5. A real count that differs is a write-off or a correction, as for any product.

## Placement

- Tech card: section of the product modal on `/products` (a fact of the product; no new page).
- Ingredient usage: `/closing-stock`, a separate read-only "Ingredients" section of the sheet.
- Write-offs and purchases of ingredients: the existing `/write-offs` and `/stock-purchase` forms.

## Rules

- An ingredient is a product with `is_ingredient` (implies `tracks_inventory`). Set at
  creation, locked after, like the tracking mode. No sale price (0). It can never be sold,
  given away or put in a promotion.
- Only a made-to-order product has a tech card, and only ingredients of the same club go in
  it. No nesting. Amounts are whole and positive in the ingredient's unit (`pcs`, `g`, `ml`).
- `used(ingredient, day) = sum over products of per-unit amount x (sold + giveaway)`.
- Ingredient row: `closing = previous + added + adjustment - used`, sold 0, income 0. Its
  `bar_cost` is its write-off cost only (less any charge credit).
- Product with a card: `cost_price of the day = sum(per-unit amount x ingredient average cost)`.
  So the used cost is charged exactly once, on the product, and its margin is right.
- Usage that takes an ingredient below 0 is refused, naming the ingredient (error hint
  `ingredient_below_zero`, detail JSON with date and ingredient id), as a sale beyond stock is today.
- History: the per-unit amounts of a saved day are kept in a snapshot. The open business day
  uses the current card and current ingredient costs on every save; a past day keeps its saved
  amounts and cost. A past day saved before a card existed has no usage. A past day with no
  count for the product yet uses the current card.
- Ingredient rows are always computed, in both entry modes (`sold` and `closing` clubs).
- With no ingredients and no cards every existing figure, payload and result is unchanged.

## Data model: migration 263 (258 to 262 belong to other tasks)

- `products.is_ingredient boolean not null default false`, `products.unit text not null
  default 'pcs'` check in (pcs, g, ml); check `not is_ingredient or tracks_inventory`.
  Trigger: `is_ingredient` cannot change after insert; only an owner sets it.
- `product_recipe_items (club_id, product_id, ingredient_id, quantity)`: pk (product_id,
  ingredient_id), quantity > 0 and whole, fks, index on ingredient_id, same-club and
  kind validation in a trigger. RLS: read like `products`; no direct writes.
- RPC `set_product_recipe(p_club_id, p_product_id, p_items jsonb)`: owner only, atomic
  replace, empty array clears. An ingredient used in a card cannot be archived or turned
  inactive (refused with a clear hint).
- `daily_recipe_usage (club_id, date, product_id, ingredient_id, quantity_per_unit)`: pk
  (club_id, date, product_id, ingredient_id); RLS read like `daily_stock_counts`; no direct writes.
- `daily_stock_counts.recipe_used_quantity numeric not null default 0`, whole and >= 0.
- Replace, same signatures, starting from the newest definition in `migrations/`:
  `save_closing_stock_counts`, `validate_daily_stock_count_integrity`, `record_stock_write_off`.
  - save: handle non-ingredient items first, then ingredients. The ingredients handled are those
    in the payload plus every ingredient of the saved made-to-order products (snapshot before and
    after), even when the client did not send them. For an ingredient only the adjustment and its
    reason are taken from the payload (kept from the saved row when absent); sold and giveaway
    must be 0; closing is computed. The later-day chain subtracts `recipe_used_quantity`, and
    ingredients always follow the sold-entry branch, also in a `closing` club.
  - integrity trigger: expected sold also subtracts `recipe_used_quantity`.
  - write-off: `v_unadjusted` also subtracts the saved used quantity.
  - admin adjustment limits, charge credit and all other rules stay as they are.
- `get_bar_product_sales` and the TS fallback: ingredients do not show as sold products.
- Additive columns and tables only; no existing row is updated. Replacing the closing
  function needs the owner's yes before the push.
- App reads tolerate a database before 263 (columns and tables missing: no cards), as other
  migrations do.

## Code

- `src/lib/calculations/recipes.ts` (pure, tested): recipe cost, usage per ingredient, max
  units possible from stock.
- `calculations/stock.ts`, `closingStock.ts`: `recipeUsed` on a row; after any edit, bulk sale
  or draft, ingredient rows and the live cost of carded products are derived again. The page
  must show exactly what the server saves.
- Repository reader for recipes; product form section `ProductRecipeFields.tsx` beside the page,
  built from PresentationFoundation; unit label shown beside every ingredient quantity.
- Leave ingredients out of: promotion picker, bulk sale modal, best sellers, anything public
  (site menu, Yandex and 2GIS price lists). Keep them in: stock value, low stock, purchases,
  write-offs. Suggested purchases and days left count `recipe_used_quantity` as pace.
- Charging an ingredient shortage to staff uses the cost price (it has no sale price).
- en, ru, uz copy together; skeletons follow the closing sheet's new section only if it is
  always shown (it is shown only when the club has ingredients).

## Module requirements

`bar-products.md`, `bar-closing-stock.md`, `bar-stock-purchase.md`, `bar-write-offs.md`,
`bar-promotions.md`: every existing requirement kept; add new IDs for the above with their
tests. Update `docs/agents/inventory.md` and `database.md`.

## Tests

Pure calculations; closing sheet derivation in both modes; payloads; product form; migration
tests in the repo's style; if a real Postgres is available locally, run 263 and the scenarios
there (never against production). Scenarios: sale, giveaway, re-save, past-day edit with later
days, card changed after a saved day, ingredient short, ingredient write-off after sales,
purchase after the closing, club without ingredients unchanged. `e2e/` fixture gets one card.

## Slices

1. Migration 263, calculations, closing sheet, write-offs and purchases.
2. Product form: ingredient flag, unit, tech card; exclusions; docs.
3. Club data for Square (migration 264): four ingredients, "Coffee" as "Кофе 3 в 1" with its card,
   and "Кофе с сахаром" waiting inactive.

Slices 1 and 2 go out in one push; slice 3 in a separate one, once 263 and the app are live.

## Risks and open questions

Answered by the owner, 29 December 2026:

- 3 in 1: sold at 8 000 in Square, one sachet each for now (the cup joins the card later, see below). "Coffee" is renamed "Кофе 3 в 1".
- The other coffee's brand, grams and price are not known. Its ingredient is named without a
  brand ("Кофе растворимый"), and the product "Кофе с сахаром" waits inactive, with no price and
  no card, until the owner fills them in on Products and turns it on.
- Cups are used once. Admins record them as they buy them. 30 December: "Leave it empty
  if that particular things are missing for now", so the cup is not on the 3 in 1 card yet and
  sales are not refused. The owner adds it on Products once cups are bought.
- The 100 sachets at 1 800 are recorded in the app after migration 264, not by it.

Still open: the grams and the price of "Кофе с сахаром".

Notes:

- Two pushes: 263 with the app first, 264 with its test after that deployment is live. Move 264 out
  of `migrations/` while generating the manifest for the first push.
- Not included: a Telegram notice for tech card changes (that file is being edited elsewhere).
