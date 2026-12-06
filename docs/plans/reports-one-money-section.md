# Reports: one money section

Owner's ask (6 Dec 2026): now that "Where the money is" lists each payment
method under "With the admin" and "Collected" (REP-R81,
`docs/plans/whereabouts-by-method.md`), the "Money left by payment method"
section only repeats the two added together. Remove it. Keep what lived only
there: a method's breakdown dialog and the Dollars tile.

## Goal and flow

Reports closeout, top to bottom: four summary cards, "Where the money is",
the chart pair, the closeout table. No "Money left by payment method" card.

In "Where the money is":
- Tapping a method line (Cash, Terminal, Card, PlayStation) under
  "With the admin" or under "Collected" opens that method's existing
  breakdown dialog (`MethodDaysModal`, unchanged, the period's figures).
- Tapping the head of the tile (its label and figure) does what the whole
  tile does today: "With the admin" toggles the closeout to Open days,
  "Collected" opens the Collected page.
- "Game Club" and "Bar till" lines stay plain (nothing new behind them).
- When the club has dollars (`usd !== 0 || usdChange !== 0`), a "Dollars"
  tile joins the row after the others, same figure, second line and tap as
  today's Dollars tile (narrows the closeout to method `usd`); its note
  (`usdHeldNote`) sits under the tiles.

## Placement

Area Money, page Reports, section "Where the money is"
(`src/app/(dashboard)/reports/PaymentMethodSection.tsx`). One home for where
money is; the method breakdown is opened from the method's own line.

## Architecture

- No new formulas, queries, RPCs or migration. `paymentCardData`,
  `shownPaymentCards`, `usdHeld`, `MethodDaysModal` and its state in
  `ReportsPage.tsx` stay; only what opens them moves.
- `PaymentMethodTiles` is deleted with its section; remove its use in
  `ReportsPage.tsx` and the now-unused `moneyLeftByPaymentMethod` /
  `moneyLeftDescription` messages from en/ru/uz (check nothing else uses
  them; `usd`, `usdPeriodChange`, `usdHeldNote` stay in use).
- `MoneyWhereabouts` gets `onSelectMethod(method)`, and the dollars props
  (`usd`, `usdChange`, `usdLabel`, `usdChangeLabel`, `usdNote`,
  `onSelectUsd`).
- A button cannot hold buttons, so the two tiles with method lines can no
  longer be one `StatTile` with `onClick`/`href`. Build them from
  PresentationFoundation pieces, in `PaymentMethodSection.tsx`: a soft
  container with the same look as `StatTile variant="soft"`, whose head
  (icon, label, helper, figure, chevron) is one `TappableSurface`
  (`onClick` / `href`, `selected` state as now) and whose method lines are
  each a `TappableSurface` row (icon, name, amount, small chevron, at least
  a 36px tall hit area, `aria-label` naming the method and the place). Use
  `TappableSurface` / `tappableClassName` from `Tappable.tsx`; no
  hand-written `<button>`, no `onClick` on a `div`, no new hover effect.
  If a small shared piece is cleaner in PresentationFoundation (e.g. a
  `StatTile` variant with a separate `rows` slot), put it there with a line
  in its README.
- The reserve tile and the dollars tile stay plain `StatTile`s.
- Grid: `moneyTilesGridClassName(count)` with count 2 to 4 (reserve hidden
  for non-owners, dollars when present).

## Design rules

- Tones as today (admin: `toneForAmount(total, 'primary')`, collected
  success, dollars success/danger).
- Method rows: muted text like today's lines, amount right-aligned,
  tabular numbers; method rows under "Game Club" indented as today.
- Skeletons: `ReportsSkeleton` loses the method-tiles card
  (`MoneyTilesCardSkeleton count={4}`); the whereabouts tall height fits the
  new rows (they are taller than the old lines: re-measure, update the
  `tall` class and comment); in-page loading in `MoneyWhereabouts` the same.
  Update `ReportsSkeleton.test.tsx`.
- Phone width: tiles two to a line; names truncate, amounts never wrap.

## Tests

- `PaymentMethodSection.test.tsx`: method rows are buttons that call
  `onSelectMethod` with the method, from both tiles; the head still fires
  `onKassaClick` / links to `collectedHref`; Game Club and Bar lines are not
  buttons; the Dollars tile shows only with dollars and calls `onSelectUsd`.
- `e2e/`: grep for anything that taps a method tile, the "Money left by
  payment method" heading or the USD tile, and move it to the new targets;
  REP-010's "With the admin" / "Collected" taps must keep working (the head
  keeps the accessible name it has today or the spec is updated with it).

## Module requirements (`docs/modules/reports.md`)

- Changed: REP-R02 (order without the method section), REP-R03 (wording:
  "the method lines"), REP-R15 (marked removed: tiles gone; the method's
  `left` is still shown inside its breakdown, REP-R22), REP-R16 (the shown
  methods now feed the whereabouts lines), REP-R17 (Dollars tile lives in
  "Where the money is"), REP-R57 (head of the tile is the tap target),
  REP-R58 (a method line opens `MethodDaysModal`; dollars tile unchanged),
  REP-R66 (skeleton shape), REP-R81 (lines are tappable).
- Kept: REP-R18..R22, R78, R79, and everything else.
- IDs are never reused; a removed requirement stays in the file marked
  removed with the date and "owner's choice, 6 Dec 2026".

## Slices

1. Everything above (one section, UI only).

## Risks

- The breakdown dialog shows the period's figures while the lines show the
  balance on the whereabouts day; for the default month-to-date period they
  are the same span. The dialog already names the period.
