# Write-offs: requirements

| | |
|---|---|
| Routes | `/write-offs` (no query parameters); server routes `POST /api/stock-write-offs` (Telegram notice) and `POST /api/stock-shortage-charges` (charge a shortage to employees, migration 215) |
| Area and nav | Bar (`system-design.md` §1); tab "Write-offs" of the bar tab row (`useSectionTabs('bar')`) |
| Who | Feature `closing_stock` (`src/lib/permissions.ts`; owner and admin by default). Owner: records, reduces, removes and switches write-offs and corrections, sees value at cost, charges shortages to employees. Admin: records a write-off or correction and adds to one of the same reason, sees units only. A viewer reaches the page only when granted `closing_stock`, and then reads units only |
| Code | `src/app/(dashboard)/write-offs/` (`WriteOffsPage.tsx`, `WriteOffsSkeleton.tsx`, `WriteOffsRouteSkeleton.tsx`, `loading.tsx`, `page.tsx`); shared `src/components/stock-adjustments/StockAdjustmentsLedger.tsx`, `StockWriteOffModal.tsx`, `WriteOffDetailsModal.tsx`, `ShortageChargeSheet.tsx`; `src/app/api/stock-write-offs/route.ts`, `src/app/api/stock-shortage-charges/route.ts`; `src/lib/calculations/shortageCharges.ts`, `src/lib/supabase/shortageCharges.ts`, `src/lib/telegram/shortageChargeNotification.ts`; `src/lib/stockWriteOffs.ts`, `src/lib/stockWriteErrors.ts`, `src/lib/closingStock.ts`, `src/lib/supabase/closingStockQueries.ts`, `src/lib/telegram/stockWriteOffNotification.ts` |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

