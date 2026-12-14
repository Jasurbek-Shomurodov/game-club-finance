# Owner Profit history: entries grouped by category

## Goal and user flow

The owner asked (14 December 2026): inside an open history month on Owner Profit
(`/money-taken`, "Withdrawal history"), the entries are one long flat list (many
"Put into reserve" deposits, investments, shortages). Group them by category.
Each category is one collapsed row with its count and total; tapping it expands
the full list of its entries, exactly as they are shown today.

Flow: tap a month (unchanged, OWN-R44) → the month shows one row per category
that has entries → tap a category → its entries open below it (tap again to
close). Every category starts collapsed. The side filter (OWN-R22) still
narrows the rows and the totals.

## Placement

Same page, same card: `src/app/(dashboard)/money-taken/WithdrawalHistory.tsx`,
inside the month's open panel. No new page, no new link.

## Categories (fixed order) and their totals

Totals come from the same calculation functions the month cards and the month
legend already use. No new sum in the component.

| Category | Rows (`kind`) | Icon / tone | Total per side |
|---|---|---|---|
| `withdrawal` | `withdrawal` | `HandCoins`, `primary` | `withdrawnBySourceForMonth(withdrawals, month)` |
| `reserveWithdrawal` | `reserveWithdrawal` | `PiggyBank`, `reserve` | `reserveWithdrawnForMonth(reserveWithdrawals, month)` (no side; under "All" only, as today) |
| `carryover` | `carryover` | `CalendarArrowUp`, `neutral` | new `carriedOutBySourceForMonth(carryovers, month)` in `src/lib/calculations/ownerProfitSnapshot.ts` (sum of carryovers whose `from_month` is the month, per source), the rows are listed by `from_month` |
| `reserve` | `reserve` (deposits and returns) | `PiggyBank`, `reserve` | `reservedNet(reserveForMonth(reserveEntries, [], month).bySource[side])` (the existing `reservedBySource`) |
| `investment` | `investment` | `Sprout`, `success` | `investedBySourceForMonth(investments, month)` |
| `shortage` | `shortage` | `TriangleAlert`, `danger` | `cashShortageTotalsForMonth(shortages, month)[side].amount` (the existing `shortageBySource`) |

`WithdrawalHistory` needs the carryovers to compute their total: take them from
the carryover `HistoryRow`s it already receives (`rows.filter(kind === 'carryover')`),
so `MoneyTakenPage` needs no new prop.

Game Club and Bar are never added together (OWN-R02): a category row shows one
figure per shown side that has entries in that category (side dot + sr-only side
name under "All", like `sideFigures`), and one figure under a single side.
`reserveWithdrawal` shows its single figure. A reserve total is net (returns
subtract), matching the month card's "Reserved".

## Architecture

- Pure, exported, tested: `groupHistoryRowsByCategory(rows: ListRow[]): Array<{ category; rows }>`
  in `WithdrawalHistory.tsx` (or beside it), keeping row order inside a category
  and the fixed category order; empty categories left out. `historyRowCategory(row)` maps kind → category.
- New pure function `carriedOutBySourceForMonth` in `ownerProfitSnapshot.ts`, unit-tested.
- Component: inside the open month, render categories as a list. Each category
  header is a `TappableSurface` with `expanded`/`controls`, `IconChip`, title
  (`moneyTaken.historyCategories.<category>`), count (`historyEntries`), the
  per-side totals on the right, and a rotating `ChevronDown` in the same 8-wide
  slot as the delete button so amounts keep one right edge. Open state:
  `Record<string, boolean>` keyed `${month}:${category}`, default collapsed.
  The expanded entries are the existing entry `<li>` markup unchanged (extract
  the two entry renderers into small functions; no visual change to an entry),
  indented a little (`bg-gray-50/40` or `sm:pl-4`) so they read as children.
- Nothing else changes: month cards, month header, filter, details modal, delete.

## Copy (en / ru / uz) — new `moneyTaken.historyCategories`

| key | en | ru | uz |
|---|---|---|---|
| withdrawal | Withdrawn | Снято | Yechilgan |
| reserveWithdrawal | Taken from reserve | Взято из резерва | Jamg'armadan olingan |
| carryover | Moved to next month | Перенесено на следующий месяц | Keyingi oyga o'tkazilgan |
| reserve | Reserve | Резерв | Jamg'arma |
| investment | Invested | Инвестиции | Investitsiya |
| shortage | Shortages | Недостачи | Kamomadlar |

