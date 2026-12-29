# Write-offs ledger: layout polish

Owner's ask, 29 Dec 2026, with a desktop screenshot of `/write-offs`: "improve this UI".
Layout only. No figure, formula, filter, link, permission or query changes.

## Goal and placement

Same page, same sections, same order. The shared `StockAdjustmentsLedger` changes, so Reports'
Write-offs tab gets the same layout. Three problems in the screenshot:

1. By day: the bars stand beside their date, not over it (an empty Corrections series keeps its
   half of the slot), they are thin when the month has two days, and the card is empty under the
   chart because it stretches to the product list beside it.
2. Products adjusted most: every row says "on 1 day", which tells nothing.
3. All adjustments: the reason, the charge status and "Charged to A, B" stack in one narrow
   column, so each row is about 130px tall, while a Note column of dashes takes a third of the width.

## Slice 1 (the only one)

### Chart (`src/components/charts/DailyInOutChart.tsx`)

- A series that is zero in every row of `data` (all rows, not the zoomed ones, so nothing jumps
  while panning) gives up its half of the slot when the other series has values: the bars stand
  over their label. Both zero: as now. Its legend pill stays, with total 0. This holds for every
  page that uses the chart.
- Few bars are wider: a `maxBarSize` prop, default 18 as now. The ledger passes 40 when it has at
  most 8 days, else leaves the default.
- A `fill` prop: `height` becomes the least height and the plot grows with its card. Give the plot
  a definite height for `ResponsiveContainer` (an absolutely placed inner box in a `flex-1`
  wrapper with `minHeight`), and make it shrink back when the window narrows. Not in full screen,
  which keeps its own sizing. Only the ledger passes it.

### Products adjusted most (`StockAdjustmentsLedger.tsx`)

- The line under the bar: for the owner the signed units (`−42 pcs`, `+3 pcs`, both when both),
  then the days only when more than one ("on 3 days"), joined by " · ". Everyone else already
  reads units as the figure, so they get the days line only when more than one, and no empty line.

### All adjustments (`StockAdjustmentsLedger.tsx`)

- Columns: Product, Date, Reason, Charged to staff, Quantity, Value at cost, Note.
- Reason holds the reason badge alone.
- "Charged to staff" (header `charge.statusLabel`) is a column of its own, there only when the
  owner's charge data shows (use the same condition as the figure, `showChargedFigure`, so the
  column does not pop in after loading). A shortage row: the status badge, then the names in muted
  text on the same line, wrapping under the badge only where the column is narrow. Other rows:
  an empty cell (nothing, not a dash), which phones leave out.
- The names no longer need "Charged to": the header says it. Delete `charge.chargedToNames` from
  the three locales if nothing else uses it.
- Note is there only when some adjustment of the period (`summary.entries`, not the filtered rows)
  has a note; a row without one is an empty cell, not a dash. Today's table on `WriteOffsPage.tsx`
  follows the same rule over its own rows.
- The target is one line per row at desktop width. Set column widths so Product and Charged to
  staff share the free room and Quantity and Value at cost keep theirs. No sideways page scroll at
  375px; at 1024px the table may scroll inside its card, as today, but keep `minWidth` as small as works.
- Reason chips carry their entry count like All and Not charged do ("Shortage · 41"). Count
  entries, not units.

### Skeletons

- `TopProductsSkeleton`, `WriteOffsSkeleton`, `ReportsSkeleton` and the in-page loading states follow
  the new shape: column counts per role, six product rows, and a chart placeholder that fills its card
  like the chart does.

### Tests and docs, same commit

- `StockAdjustmentsLedger.test.tsx`: charged names in their own column and no column for others; no
  Note column without notes, one with; no "on 1 day"; "on 2 days" and signed units; chip counts.
- `DailyInOutChart.test.tsx`: one bar series drawn when the other is all zero, two when both have values.
- `e2e/p0.spec.mjs` STOCK-009 looks for "Charged to E2E Dilshod" on Reports: update it to the new text.
- `docs/modules/bar-write-offs.md`: WO-R03, WO-R06, WO-R07, WO-R16, WO-R31 (and the "Verified
  against" row stays). `docs/modules/reports.md`: REP-R85 and REP-R66 where they describe the changed
  parts. IDs stay.

## Risks

- `DailyInOutChart` is used on Reports, Collected, Salaries, Owner Profit and money details. Their
  only change is the centred bars when one series is all zero.
