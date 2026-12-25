# Dashboard: the bar's two bridges in a dialog

## Goal

Owner, 25 Dec 2026: the game club's money-flow card has a huge empty space, show the bar's lists in a dialog.
The bar card carries two inline lists the game club card has no match for (`BarBridge` above its figures,
`BarTillBridge` under them, `DashboardPage.tsx`). From `2xl` the two cards share a grid row, so the game club card
stretches to the bar's height and the spare height goes to its chart box (`mt-4 flex-1`, `MoneyFlowSankeys.tsx`).

Presentation only: every figure, formula, read and guard stays as it is.

## Placement and flow

- `/dashboard`, bar money-flow card. The card keeps its Sankey and its four figures; both lists leave it.
- The "Bar left for {period}" tile and its "In the bar till now" line open one dialog, "Bar left for {period}".
- The dialog, in order: `BarBridge` ("From profit to money left"), then in the running month `BarTillBridge`
  ("From bar left for {period} to the till now"), both with their "?" and every line's link as today.
- Nothing the two openers opened is lost: the tile's bar money details stays on "Bar left for {period}" in both
  lists (and "View details" in the card's header); the line's Reports link moves to "In the bar till now" in the
  dialog, for a member who may open `/reports`.
- While the till bridge loads: `BarTillBridgeSkeleton` in the dialog. When it is unknown but the till is known:
  one "In the bar till now" row with the figure and the Reports link. A past month: the first list only.

## Slice 1 (the only one)

1. `src/app/(dashboard)/dashboard/BarLeftModal.tsx`: `BarLeftModal` (`Modal`, `size="md"`, footer Close button as in
   `reports/BarTillBreakdownModal.tsx`) around an exported pure `BarLeftView` that a static-markup test can render.
   It takes the lines, period, links, `ownerWithdrawals`, till figure and loading flag as props; it reads and
   computes nothing.
2. `DashboardPage.tsx`: `FlowFigures` items accept `onClick` (the "?" keeps clear of the chevron for it as for
   `href`); the tile and the till line open the dialog; the dialog is mounted beside `ChartDayDetails` at the end of
   the page, not in the card, and closed on a failed load. Keep the guards on `barTillBridge` untouched.
3. `DashboardSkeleton.tsx`: `FlowCardSkeleton` loses its bridge rows and takes one flag for the till line
   (`tillNow`), passed only in the running month by the page; update its comments and tests.
4. Copy: reuse existing messages; no new keys expected (else en, ru and uz together).
5. Tests: `BarLeftModal.test.tsx` (both lists with help and links, past month, loading, fallback row, plain for a
   member without access, uz render); in `e2e/p0.spec.mjs` a case that the tile and the till line each open the
   dialog with both lists and that the card no longer has them inline (run by CI).
6. `docs/modules/dashboard.md`: R04, R31-area link rows for the tile, R43, R50, R51, R52, R54 as affected; IDs stay.

`BarBridge`/`BarTillBridge` are shared with the bar money details page and Reports' till dialog: unchanged there.
`MoneyFlowSankeys` is shared with Financial Analysis: unchanged.

## Risks

- The bar's first tile keeps one more line than the game club's, so in the running month the bar card is about one
  row taller. That is the only height difference left.

## Found in review

A "?" open over the dialog left the page unscrollable after Back: each overlay restored the body's `overflow` it saw
itself. `Modal`, `Drawer` and the date and month pickers now share one counted lock
(`PresentationFoundation/bodyScrollLock.ts`), so every dialog in the app goes through it.
