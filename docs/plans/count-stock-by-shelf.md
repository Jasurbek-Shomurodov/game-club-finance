# Count what is on the shelf, not the difference

Owner's request, 1 January 2027: "you need to make sure today's situation won't happen again", at the database level too.

## What went wrong

Algoritm, Lay's 140 g, 1 January: the app expected 9, the admin counted 11 and 2 was saved as a shortage instead of +2, so stock read 7 (corrected in migration 268). The write-off dialog asks for the difference, and for its direction, with Shortage already picked. Nothing on screen or in the database compares the result with what was counted. The count was also recorded (09:27) before the sales of the day before were saved (10:44): sales entered later are taken off a count that already reflected them.

## Goal and flow

1. Write-off dialog (Write-offs page and Closing Stock), product chosen: "What are you recording?" has two options, **Counted stock** and **Expired or spoiled**. No Shortage/Correction choice exists any more.
2. Counted stock: one field, "How many are there now (pcs)", empty at first (0 is a valid count). It is compared with the stock the app shows now, the day's own shortage or correction included. Once filled, a line says what it means: "In the app 9, counted 11: 2 extra" / "…: 2 missing" / "…: it matches, nothing to record".
3. The save button names the outcome ("Record 2 missing", "Record 2 extra"), is disabled when the count matches (a record stays as it is), and asks once more through `useConfirm` with the product and both numbers before anything is saved. The difference joins what is recorded that day (+2 recorded, 8 in the app, 7 counted: 1 missing, +1 stays); the question then tells the day's new total, or that the record will be removed when it comes to 0 (owner only, as today).
4. Expired or spoiled works as now: the number thrown away, capped at the stock left.
5. On the open day one alert warns about sales that are not entered, which a count already reflects and which come off it again when they are saved: those of the previous business day when its sheet is not saved (and the club has earlier counts; a few write-offs recorded on that day are not a sheet), and today's when the product has no sales saved today. When the count is a shortage, the question repeats the second. It does not block: an admin cannot save a past day.
6. When the count matches, the note of a recorded shortage or correction can still be changed ("Save the note", no question).

## Placement

No new page. The shared `src/components/stock-adjustments/StockWriteOffModal.tsx`, used by `/write-offs` and `/closing-stock`.

## Data model (one additive migration, next free number, check right before creating it)

- `record_stock_count(p_club_id uuid, p_date date, p_product_id uuid, p_counted numeric, p_expected numeric, p_note text default null, p_sheet jsonb default null) returns integer`. `p_expected` is the stock the screen showed, the row's shortage or correction included: without it the row can be below 0, once sales used up what a correction added. Security definer, same `search_path`, revokes and grants as `record_stock_write_off`; `p_counted`/`p_expected` whole and not negative (22023).
  - Takes the club's stock advisory lock, then reads the row without locking it: the save locks product and row in the order deleting a purchase does.
  - Not equal: the day's total is the saved adjustment + counted - expected: below 0 = `shortage`, above 0 = `correction`, 0 = the record is removed.
  - Equal: the row is saved as it stands to see the stock there is, and that save is undone unless it changed the note. Only then: on a past day the row as it stands can be refused by later sales which the count itself makes possible.
  - A row that carries an `expired` or free-text adjustment that day is refused with its own hint (`count_has_write_off`): one row holds one adjustment.
  - Saves through `record_stock_write_off` (permissions, admin rules, dates, costs, charged-shortage guard stay there), never by its own writes.
  - Then reads the saved row back: `closing_stock` must equal `p_counted`, otherwise everything is undone (23514, `stock_changed_since_count`). It comes to the real stock + counted - expected, so a page that was out of date never saves; a total that would go below 0 there gets the same hint.
  - `p_sheet`: a past day with no saved counts is saved whole as its first count. The sheet goes through `save_closing_stock_counts` with the count put in, in the same transaction and under the same checks (that function ignores an ingredient's closing stock, so the page alone could not check it); a day saved meanwhile is refused.
- `products_current_stock_nonnegative`: `check (current_stock >= 0)` on `products`. Production has 0 negative rows of 241 (checked 1 January 2027).
- No existing row, RLS policy or function changes. `record_stock_write_off` stays for expired items and for removals.

## Code

- `src/lib/stockWriteOffs.ts`: a pure `stockCountOutcome(row, counted)` → `{ expected, difference, kind: 'shortage' | 'correction' | null, quantity, total }` (`total` is what is stored for the day), and the RPC arguments of the count. Both pages save a count through `record_stock_count` and an expired item or removal through `record_stock_write_off`; put the shared choice in one function, not in each page.
- `src/lib/stockWriteErrors.ts`: the two new hints and `shortage_charged`; the two new ones reload the day, `stock_changed_since_count` asks to check the number again, and a row that turned out to hold an expired record opens for editing it.
- Whether the day before is saved: a repository read, scoped to the club, of how many products have a row on it, against how many the club tracks.
- `isWriteOffAddition`, notices (`shouldNotifyStockAdjustment`), the ledger and the daily report keep working on the same saved kinds, unchanged. A member who may not change a recorded adjustment gets the existing owner-only message when the new count would reduce, switch or remove it.
- Picking a product that already has a shortage or correction leaves the count empty and shows what is recorded; it must never be filled with the difference.
- Copy in en, ru, uz together: short and plain. Update `writeOffDescription` and remove messages that no longer have a use. Ingredient units (g, ml) keep working.
- Loading skeletons do not change: the page's shape is the same.

## Module requirements

`docs/modules/bar-write-offs.md`: change WO-R18, WO-R19, WO-R20, WO-R21; add WO-R45 (count entry and outcome), WO-R46 (the database works out the direction and checks the result), WO-R47 (day-before warning). `docs/modules/bar-closing-stock.md`: the requirements that describe the dialog. `docs/modules/bar-products.md`: live stock is never below zero. `docs/agents/inventory.md`: the "Write-offs" section and the RPC table. Keep everything else.

## Tests

- Unit: `stockCountOutcome` (9 and 11 = correction 2; 9 and 7 = shortage 2; equal; 0; a row with an adjustment already, also one below 0 without it), dialog (empty at start, the outcome line, the button, confirm declined saves nothing, existing adjustment is not prefilled, owner-only refusal), error mapping.
- Migration on the full replayed schema: today's case gives 11 and never 7; shortage; match writes nothing; +2 then 10 sold then 0, 1 and 2 counted; -2 then 11 counted; a day's whole sheet; stale expected refused with nothing changed; expired row refused; admin cannot switch or reduce; viewer and other club refused; negative and fractional refused; charged shortage guard; a later save of the same day's sales keeps the adjustment; past date as owner; negative `current_stock` refused. Give schema replays a 60 s limit.
- e2e `p0.spec.mjs`: STOCK-008 and STOCK-009 use the new form.

## Slices

1. Everything above, in one commit: the form needs the function.

## Risks

- Sales of the open day made before the count but entered after it are still taken off the count. The dialog says to save them first. A product with some sales saved today gets no such line, though later ones may be missing.
- An open page from before the release still saves the old way until it is reloaded.