Plus `moneyTaken.historyCategoryLabel` for the header's accessible name:
en "{category}: {count, plural, one {# entry} other {# entries}}", ru/uz matching
the `historyEntries` plural shapes.

## Skeletons

Months start collapsed, so the history skeleton block keeps its shape: no change.

## Tests

- `ownerProfitSnapshot.test.ts`: `carriedOutBySourceForMonth` (from-month only, per source, incoming ignored).
- `WithdrawalHistory.test.tsx`: `groupHistoryRowsByCategory` order, counts, empty categories dropped,
  row order kept; existing tests stay green.
- `e2e/p0.spec.mjs` OWN-009: after opening "This month", expand the "Withdrawn" category before
  expecting "From: Collected money".

## Module requirements

`docs/modules/owner-profit.md`: add OWN-R63 (categories, order, totals from the
functions above, collapsed by default, per side never summed, filter applies);
edit OWN-R44 to say an open month lists categories and a category opens its
entries. Keep every other requirement.

## Slices

1. Everything above in one slice (UI + one pure function + copy + tests + module file).
2. **History gets its own tab** (owner asked, 14 Dec 2026: "keep this month's data on Owner Profit,
   history in its own new tab in the navbar"). New route `/money-taken/history` (page.tsx, loading.tsx,
   a page-specific `OwnerProfitHistorySkeleton`), added as the second tab of the `ownerMoney` section in
   `src/lib/navigation.ts` `SECTION_TABS` (label `nav.ownerProfitHistory`: en "History", ru "История",
   uz "Tarix"; the section's single-screen comment updated), with `permissions.ts` (same feature
   `owner_profit`, `featureForPath` must map the new path), `commands.ts` (palette entry) and `e2e/`.
   The page loads what the history needs through the existing `useOwnerProfit`/`loadOwnerProfit`
   use case (no new reads, no new formulas) and renders `WithdrawalHistory` with the same props and
   the same owner-only delete flow (move the delete handlers/confirm into a small shared hook or
   keep them in the new page; one implementation, not two). The month picker does not apply to
   history (it lists every month), so the history page has no month picker.
   Owner Profit (`/money-taken`) drops the history card; every link to `#withdrawal-history`
   (`OwnerMoneyPools` Withdrawn tile OWN-R39, breakdown "unassigned" row OWN-R40, any e2e) goes to
   a new `ownerProfitHistoryHref()` in `src/lib/detailLinks.ts` (`/money-taken/history`). Page
   skeleton `OwnerProfitSkeleton` loses the history block. e2e OWN-009/OWN-010: open the history tab
   before checking month cards/entries. Module file: update Routes, OWN-R01 (page order without the
   history), OWN-R39, OWN-R40, OWN-R51, and note the history requirements (R22, R23, R44, R47, R53,
   R57, R60, R63) now live on the history tab; add OWN-R64 for the tab itself (route, nav tab,
   permissions, no month picker, deletes owner-only).
3. **Trend to History and a layout pass on both pages** (owner asked, 14 Dec 2026: move "Owner
   profit by month" to the history page; redesign both pages so everything is correctly placed,
   aligned and has matching shimmers).
   - `OwnerProfitTrend` (six-month earned vs withdrawn, Game Club / Bar toggle) moves from
     `/money-taken` to the top of `/money-taken/history`, above the history card. Same component,
     same use case and figures; only its home changes. Its "Best month" / month chips keep opening
     what they open today. Owner Profit no longer reads what only the trend needed (if a read is
     only for the trend, it moves with it; no duplicate read).
   - Owner Profit (`/money-taken`) is "this month": header (title, section tabs, month picker);
     pool row (Month profit, Collected money, Reserve) equal heights; then a two-column area from
     `xl`: left column Game Club and Bar cards side by side with equal heights, breakdown table full
     width of the left column, reserve card, shortages, bar write-offs; right column the sticky
     withdrawal form. Every card in a row shares its height and top edge, inner paddings match
     (`Card` defaults), section headings use `SectionHeading`, figures right-aligned in tables, no
     orphan gaps when a card is hidden by role (admins/viewers without the form: the left column
     takes the full width). Phones: one column, Month profit first, form right after the pool row
     (OWN-R01 order kept).
   - History (`/money-taken/history`): header (title, section tabs, no month picker), trend card,
     then the history card (filter chips, month cards row, month sections with categories).
   - Shimmers: `OwnerProfitSkeleton` and `OwnerProfitHistorySkeleton` (route `loading.tsx` and the
     in-page loading states) mirror the new layouts exactly: same sections, card counts, columns,
     the trend's chart footprint on History and not on Owner Profit.
   - Keep every OWN requirement except where this moves the trend; update OWN-R01, the trend's
     requirement(s) and OWN-R51 and OWN-R64 in the module file. Update e2e if a spec looks for the
     trend on `/money-taken`.
