# Collected money: requirements

| | |
|---|---|
| Routes | `/collected` with optional `?from&to`. Also reached from `/reports?view=collected` (redirect) |
| Area and nav | Money. A page of the Reports section: tab "Collected" in `SECTION_TABS.reports`; sidebar "Reports" stays current |
| Who | The `reports` feature opens it (`/collected` is in its paths). Collect money: `collection` feature or owner. Pay an expense: (owner or `collection`) and `expenses`. Move to reserve and undo a collection: owner only. Viewers see figures and lists only |
| Code | `src/app/(dashboard)/collected/` (`page.tsx`, `loading.tsx`, `CollectedPage.tsx`, `CollectedNowCard.tsx`, `CollectedTab.tsx` incl. `MoveToReserveModal`, `CollectedGlance.tsx`, `CollectedSkeleton.tsx`); `../reports/CollectMoneyForm.tsx`, `../reports/ReportsTabs.tsx`; `src/components/expenses/ExpenseModal.tsx`; `src/lib/calculations/collectedMoney.ts`, `src/lib/calculations/pageGlance.ts`; `src/lib/supabase/moneyCollections.ts`; `src/app/api/money-collections/route.ts`, `src/app/api/expenses/route.ts`; `src/lib/activityNotices.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

How much money the collector has taken from the admin and still holds, where
the collected money went (paid out, into the reserve), and the way to move it
on, over a picked period.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R01 | Header: title "Collected money", the Reports section tabs with "Collected" active, the "Collect money" button (collector or owner) and the period picker. | `CollectedPage.tsx` | `e2e: NAV-001`, `e2e: REP-010` |
| COL-R02 | Top to bottom: the held card, four period metric cards, the split bar, the glance (chart and method donut), the collectors card, then the list card (`#collected-list`). | `CollectedPage.tsx`, `CollectedTab.tsx` | `CollectedNowCard.test.tsx`, `CollectedTab.test.tsx` |
| COL-R03 | The held card shows a "In total" tile and one tile per method: the club's enabled methods (PlayStation not by default) plus any method with a non-zero amount. | `CollectedNowCard.tsx`, `CollectedPage.tsx` (`nowMethods`) | `CollectedNowCard.test.tsx` |
| COL-R04 | The split bar ("paid out / moved to the reserve / still held") shows only when the period collected more than zero. | `CollectedTab.tsx` | `CollectedTab.test.tsx` |
| COL-R05 | The glance shows a day-by-day chart (taken in against paid out or moved, `collectedFlowByDay` of the period's moves) beside a donut of collected money by method; hidden when nothing was collected. | `CollectedGlance.tsx`, `src/lib/calculations/pageGlance.ts` | `pageGlance.test.ts` |
| COL-R06 | The collectors card lists each collector (`summarizeByCollector`, largest first) with total, count, share and last date and a share bar; the heading says the number of collections, the average and the last date. Shown only when the period has collections. | `CollectedTab.tsx` | `CollectedTab.test.tsx`, `collectedMoneyLedger.test.ts` |
| COL-R07 | The list card has two views, "Collections ({n})" and "Ledger ({n})", each a table with one column per shown method and a totals footer. | `CollectedTab.tsx` | `CollectedTab.test.tsx` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R08 | Held card = `collectedHeldNow(moves, heldOn)`, where `heldOn` is today when the period reaches today, else the period's last day; it counts moves from the 1st of that day's month (collected money resets monthly). The same function and figure as Reports' "Collected" tile. | `CollectedPage.tsx`, `src/lib/calculations/collectedMoney.ts` | `CollectedNowCard.test.tsx`, `collectedMoney.test.ts`, `e2e: REP-010` |
| COL-R09 | Held card title and description: "With the collector now" with today's date, or "With the collector on {date}" with the hint to pick a period that reaches today. | `CollectedPage.tsx` | `e2e: REP-010` |
| COL-R10 | Period summary = `summarizeCollectedMoneyThrough(moves, range)`: collected, paid from collected and moved to the reserve count only moves dated within the period; `held` is the balance at the end of its last day. | `collectedMoney.ts` | `collectedMoney.test.ts`, `CollectedTab.test.tsx` |
| COL-R11 | Metric cards: "Collected" (total and by method), "Paid from collected", "Moved to reserve" (reserve accent), "Still held" (`summary.held`, warning tone when > 0; helper by method or an explanation). | `CollectedTab.tsx` | `CollectedTab.test.tsx` |
| COL-R12 | The split bar's "still held" part is what the period's own moves left (`summarizeCollectedMoney(collectedMovesWithin(...)).held`), so its parts add up to what the period collected; the "Still held" card keeps the end balance. | `CollectedTab.tsx` | `CollectedTab.test.tsx` |
| COL-R13 | The ledger (`buildCollectedLedgerWithin`) lists only moves dated within the period, newest first, signed (collect +, expense and reserve −), each with "held after", a running balance counted from every fetched move and restarting each month. | `collectedMoney.ts` | `collectedMoneyLedger.test.ts`, `CollectedTab.test.tsx` |
| COL-R14 | Footers: unfiltered collections show "Total"; the ledger shows "Net change" and, unfiltered, the held-after total = `summary.held.total`; filtered lists show "{n} shown" totals (`sumCollectedRows`) and no held-after. | `CollectedTab.tsx` | gap |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R15 | Default period: this business month, first to last day (`getDashboardRange('month', businessToday)`). A valid `?from&to` wins (swapped if reversed; malformed ignored). Reports and its tabs open this page on their own period (`collectedHref(range)`). | `CollectedPage.tsx` (`requestedRange`) | `e2e: REP-010`, `e2e: NAV-001` |
| COL-R16 | The range resets on a club switch and follows a business-day rollover while showing the previous default (`useBusinessPeriod`). The range is not written back to the URL. | `src/lib/useBusinessPeriod.ts` | gap |
| COL-R17 | Moves are fetched from the 1st of the period's first month through its end (`get_collected_money_moves`), so the running balance is right; the lists, cards and chart show only the period's own days. | `CollectedPage.tsx` (`load`) | `CollectedTab.test.tsx` |
| COL-R18 | Search matches the person's name, the comment and (in the ledger) the kind label. | `CollectedTab.tsx` | gap |
| COL-R19 | A collector in the collectors card filters both lists to them (a second tap clears); a "Clear {name}" button shows while the filter is on. | `CollectedTab.tsx` | gap |
| COL-R20 | Ledger kind chips: All, Collected, Paid, To reserve, each with its count. | `CollectedTab.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R21 | Collect money opens the shared `CollectMoneyModal` (prefilled and capped by the till on the date, via `POST /api/money-collections` → `collect_money`, idempotent request id, Telegram "money collected" notice); toast and silent reload. | `../reports/CollectMoneyForm.tsx`, `src/app/api/money-collections/route.ts` | `e2e: REP-010`, `src/app/api/money-collections/route.test.ts` |
| COL-R22 | "Pay an expense" opens `ExpenseModal` titled "Pay an expense from collected money" with `defaultFromCollected`; `POST /api/expenses` with `fromCollected: true`; the database refuses more than collected money holds (`COLLECTED_INSUFFICIENT`); Telegram expense notice. | `CollectedPage.tsx`, `src/app/api/expenses/route.ts` | `e2e: REP-010` |
| COL-R23 | "Move to reserve" opens `MoveToReserveModal`: method (only methods holding money), amount prefilled and capped at what that method holds, date ≤ business today. Calls the `move_collected_to_reserve` RPC with a new id per submit; refusals: more than held ("toReserveTooMuch", list reloaded), not enough profit (`reserve_exceeds_available`), generic error. | `CollectedTab.tsx` (`MoveToReserveModal`), `CollectedPage.tsx`, `src/lib/supabase/moneyCollections.ts` | `src/lib/supabase/moneyCollections.test.ts` / gap (UI) |
| COL-R24 | "Pay an expense" and "Move to reserve" are disabled while loading, after a failed load, when the period does not reach today, or when nothing is held. | `CollectedPage.tsx` (`nothingHeld`) | `e2e: REP-010` |
| COL-R25 | Owner undoes a collection (trash on a collection row or a collect ledger row) after a confirm naming amount and date; `delete_money_collection` RPC; money already spent refuses with "undoSpent". | `CollectedPage.tsx`, `CollectedTab.tsx` | `src/lib/supabase/moneyCollections.test.ts` / gap (UI) |
| COL-R26 | After a move to the reserve or an undo, `announceActivity(clubId)` asks the server to send the club's pending activity notices (Telegram, migration 183); a toast confirms and the page reloads silently. | `CollectedPage.tsx`, `src/lib/activityNotices.ts` | gap |
| COL-R27 | Export writes both lists as filtered on screen, one sheet each, the open view first and empty sheets left out; file named `collected_<first>_<last>` from the dates shown. Disabled while loading or when the open view is empty. | `CollectedTab.tsx` (`exportLists`) | gap |
| COL-R45 | A one-tap collect from a Reports income entry (REP-R52) is an ordinary collection here: one per method, dated the entry's day, under the request id `entry-collect:<entry>:<method>` (or `…:<current part>` for a remainder, `entryCollectIds`), at most what the till can give from that day on, saved by `collect_money` through `POST /api/money-collections` with `parts`, listed, counted, undone and notified like any other. | `src/app/api/money-collections/route.ts`, `../reports/ReportsPage.tsx` | `src/app/api/money-collections/route.test.ts`, `e2e: REP-011` |
| COL-R46 | Reopening a day on Reports (REP-R76) gives that day's Game Club collections (cash, terminal, card, PlayStation) back to the till: every one dated that day is undone as in COL-R25 (`delete_money_collection`, one per request id), except one whose money already paid an expense or went into the reserve, or whose undo fails; those stay collected and are named to the owner. Bar collections (201) stay collected, as does a collection that also holds bar cash. Each one given back is announced like any undo (the "Сбор денег отменён" activity notice, sent at once by the Reports page through `announceActivity`), and leaves this page's lists and held figures on the next load. | `src/app/api/collections/route.ts`, `src/lib/calculations/dayReopen.ts` | `src/app/api/collections/route.test.ts`, `src/lib/calculations/dayReopen.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R28 | A held-card tile with a non-zero amount opens the ledger view, clears filters and scrolls to the list; a zero tile is plain. | `CollectedNowCard.tsx`, `CollectedPage.tsx` (`ledgerRequest`) | `CollectedNowCard.test.tsx` |
| COL-R29 | "Collected" card opens the collections list; "Paid from collected" and "Moved to reserve" open the ledger narrowed to that kind (a second tap shows every kind, selected state shown); "Still held" opens the full ledger. Cards with nothing behind them are plain. | `CollectedTab.tsx` (`showList`) | gap |
| COL-R30 | Every section tab opens on this page's period (`reportsTabHref`): Reports with `?from&to`, Day on its last day, Month on its month. | `../reports/ReportsTabs.tsx`, `src/lib/detailLinks.ts` | `src/lib/detailLinks.test.ts` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R31 | Without the `reports` feature the page shows only an "access denied" info alert and loads nothing. | `CollectedPage.tsx` | `src/lib/permissions.test.ts` / gap (UI) |
| COL-R32 | Every read and write passes `selectedClubId`; RPCs and RLS enforce access (`move_collected_to_reserve` and `delete_money_collection` are owner-only in the database). | `CollectedPage.tsx`, `src/lib/supabase/moneyCollections.ts` | `src/lib/supabase/moneyCollectionsMigration.test.ts` |
| COL-R33 | A club switch closes the collect, expense and move dialogs and clears errors; a confirm or move that resolves after a switch does not update the new club's page. | `CollectedPage.tsx` | gap |
| COL-R34 | Undo buttons appear only for owners; collectors and viewers see the lists without them. | `CollectedTab.tsx` | `CollectedTab.test.tsx` |
| COL-R35 | "Move to reserve" is shown only to an owner; "Pay an expense" only to an owner or collector who also has `expenses`. | `CollectedPage.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| COL-R36 | Route `loading.tsx` and the Suspense fallback draw `CollectedSkeleton`: held card (heading with buttons, four tiles), four metric cards, split bar, glance pair, table. In-page: tile skeletons, metric loaders, split and glance skeletons, `TableSkeleton`. | `CollectedSkeleton.tsx`, `loading.tsx`, `page.tsx` | `CollectedNowCard.test.tsx`, `CollectedTab.test.tsx`, `src/app/(dashboard)/loadingSkeletons.test.tsx` |
| COL-R37 | A failed load shows `LoadErrorAlert` with Retry and no figures (unknown, not zero). | `CollectedPage.tsx` | gap |
| COL-R38 | Empty lists say "nothing collected" (`collectedEmpty`), or "no matches" (`noMatches`) when a filter is on; the collectors card and glance are hidden. | `CollectedTab.tsx` | `CollectedTab.test.tsx` |
| COL-R39 | Action errors show as a danger `InlineAlert` on the page (undo) or in the move dialog. | `CollectedPage.tsx`, `CollectedTab.tsx` | gap |
| COL-R40 | Money in sums via `Money` / `formatCurrency` with thousands separators; ledger changes signed (+ green, − red); dates via `formatDateOnly`, saved-at via `formatDateTime`; amount inputs via `formatCurrencyInput` / `parseCurrencyInput`. | `CollectedTab.tsx` | gap |
| COL-R41 | Tables become cards on a phone (`DataTable mobileCards`). | `CollectedTab.tsx` | gap |
| COL-R42 | Kind badges: Collected success, Paid danger, To reserve purple; held amounts in the warning tone. | `CollectedTab.tsx`, `CollectedNowCard.tsx` | gap |
| COL-R43 | Before migration 169 (`get_collected_money_moves` missing or malformed) the moves parse to none rather than failing (`parseCollectedMoneyMoves`). | `collectedMoney.ts` | `collectedMoney.test.ts` |
| COL-R44 | The old `/reports?view=collected` address redirects here with its range. | `../reports/page.tsx` | `e2e: REP-010` |

## Links into this page

- Reports "Where the money is" → "Collected" tile: `collectedHref(range)`.
- Reports Entry details "Collected on this day" → `collectedHref({ from: date, to: date })` (REP-R75).
- Reports section tab "Collected" from Reports, Day and Month: `reportsTabHref('/collected', range)`.
- `/reports?view=collected` (old links and bookmarks).
- Command palette entry `/collected` ("collected", "collector", "handover").

## Test coverage gaps

1. COL-R23, COL-R25, COL-R26: move to the reserve and undo through the UI, including the over-limit and no-profit refusals and the activity notice. e2e as owner: move part of the held cash, then undo a collection whose money was not spent, and one whose money was.
2. COL-R35, COL-R31: action visibility per role (viewer, collector without `expenses`, admin). e2e with feature access set.
3. COL-R33: a club switch with a dialog open. Component test.
4. COL-R29, COL-R19, COL-R20, COL-R18: metric cards open the right list and kind, collector filter, kind chips, search. Component test of `CollectedTab`.
5. COL-R14, COL-R27: filtered footers and the export match the screen. Component test of the footer plus a unit test of `exportLists` rows.
6. COL-R37, COL-R39: load error and action error states. Component test with a failing query.
7. COL-R16: club switch resets the range. Unit test of `useBusinessPeriod` (no test file exists).
8. COL-R40, COL-R41, COL-R42: formatting, phone cards, tones. Add `/collected` to `e2e: UI-002`.