Lets the staff who find missing, spoiled or extra bar units record them for today without opening the whole count, and shows the owner what the bar lost (or found) over a month, on which days and on which products, and lets the owner charge a shortage to the employees who answer for it (`docs/plans/shortage-charged-to-employee.md`).

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R01 | Page header "Write-offs" with the bar tab row and, for owners and admins, a primary "Write off bar stock" button (disabled while today's day is loading, failed, or has no writable products). | `WriteOffsPage.tsx` | `e2e: STOCK-009` |
| WO-R02 | A member who cannot record (viewer) sees an info alert that the page is read-only and no record button. | `WriteOffsPage.tsx` | gap |
| WO-R03 | Today card: heading "Today, <date>" with an owner hint or a staff hint; a table of today's recorded adjustments sorted by product name: Product, Reason badge, Quantity (`+N` green for a correction, `−N` for a write-off), Cost (owner only; a dash for a correction), Note. | `WriteOffsPage.tsx` | `e2e: STOCK-009` |
| WO-R04 | Month section below: heading "Write-offs and corrections by month" with a month picker, then the shared `StockAdjustmentsLedger`. | `WriteOffsPage.tsx` | `e2e: STOCK-009` |
| WO-R05 | Ledger figures row (MetricCards): Losses total, Shortage, Expired, Corrections, four columns from `lg`. On this page the owner also gets a fifth, "Charged to staff" (five columns from `lg`), shown once charges have loaded and migration 215 is applied (WO-R37); Reports' Write-offs tab shows the same figure read-only (REP-R85). | `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |
| WO-R06 | Ledger charts: a daily chart of corrections (success colour) against losses (danger colour) per day, and a "Top products" list of up to 6 products with loss and added amounts, a split bar and the number of days each product was adjusted. | `StockAdjustmentsLedger.tsx` (`DailyInOutChart`) | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |
| WO-R07 | Ledger table: Product, Date, Reason badge (for the owner a shortage also carries its charge status badge, WO-R36, and, once charged, "Charged to <names>" under it, each person once in the order charged; the same on Reports' Write-offs tab, read-only), Quantity (signed), Value at cost (owner only), Note; newest date first, then product name; on phones the rows are cards. | `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R08 | Today's rows come from today's closing-stock day (`loadClosingStockDay` + `buildEditableClosingStockRows`), tracked and writable products only, and list a row when `rowStockAdjustment` finds an adjustment. The kind is parsed from `adjustment_reason`: `shortage`, `expired`, `correction`, else `other`. | `WriteOffsPage.tsx`, `rowStockAdjustment` | `src/lib/stockWriteOffs.test.ts` |
| WO-R09 | Today's cost = quantity × the row's cost price (the saved count's cost when saved). Corrections show no cost. | `WriteOffsPage.tsx` | gap |
| WO-R10 | Ledger totals come from `summarizeStockAdjustments` over the month's `daily_stock_counts` with a non-zero `adjustment_quantity`: negative adjustments are losses grouped shortage / expired / other; positive ones are corrections; value = units × the saved count's `cost_price`. | `src/lib/stockWriteOffs.ts` | `src/lib/stockWriteOffs.test.ts` |
| WO-R11 | Losses total includes free-text ("other") removals at cost, although bar profit charges only shortage and expired (`stock_write_off_quantity`). No card shows "other" alone; it appears as a reason chip when present. | `summarizeStockAdjustments` | `src/lib/stockWriteOffs.test.ts` (grouping); UI gap |
| WO-R12 | The owner reads money everywhere in the ledger (cards, chart, top products) with units as the helper; everyone else reads units only. | `StockAdjustmentsLedger.tsx` `showCost` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx`, `e2e: STOCK-009` |
| WO-R13 | Chart days are oldest first (`byDay`); top products are ordered by the money they moved (`byProduct`). | `summarizeStockAdjustments` | `src/lib/stockWriteOffs.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R14 | Today is the club business date (`useBusinessToday(businessDayStartHour)`); recording on this page always uses that date. Past days are corrected on Closing Stock. | `WriteOffsPage.tsx` | `e2e: STOCK-009` |
| WO-R15 | The month picker defaults to the business month, cannot go past it, resets on club switch and when the business month rolls over (`useBusinessPeriod`), and is not written to the URL. The ledger reads `monthRange(month)`. | `WriteOffsPage.tsx` | gap |
| WO-R16 | Tapping Shortage, Expired or Corrections toggles that reason filter (selected state shown); Losses total clears both the reason and the product filter. Reason chips (All with the entry count, plus each reason with units) filter the table; they hide while loading or when the month is empty. For the owner on this page a "Not charged · N" chip lists the shortage rows with units no live charge has taken (partly charged ones included); it shows only while there are some, and a selected "Not charged" with none left falls back to All. | `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` (Not charged chip); rest gap |
| WO-R17 | Tapping a top product toggles a product filter (`aria-pressed`); the filtered product shows as a removable chip beside the reason chips. Filters narrow the table only. | `StockAdjustmentsLedger.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R18 | The record button opens `StockWriteOffModal` with today's tracked writable rows: product select (units left shown), reason Shortage / Expired / Correction, quantity stepper capped at units left (not for a correction), note up to 200 characters (an auto-growing `Textarea`), and the list of today's recorded adjustments. Picking a product that already has one starts from it. | `StockWriteOffModal.tsx` | `e2e: STOCK-009` |
| WO-R19 | Owners may reduce, remove (trash button per recorded item) or switch a recorded adjustment; others may only record or add to the same reason (`isWriteOffAddition`): the reason control is locked, a reduction disables the save with a message, and an older free-text adjustment cannot be picked. | `StockWriteOffModal.tsx`, `src/lib/stockWriteOffs.ts` | `e2e: STOCK-009`, `src/lib/stockWriteOffs.test.ts` |
| WO-R20 | Save first checks the loaded row (`applyStockWriteOff`: exceeds stock, positive free-text adjustment), then calls `record_stock_write_off` with `stockWriteOffRpcArgs(clubId, today, input)`: one product, the day's total units (0 removes), the note. The database applies it to the saved count and keeps the saved sold quantity, so sales saved elsewhere since load are kept. | `handleSave` | `e2e: STOCK-009`, `src/lib/supabase/writeOffsMigration.test.ts`, `src/lib/stockWriteOffs.test.ts` |
| WO-R21 | A refused save reloads today's rows silently and shows the mapped error (`classifyStockWriteError`): exceeds stock with the available count, has another adjustment, permission, admin past date, adjustment owner-only, future date, product unavailable, later count invalid, invalid, or a generic failure. | `saveErrorMessage` | `src/lib/stockWriteErrors.test.ts` |
| WO-R22 | A successful save toasts "Write-off saved" or "Write-off removed", calls `announceActivity(clubId)`, reloads today, and bumps the ledger's `refreshKey` so the month picks the change up. | `handleSave` | `e2e: STOCK-009` (toast) |
| WO-R23 | When the change records, changes or removes a write-off (not a correction alone), the page posts `{clubId, date, productId}` to `/api/stock-write-offs` (`shouldNotifyStockAdjustment`, `notifyStockWriteOff`); failures are ignored. | `handleSave`, `src/lib/stockWriteOffs.ts` | `src/lib/stockWriteOffs.test.ts` |
| WO-R24 | `POST /api/stock-write-offs` requires a signed-in user (401), valid UUIDs and an ISO date (400), and an owner or admin membership with `closing_stock` (403). It reads the saved count back (404 when none, 500 on a read error), skips corrections (`notified: false`; activity notices report them), and after the response sends a Russian notice built by `buildStockWriteOffNotice` (product, reason, units, cost, note, who) to the club group via `sendClubNotice`. A save announces once: the page reads the product's saved adjustment just before saving (`readSavedStockAdjustment`) and sends it as `before`; when the saved units, reason and `adjustment_recorded_at` are unchanged (the same write-off saved again, or already saved from another tab) the route answers `notified: false` and sends nothing; without `before` (the read failed) it announces as before (qa 2026-12-12). | `src/app/api/stock-write-offs/route.ts`, `src/lib/stockWriteOffs.ts` | `src/app/api/stock-write-offs/route.test.ts`, `src/lib/stockWriteOffs.test.ts`, `src/lib/telegram/stockWriteOffNotification.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R25 | Tapping a today row opens `WriteOffDetailsModal` (reason badge, product, cost for owners or units for others, date, quantity, unit cost for owners, note) with a button to `closingStockHref(today)`. | `WriteOffsPage.tsx`, `WriteOffDetailsModal.tsx` | gap |
| WO-R26 | Tapping a ledger row opens the same modal for that entry with a button to `closingStockHref(entry.date)`. For the owner on this page a shortage row's modal also shows its charge status, who it is charged to (each name opens `employeeSalaryHref`, with the amount, units and price basis), a "found later" note when later corrections of the same product exist (`unitsFoundLater`; nothing is undone by itself), "Charge to employee" for the row's units still to charge, and "Charge all shortages of the day (N)" when the day has more than one row to charge. | `StockAdjustmentsLedger.tsx`, `WriteOffDetailsModal.tsx` | gap |
| WO-R27 | Cards and top products filter in place (WO-R16, WO-R17); they do not navigate. | `StockAdjustmentsLedger.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R28 | Owners and admins record (`canRecord`); the database (`save_closing_stock_counts` via `record_stock_write_off`, migration 164) refuses an admin reduction, removal or switch and any viewer write, whatever the browser sends. | `WriteOffsPage.tsx`, migrations 164, 188 | `e2e: STOCK-009`, `src/lib/supabase/writeOffsMigration.test.ts` |
| WO-R29 | Cost columns, value at cost and loss amounts are owner-only on this page and in the ledger. So is everything about charging shortages to staff: the status badges, the Not charged chip, the charge actions, the Charged to staff figure and the charge details in the modal (the ledger only reads charges with `chargeToday` and `showCost`; `get_stock_shortage_charges` and the charge tables refuse anyone but the owner). Reports' Write-offs tab passes no `chargeToday`, so it shows none of it. | `WriteOffsPage.tsx`, `StockAdjustmentsLedger.tsx`, migration 215 | `e2e: STOCK-009`, `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |
| WO-R30 | Every read is scoped to `selectedClubId` (today's day load, the ledger's `.eq('club_id', clubId)` read with `fetchAllRows`), and the RPC is club-scoped; RLS is the boundary. | `WriteOffsPage.tsx`, `StockAdjustmentsLedger.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R31 | Route `loading.tsx` renders `WriteOffsRouteSkeleton`, which reads the member's role from the club context and draws `WriteOffsSkeleton` (today card with a table, the month heading with picker, the figure shimmers, chart and product list side by side, the ledger table): 5 figures in five columns from `lg` for an owner (and before a club is known), 4 in four columns for admins and viewers. In-page loading uses `TableSkeleton`, metric `loading` (the owner's fifth card keeps its place while charges load), `InOutChartSkeleton` and row shimmers. | `WriteOffsRouteSkeleton.tsx`, `WriteOffsSkeleton.tsx`, `StockAdjustmentsLedger.tsx` | `src/app/(dashboard)/write-offs/WriteOffsSkeleton.test.tsx`, `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` (ledger loading) |
| WO-R32 | Today's load failure replaces the today card with `LoadErrorAlert` and Retry; a ledger failure replaces the ledger with its own `LoadErrorAlert`. | `WriteOffsPage.tsx`, `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |
| WO-R33 | Empty states: nothing recorded today; a month with no adjustments (chart, top products and table); a filter with no match. | `WriteOffsPage.tsx`, `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx` |
| WO-R34 | Money uses `Money`/`formatCurrency` (no currency in table cells), units use `formatNumber` with "pcs", unit cost uses `formatUnitCurrency`, dates use `formatDateOnly`/`formatDateShort` in the app locale; copy from `writeOffs` (charging: `writeOffs.charge`), `closingStock` and `reports` messages in en/ru/uz. | `WriteOffsPage.tsx`, `StockAdjustmentsLedger.tsx`, `WriteOffDetailsModal.tsx`, `ShortageChargeSheet.tsx` | gap |

### Shortages charged to employees (migration 215)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| WO-R35 | The owner charges shortages from the ledger: "Charge to employee" in the ledger heading charges every shortage row with units left in the current filter. Above 1 000 such rows (`SHORTAGE_CHARGE_MAX_LINES`, the route's limit too) the button is disabled and a note says to narrow the list with a reason, product or Not charged filter; the row modal charges one row or the whole day (WO-R26). It opens `ShortageChargeSheet`: a summary (units, products, days) and the five largest lines with "and N more" (a hundred lines save in one call, not a long list); a price switch, sale price preselected on every charge, each option with its total (`shortageChargeTotal` over the saved counts' `sale_price`/`cost_price`); the club's active employees who joined by today (`fetchShortageChargePeople`), each a checkbox with their "did not come" days on the written-off days, those who came on every one of those days listed first, then the rest, each group by name; choosing people splits the charge equally (`splitShares`, whole UZS, remainder to the first) and every share is editable, with "Split equally" to reset; "Charged to staff" and "Left as the club's loss" (`unassignedShortageAmount`); an optional comment up to 200 characters. Save is disabled with no person, an empty share, shares above the total or a share too small to cover a thousandth of a unit on every line (`allocateShortageChargeUnits`). | `StockAdjustmentsLedger.tsx`, `ShortageChargeSheet.tsx`, `src/lib/calculations/shortageCharges.ts` | `src/lib/calculations/shortageCharges.test.ts`, `e2e: STOCK-009` |
| WO-R36 | A shortage row's status reads Not charged, Partly charged or Charged (`shortageChargeStatus` of its units against the live charges' units from `get_stock_shortage_charges`), in grey, yellow and green. Before migration 215 the read answers "unsupported" and the ledger shows no status, chip, action or figure. | `StockAdjustmentsLedger.tsx`, `src/lib/supabase/shortageCharges.ts` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx`, `src/lib/calculations/shortageCharges.test.ts` |
| WO-R37 | "Charged to staff" (owner only) = the live charges' money on the period's rows; its helper "Recovered X" shares each charge's recovered money (`recoveredByCharge`, repayments oldest debt first) over its rows like its amount (`shortageChargePartsTotals`). Tapping it toggles the Not charged filter (Shortage when nothing is left to charge). | `StockAdjustmentsLedger.tsx` | `src/components/stock-adjustments/StockAdjustmentsLedger.test.tsx`, `src/lib/calculations/shortageCharges.test.ts` |
| WO-R38 | Save posts to `POST /api/stock-shortage-charges` with one request id per payload (a retry of the same save is answered with the first); a second tap while a save is on its way sends nothing. The route requires a signed-in user (401), a valid body (400: UUIDs, sale or cost, 1 to 1 000 lines each once with positive units, 1 to 50 people each once with whole positive shares, comment up to 200), and an owner membership (403); it calls `charge_stock_shortage` and maps its refusals to stable codes (`shortageChargeErrorCode`: not a shortage, overcharged, shares too large, share too small, employee not active, employee not found, request conflict, migration required) shown translated in the sheet. A saved charge toasts "Charged to N employees", calls `announceActivity` and reloads the charges. | `src/app/api/stock-shortage-charges/route.ts`, `ShortageChargeSheet.tsx` | `src/app/api/stock-shortage-charges/route.test.ts` |
| WO-R39 | After the response, each person newly charged gets one Russian notice in the club's staff group (with the branch label), or the club group when there is no staff group: `📦 Недостача бара на сотрудника · <branch>: <name>`, `💰 Сумма: N UZS (по цене продажи / по себестоимости)`, `🧾 units · products · days`, `📉 Должен за недостачи: N UZS` (bar shortages still owed, `outstandingDebtSplit`; never loans, which the staff must not see), `✍️ who: comment`. The message is remembered on the salary entry so deleting the charge on Salaries replies to it. A retried request id posts nothing; a Telegram failure never fails the save. | `src/app/api/stock-shortage-charges/route.ts`, `src/lib/telegram/shortageChargeNotification.ts` | `src/app/api/stock-shortage-charges/route.test.ts`, `src/lib/telegram/shortageChargeNotification.test.ts` |
| WO-R40 | A charged shortage cannot be reduced below its charged units (the `shortage_charged` guard, migration 215); deleting the charge on Salaries frees its units. | migration 215 | `src/lib/supabase/shortageChargesMigration.test.ts`, `e2e: STOCK-009` |

## Links into this page

- Bar tab row (`/write-offs`), the command palette page entry "Write-offs". No other page links here with parameters; the Closing Stock write-off cost tile opens Reports, not this page. A shortage charge's salary entry opens that day's write-offs on Reports' Write-offs tab (`writeOffsDayHref`), not this page, since this page has no date parameter; that tab shows the charge status and names read-only (REP-R85). Owner Profit's "Shortages charged to staff" tiles open this page (`writeOffsHref`, OWN-R58).

## Test coverage gaps

1. WO-R24: closed 2026-12-13 by `src/app/api/stock-write-offs/route.test.ts` (auth, membership, correction skip, read-back, no second notice).
2. WO-R16 / WO-R17 / WO-R27: no test of the card, chip and top-product filters. Add cases to `StockAdjustmentsLedger.test.tsx`.
3. WO-R25 / WO-R26: no test that a row opens the details modal with the right Closing Stock link. Add a component test.
4. WO-R15: month picker default, max and reset are untested. Add a component test with a fixed business date.
5. WO-R11: Losses total counts free-text removals that bar profit does not charge; add a test that pins the intended rule (and decide whether it is intended).
6. WO-R02, WO-R09, WO-R30, WO-R34: viewer read-only banner, today cost, scoping and formatting. Add a viewer e2e granted `closing_stock`, and a scoping assertion in `AUTH-002`.