4. **Full redesign of Owner Profit** (owner asked, 14 Dec 2026: "Could you do full redesign on owner
   profit?"). Today the same figures repeat: Game Club left/earned appears in the Month profit card,
   the Game Club card, the Collected card and the breakdown table; Bar left appears three times. Goal:
   every figure once, a clear top-down story (how much this month made → where it went → what is
   left to take → where the money physically is → take it), aligned cards, matching shimmers, the
   design language in DESIGN.md (ink on warm cream, colour only with a job, loud numbers, quiet cards).
   Every figure keeps coming from the same use case and calculation functions as today; no new
   formulas, no new reads; nothing on this page is summed across Game Club and Bar beyond what OWN-R02
   already allows.

   New page, top to bottom (`/money-taken`):
   1. **Header:** title, section tabs (Owner Profit / History), month picker, and a primary
      "Withdraw" action (owner only).
   2. **Month summary card** (replaces the Month profit card and the two side cards): one card, two
      equal panels side by side from `md` (stacked on phones), Game Club and Bar, each with: big
      "Left to take" (outside collected money, today's OWN-R10 figure), then a slim flow of
      Earned → Into reserve → Withdrawn → In collected money → Left as rows with right-aligned
      figures (the breakdown table's per-side figures, so the table's side rows are no longer
      repeated), the progress bar, and for Game Club the PlayStation line and an expandable
      "By payment method" list (Cash / Terminal / Card / PlayStation with the same five figures,
      replacing the breakdown table; US dollars and unassigned rows keep their links, OWN-R40). Above
      the panels one quiet line with the approved combined "Left to take in <month>" total and the
      side split (OWN-R61's Month profit figure), shown once. Each panel opens its money details as
      today.
   3. **"Where the money is now"** row: four compact tiles in one row from `lg` (two by two on
      phones): Collected · Game Club, Collected · Bar, Reserve · UZS, Reserve · USD, with their
      "Taken by the owner in <month>" sub-lines, same links and role rules as OWN-R61 (Collected
      tiles only for members who may open /collected, Reserve only for owners). Never summed.
   4. **Withdraw form:** the existing form component, unchanged in behaviour, opened from the
      header action (and a "Withdraw" button in each panel, preselecting that side) in a `Modal`
      (bottom sheet look on phones) instead of a permanent column. One form component, not two.
      Its carry-to-next-month and reserve-date controls stay inside it.
   5. **This month's other moves:** the reserve card ("Put all in" per side), shortages and bar
      write-offs, as three aligned cards (one row of three from `xl`, stacked below), each with its
      own empty state, same behaviour as today.
   - Shimmers: `OwnerProfitSkeleton` and every in-page loading state follow this layout exactly
     (header, summary card with two panels, four tiles, three lower cards); the form's modal has its
     own loading state.
   - Tests and docs: update OWN-R01, R03, R10/R11 placement, R39, R40, R51, R59–R61 placement in
     `docs/modules/owner-profit.md` (behaviour kept, place changed), unit tests of the moved
     pieces, `e2e` OWN-* specs that find the form or cards (open the form with the Withdraw
     action first), and keep every requirement's behaviour.
   - Screenshots before (already at `/private/tmp/claude-501/s/464171532796/scratchpad/shots/owner-*.png`)
     and after, at 390, 1280 and 1440px, light and dark, on the e2e fake Supabase only.
