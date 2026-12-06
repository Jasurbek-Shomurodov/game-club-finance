# Where the money is, by payment method

Owner's ask (6 Dec 2026): on Reports, see at one glance how much each payment
method has with the admin and how much with the collector. Today the two
tiles show only totals, and "Money left by payment method" shows admin and
collected added together, so the split needs a tap into each method.

## Goal and flow

Reports → "Where the money is". Under the figure of "With the admin" and of
"Collected", one muted line per Game Club payment method with its amount.
No new taps, no new page. Example (Algoritm, 6 Dec):

```
WITH THE ADMIN          6 324 101      COLLECTED        3 032 000
Game Club               5 482 100        Cash           1 938 000
  Cash                  1 564 100        Terminal         634 000
  Terminal              3 603 000        Card             295 000
  Card                    265 000        PlayStation      165 000
  PlayStation              50 000
Bar till                  842 001
```

## Placement

Area Money, page Reports, section "Where the money is" (`MoneyWhereabouts`
in `src/app/(dashboard)/reports/PaymentMethodSection.tsx`). The fact joins
the tiles that already own it. Nothing else links to it. "In the reserve"
stays one figure: the reserve is one pot of sums (155), not split by method.

## Architecture

- No new formulas, queries or RPCs. `moneyStillHeldByMethod(...)` and
  `collectedHeldNow(...)` already return each method (`ByCollectedMethod`);
  `ReportsPage.tsx` (`moneyWhereabouts` memo) today keeps only `.total`.
  Keep the per-method records too and pass them down.
- `MoneyWhereabouts` gets two new props: `kassaByMethod` and
  `collectedByMethod` (records of the four `COLLECTED_METHODS`), and
  `methods` (the same `shownPaymentCards` list of `{ method, label, icon }`
  the method tiles use, so only the club's configured methods show, with the
  same labels and icons, in the same order).
- Lines reuse the existing `HoldsLine`. Give it an optional `indent` so
  method lines under "Game Club" sit indented.
- With the admin:
  - bar till known (today): "Game Club" line (kept, REP-R79), then the
    method lines indented, then "Bar till" (kept).
  - bar till unknown / earlier day: the method lines alone (they add up to
    the figure).
- Collected: the method lines.
- A method line shows even when zero (stable layout). A negative amount is
  shown as it is.
- Lines are plain (not tappable): the tile itself is the tap target, as now.

## Data model

None. No migration.

## Design rules

- `StatTile` `detail`, `HoldsLine`, `Money` from PresentationFoundation; no
  new colours, no bespoke buttons.
- Skeleton: the where-the-money tiles get taller. Update the `tall` height
  in `MoneyTilesSkeleton` (`ReportsSkeleton.tsx`) to fit the figure plus up
  to six lines, and its doc comment. Check `ReportsSkeleton.test.tsx`.
- No new copy: method labels come from the existing method tiles. If a
  string does turn out to be needed, add it to en/ru/uz together.
- Check the tiles on a phone width (two to a line): lines must not overflow;
  `HoldsLine` already truncates the label.

## Tests

- `collectedMoney.test.ts` already covers `moneyStillHeldByMethod` per
  method; add a case only if none asserts the per-method values.
- Add a component test for `MoneyWhereabouts` (beside
  `PaymentMethodSection.tsx`): renders each method's admin and collected
  amounts; with a bar till shows Game Club, the methods and Bar till; without
  it shows the methods alone.
- `e2e/p0.spec.mjs` REP-010 reads the Game Club line: keep it passing; adjust
  the selector only if the new lines make it ambiguous.

## Module requirements (`docs/modules/reports.md`)

- Kept: REP-R18, R19, R20, R21, R57, R78, R79 (Game Club and Bar till lines
  and the total stay), R66 (edit: new tall height).
- Added: REP-R81: "With the admin" and "Collected" each list every shown
  Game Club payment method with its amount under the figure
  (`moneyStillHeldByMethod` / `collectedHeldNow` per method, same day as the
  tile); the lines add up to the tile's Game Club figure; the reserve is not
  split. Test: the new component test.

## Slices

1. All of the above in one slice (UI only, one section).

## Risks

- Tile height on phones grows; acceptable, the section is the page's glance.
