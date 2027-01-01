# Bar page keeps typed counts, asks before a zero day, and survives failures

From the architecture review of 1 January 2027. Three slices, each shippable alone. No migration, no new figures, no layout change
beyond one alert and one confirm. Pages: Closing Stock (`docs/modules/bar-closing-stock.md`), shell (`docs/modules/shell.md`).

## Slice 1: typed counts survive a crash or reload

Today typed counts live only in `ClosingStockPage` state; "Save draft" is manual and only for a day with no saved counts.

- **What is kept:** a record per club and date in `localStorage`, apart from the manual draft (`closingStockDraftKey` stays as it is).
  It holds only the products edited since the day loaded: product id, sold, closing, giveaway, promotion, and the fingerprint of the saved
  count the edit was made on (`savedCountFingerprints`; none when the product had no saved count) and the opening stock and purchases it was made on, and when that product was typed, plus a version.
  Pure functions beside the draft ones in `src/lib/closingStock.ts` (or a new file beside it), unit tested. Ingredient rows are never kept.
- **When it is written:** after every committed edit, without a debounce. Storage that refuses or is full never breaks the page.
- **When it is removed:** after a successful save (not a write-off's), after the user confirms discarding (date change, leaving, club switch;
  while an offer is unanswered only what was typed this time goes, and the offered counts stay as they were), after the manual "Save draft" succeeds, after the user declines the offer. None of the saves can happen while the offer is unanswered (below),
  and a clean sheet is left without asking, so leaving it keeps the record. NOT when the page loads, unmounts or sets `dirty` false on load:
  that is when it is needed. Edits typed back to the loaded values leave nothing to keep.
- **Offer, never applied by itself:** when a day has loaded, may be edited by this member, and a record exists with at least one edit that differs from the
  loaded rows, an info alert above the products says how many products have counts that were typed and not saved, and when, with Restore and Discard.
- **Restore** goes through the page's own row functions (`withSoldQuantity` / `withClosingStock`, `withGiveaway`, promotion) for the club's entry mode, then `deriveRecipeRows`,
  and marks the sheet dirty. A product whose saved count changed since (fingerprint differs), or that is gone, read-only or an ingredient, is skipped; skipped products still listed are named in a warning.
  In a club that counts closing stock a tracked product is skipped too when its opening stock or purchases changed since, or the record does not say what they were: units that came after
  the count (a delivery, a corrected earlier closing) would be read as sold, also for a giveaway alone. Entered sales (sold entry, made to order) are still restored.
- **Nothing is saved while the offer is unanswered:** both Save buttons, "Save draft", Bulk Update and Write-off stop before any write and say, in a toast and an alert
  beside the offer, to restore or discard the counts from last time first. What is typed stays, and after either answer the same button works. Write-off is included: it changes the saved
  count an offered one was typed on, and on a past day with nothing saved it saves the whole day, after which no offered count could be restored.
- **Typing while the offer is open:** new edits are merged into the record, never over the offered ones for other products; Restore does not overwrite a product edited since.
- Counts typed more than 7 days ago are removed from the club's records when the page opens, each by its own time; the alert shows the oldest one offered.
  A save that returns after another day or club was opened removes only the record of the day it saved. A day this member may not edit gets no offer.
- With both a manual draft and a record: the draft is applied on load as today, then the offer compares with the resulting rows.
- **Error card copy** (`common.pageErrorDescription`, all three languages): it says "Your data is safe", which was untrue for typed entries. Say that what was saved is safe and to try again.
- Tests: the pure functions; the page (a crash or remount, then offer and restore; stale product skipped; save removes the record; load does not); one e2e case that types, reloads and restores on a saved day.
- Module file: new CLS requirements; CLS-R23 and CLS-R34 updated where they touch this.

## Slice 2: no zero day by accident

- Save from the page (`handleSubmitStockCounts`) that gives some product its **first count of the day** (also after a write-off alone was saved), with no sold unit and no giveaway on the whole sheet, asks first (`useConfirm`): nothing sold on this date, save anyway?
  Cancelling saves nothing and keeps the sheet. Write-offs, bulk update and days whose products all have a saved count do not ask. A real day with no sales can still be saved.
- When the products could not be drawn (the `table` boundary failed while it is the view shown) and nothing was typed, both Save buttons and "Save draft" are disabled.
  With typed counts they stay enabled. Beware of the order: the boundary's `onError` runs in the commit, before the parent's effects; tie the flag to the loaded day's identity instead of resetting it in an effect.
- Tests: page tests for both; e2e only where an existing case saves a zero day. Module file updated.

## Slice 3: one failure does not take the app down

- `src/app/global-error.tsx`: own `<html>`/`<body>`, no providers, no inputs, no imports that could fail the same way beyond what is needed. Short text in Russian, Uzbek and English together, a reload button and a link
  to the dashboard. Records the error through `reportClientError('page', error)`. It must be right for a public page too (no admin wording that misleads; the dashboard link only on admin paths).
- `SectionBoundary` takes `section={null}` for a part with no name in the record, so no migration is needed (`record_browser_error` accepts a null section).
- The command palette and the quick-add sheet in `DashboardShell` each get a `dialog` boundary, with `resetKey` on open and the sheet closed on error, so Ctrl/Cmd+K never reaches the root.
- On Closing Stock: the date picker, the search box and the category chips each get a boundary with nothing or a small note as fallback. Save, Write-off and the phone Save bar stay outside and keep working. A failed search box or chips clears its own filter, so no product stays hidden.
- The three review remarks on `SectionBoundary`: empty the failed box that is on screen, not its replacement; a fallback that cannot be inserted is not retried dozens of times; a picture already saved is not reported as "could not be opened".
- Tests: boundary unit tests, palette failure in the shell, e2e with a broken function for Ctrl+K and for the search box. SHELL-R65 and the CLS requirements updated, a new one for the global error screen.

## Risks

- Counts offered from another admin on the same computer: the alert shows when they were typed, and nothing is applied without a tap.
- Nothing here protects against code that breaks React before it starts.
