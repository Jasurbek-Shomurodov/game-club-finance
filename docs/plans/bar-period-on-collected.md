# The bar's period figures on Collected

Owner, 23 Dec 2026: "I want correctly calculated amount for bar sales got
through all places where we show this ... a separate service or use case ...
so collected for the selected month should be always correct everywhere the
same. The same thing with overall bar money taken, bar expenditures."

## What was found

- Bar sales and bar expenses already have one use case (`src/lib/usecases/bar.ts`,
  `buildBarSummary`), and `src/lib/usecases/agreement.test.ts` holds every
  surface to it. Do not write a second one.
- Collected (`/collected`) is the gap. It reads only collected money's moves,
  so its Bar tile says 0 with nothing taken yet, and nothing there says what
  the bar sold, spent or still holds.
- "Bar money taken" (bar collections dated in the period) has no field in the
  use case; it is summed separately in `summarizeCollectedMoney` and in
  `buildBarTillBridge`.

Square, 1-23 December 2026, for checking by eye: sales 12 496 000, stock bought
8 450 752, bar expenses 597 900, taken 0, in the bar till now 12 633 836
(shown in whole sums).

## Goal and flow

The owner opens Collected, picks a month and sees the bar's sales, stock
bought, expenses and money taken for it, and what is in the bar till now: the
same numbers as Reports, the Dashboard and the bar money details.

## Architecture

- `loadBarSummary` (`usecases/bar.ts`) gains `taken`: the bar collections dated
  in the period. One pure function computes it, reused by
  `buildBarTillBridge`'s `collected` line and equal to
  `summarizeCollectedMoney(...).collected.bar`. A failed read rejects or reads
  as unknown (null), never as 0.
- `loadBarSummary` can skip the till bridge's reads (Collected does not show the
  bridge). Existing callers keep today's behaviour and figures.
- No migration, no write path, no change to any existing figure.

## Page

A card "Bar for {period}" on Collected, right under the held card
(`CollectedNowCard`), built from `StatTile`s like it:

1. Bar sales: `period.sales`, opens the bar money details for the period
2. Stock bought: `period.purchases`, same link
3. Bar expenses: `period.expenses`, opens Reports filtered to bar expenses
4. Taken by the collector: `taken`, opens the page's ledger when not zero;
   when zero while the till holds money, a short note says bar cash is not
   taken by closing a day and is recorded with Collect money
5. In the bar till now: `tillNow`, opens Reports; the tile is hidden when null

Links go through `src/lib/detailLinks.ts` and respect feature access. Bar tone
and icon from the system. The card has its own `useClubQuery`: its failed load
shows its own retry alert and never hides the rest of the page. It reloads with
the page after a collection, undo, expense or move to the reserve. Nothing is
shown for a club with no bar activity in the period and no till.

The held card's Bar tile, the Game Club totals and COL-R48 (bar money never in
a Game Club total) stay as they are. `CollectedSkeleton` takes the new card.
Reuse existing `bar`/`reports` message names; any new text goes into en, ru, uz.

## Tests

- `barSummary`/`bar` use case: `taken` counts only bar collections inside the
  range (first and last day), not expenses, reserve moves or withdrawals.
- `agreement.test.ts`: "Bar money taken in the month" across the use case,
  Collected and the till bridge's line; add Collected's bar sales, expenses and
  purchases. The fixture must have a non-zero bar collection.
- Component tests: the card's figures, zero-taken note, hidden till, failed
  load leaving the page usable, skeleton.

## Module requirements

Keeps every COL requirement. Adds COL-R69 (the bar period card) and COL-R70
(taken comes from the one bar use case) to `docs/modules/collected.md`; check
the IDs are free. Update COL-R02's order and COL-R36's skeleton line.

## Slices

1. All of the above, one slice.

## Risks

- Bar expenses are every expense paid from bar money, as on Reports, including
  what collected bar money or the reserve paid; the tile must not use the
  till's narrower sum.
- The tiles do not add up to the till now (it carries earlier months); the
  label says "now" and the period is in the card's title.
- The working tree holds someone else's edits (`src/proxy.ts`,
  `src/lib/publicSite*`, deleted `.githooks/*` and `scripts/db-migrate.sh`):
  leave them alone and out of the commit.
