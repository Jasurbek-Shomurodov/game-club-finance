# One use case for the bar day, and cards that redraw alone

From the architecture review of 1 January 2027, steps 6 and 7. No migration. **No behaviour, figure, text or layout changes**: every requirement in
`docs/modules/bar-closing-stock.md` and `bar-write-offs.md` stays, and the existing tests pass with their expectations unchanged (only imports, mocks and helpers may move).

## Why

The owner's rule: a figure is read in one place and computed in one place. The formulas (`calculations/stock.ts`), the reads (`closingStockQueries.ts`) and the database saves are shared,
but building the day's rows and the whole save are inside `ClosingStockPage.tsx` (over 1,900 lines), and Write-offs builds rows its own way without the tech-card step. The guard does not check any of it.

## Slice 1 (step 6): the use case and the sheet hook

- **`src/lib/usecases/barDay.ts`** following `docs/agents/architecture.md` ("Repositories and use cases"): `loadBarDay(db, clubId, params)` gives one typed day: the rows as saved and as the sheet shows them (tech cards applied),
  order, recipes, saved fingerprints, saved-counts flag, promotions with their failure flag, purchase costs, charged to staff, totals. Browser drafts are not its business: the page applies them through one pure step. It takes the client as an argument, and never imports React, `src/app`, `src/components` or a client factory.
  The pure part (`buildBarDay`) goes where the guide says. Product names needed by the loader come in as arguments.
- **Saving** the day: a function in `src/lib` that holds the steps now in `persistStockCounts`: which rows are sent, validation, the stale check with its fresh read, the payload, the RPC, and a typed result (`saved`, `nothing_to_save`, `invalid`, `stale`, `refused` …). No texts, toasts or state in it. The zero-day question is asked by the page, between planning and sending.
- **Write-offs** reads its rows from the same use case. Check whether the missing tech-card step there changed anything a member could see or save; say what you found. If it did, that one difference is a bug fix, to be named in the module file.
- **A hook beside the page** (`useClosingSheet` or similar) owns the sheet: rows, dirty, edits, kept counts and the offer, drafts, stale reload, discard, save. The page keeps composition: header, filters, view, dialogs, sections. Split further only where it makes the page easier to read. Every order of events that earlier fixes depend on stays (kept counts are written after an edit and never on load; a save that returns late; the question's sheet identity; the table's failed flag).
- **Guard:** `architecture.guard.test.ts` and the ESLint rule keep the day's builders and `save_closing_stock_counts` out of pages and components from now on; `R1_WRITES` follows the move.
- Docs: code columns of both module files, `architecture.md`, `inventory.md`.

## Slice 2 (step 7): only the edited card redraws

- Each product card (and table row, if it comes at little cost) is memoised, so typing in one redraws that card, its category's figures and the totals, not the other hundred. Handlers get stable identities without going stale; `deriveRecipeRows` keeps untouched rows by identity (101 of 106 in a real day), so a product whose tech card shares an ingredient still updates.
- A test counts renders: editing one of many products draws only the ones whose row changed. Totals, promotions, the day's lock while saving, a failing row's flag and language changes still reach every card.
- Measure before and after in the browser suite's build with about 100 products (time from key press to paint, 4x slowed CPU) and report both numbers.
