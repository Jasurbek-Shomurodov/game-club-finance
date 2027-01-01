# A shelf count takes the day's sales with it

From the architecture review of 1 January 2027, step 5. One slice. Builds on `docs/plans/count-stock-by-shelf.md` (migration 269).

## The problem

A count is compared with the stock the app shows. Units sold before the count but entered after it come off a second time: first they look missing,
then they are sold. At Algoritm on 29 December 2026 that could explain up to 39 units across 12 products. Since 269 the dialog warns about it, and nothing prevents it.

## Goal and flow

- In the count dialog (Write-offs and Closing Stock), on the **open day**, for a product that is sold (not an ingredient), a second number stands under the counted stock: **"Sold today so far (pcs)"**, the day's total for this product up to the
  moment of the count, units given away not included. It holds the saved number when the product already has sales saved today; otherwise it is empty and has to be filled, 0 included. It cannot go below what is saved (correcting a sale down stays on Closing Stock).
- The outcome line works it in: with 9 in the app, 2 sold and not entered, 7 counted, it matches: "2 sold, 7 should be left, counted 7: it matches". The save button and the question name both things that will be saved ("2 sold, 1 missing"). A count that matches with new sales saves the sales alone.
- More sold than the stock in the app is possible when a delivery was not entered or stock was wrong: the sales are saved as typed and the count makes the correction, when the result adds up under the existing rules; otherwise say plainly what to check. Work out which cases the row constraints allow, and never save half of it.
- The warning about today's sales goes, as the field replaces it. The warning about the day before stays as it is: an admin cannot save a past day. Counts on a past day, ingredients, and expired items are unchanged.

## Database (additive migration; number 274 for now, it may be renumbered)

- A new function beside `record_stock_count`, or that function's rules in a new one, which in **one transaction** and under the club's stock lock: checks the sold total is whole, not below the saved one and, as in 269, that the stock the screen showed is the real one and that the saved sold total is the one the
  screen showed; saves the product's new sold total through the existing save path (`save_closing_stock_counts`; permissions, dates, prices, later days, tech cards and the sold/closing entry modes stay there); then saves the count through `record_stock_count`'s rules with the stock lowered by the new sales; then reads the row back: closing must be what was
  counted and sold must be what was typed, else everything is undone with the existing hints. Giveaways and the promotion of a saved row stay. Nothing on other products changes.
- `record_stock_count` stays as it is for open tabs, past days and ingredients. Do not change any existing function, row or policy. Definer, `search_path`, revokes and grants as 269. Before the migration is applied the dialog works as it does today.

## Code

- The outcome in the pure function beside `stockCountOutcome` (or that one extended), used by both pages; the RPC choice in `saveStockAdjustment`, not in the pages. One product saved this way leaves the day partly saved, as a write-off does today; check Closing Stock's first save of the day, the zero-day question (CLS-R77), kept counts (CLS-R74 to R76), notices (`shouldNotifyStockAdjustment`, activity notices) and the Telegram report against that, and say what you found.
- Copy in en, ru, uz, short and plain. `docs/modules/bar-write-offs.md`, `docs/modules/bar-closing-stock.md`, `docs/agents/inventory.md`, `docs/agents/database.md`, QA cases.

## Tests

- Migration on the full replayed schema: the 29 December pattern (12 in the app, 5 sold unentered, 7 counted: sold 5, no shortage, closing 7; the evening's sheet then adds 3 more sold: closing 4); sales plus a real shortage; sales plus extra; a saved sold total that changed meanwhile refused; stale stock refused; lower than saved refused; both entry modes; giveaway kept; admin, viewer, other club; bar income and cost of the day equal what the same sale entered on Closing Stock gives.
- Unit and dialog tests; e2e STOCK-008 and STOCK-009 follow the new form, plus one case for the double deduction.

## Risk

The field takes one more number per product during a full count. It is the only way to know what was sold, and it is filled in already once sales are saved.
