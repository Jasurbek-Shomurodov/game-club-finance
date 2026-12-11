# Owner Profit: requirements

| | |
|---|---|
| Routes | `/money-taken` (no query parameters; the `#withdrawal-history` hash scrolls to the history) |
| Area and nav | Owner area (`system-design.md` §1). Sidebar and bottom bar item "Owner Profit" (`navigation.ts` `ownerMoney` section, one screen, no tab row) |
| Who | Feature `owner_profit` (`permissions.ts`): owners always, admins and viewers by role default. Owners see and do everything; admins and viewers see the headline, trend, breakdown and history read-only |
| Code | `src/app/(dashboard)/money-taken/` (`MoneyTakenPage.tsx`, `WithdrawalHistory.tsx`, `CashShortagesSection.tsx`, `ReserveSection.tsx`, `BarWriteOffsSection.tsx`, `OwnerProfitTrend.tsx`, `OwnerProfitSkeleton.tsx`), `src/components/cash-shortages/CashShortageForm.tsx`, `src/app/api/cash-shortages/route.ts`, `src/lib/supabase/ownerMoney.ts` (`fetchOwnerMoney`), `src/lib/supabase/cashShortages.ts`, `src/lib/supabase/shortageCharges.ts`, `src/lib/calculations/{ownerProfitSnapshot,ownerReserve,availableMoney,cashShortages,shortageCharges,moneyExchanges,pageGlance}.ts`, `src/lib/stockWriteOffs.ts`, `src/lib/withdrawalInput.ts`, `src/lib/ownerReserveRequests.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

How much owner profit is left to take this month on each side, what was
already withdrawn, set aside in the reserve or lost, and where the owner
records a withdrawal, a carryover, a reserve deposit or a cash shortage.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R01 | Page order: header with the month picker; the "left to take" headline card (total, Earned and Withdrawn tiles, side split bar, Game Club and Bar cards); the six-month trend card; then the withdrawal form (first on phones; from `xl` a sticky right column capped at the viewport height that scrolls on its own) beside the breakdown table, reserve card, shortages card, bar write-offs card and withdrawal history. | `MoneyTakenPage.tsx` | gap |
| OWN-R02 | The game club and the bar are never added together, except the owner-approved headline (left to take, earned, withdrawn of both sides) and the history month total. Each side card, the breakdown, shortages and the trend show one side at a time. | `MoneyTakenPage.tsx`, `WithdrawalHistory.tsx` | `src/app/(dashboard)/money-taken/WithdrawalHistory.test.tsx` |
| OWN-R03 | The trend card is hidden when the six months have no earned or withdrawn figure. | `OwnerProfitTrend.tsx` | gap |
| OWN-R04 | The withdrawal form, reserve card, shortages card and write-offs card render only for owners. | `MoneyTakenPage.tsx` | gap |
| OWN-R05 | Each side card shows, in this order: amount left, a split bar (withdrawn, into reserve, left), then Earned, Withdrawn with its share of earned, and only when non-zero: Into reserve, Actually lost (shortages), Bar write-offs (bar card only), Carried. | `MoneyTakenPage.tsx` | gap |
| OWN-R06 | The Game Club card holds a PlayStation strip (withdrawable, "withdrawn of earned") when PlayStation earned, withdrew or has money left; it never adds to the total. | `MoneyTakenPage.tsx` | gap |
| OWN-R07 | The breakdown table rows: Game Club, then each Game Club payment method nested, an "unassigned method" row when withdrawals without a method exist, a US dollars row when the month moved or holds dollars, then Bar. Columns: earned before withdrawals, carried (only if the month has carryovers), into reserve (only if the month has reserve moves), withdrawn, remaining. | `MoneyTakenPage.tsx` | `e2e: OWN-006`, `e2e: OWN-008` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R08 | All balances come from one `fetchOwnerMoney` read (bundle RPC `get_owner_money_bundle`, falling back to `get_owner_profit_snapshot_with_methods` and separate reads), with `applyOwnerProfitCarryovers` then `applyOwnerReserve` applied per month and exchanges added to method balances by `withExchangesByMonth`. | `src/lib/supabase/ownerMoney.ts` | `src/lib/supabase/ownerMoney.test.ts` |
| OWN-R09 | Side earned/withdrawn/available are `balancesByMonth[month].gameClub|bar` (`availableMoney.ts`): earned is cash-based (collections + debt payments - expenses; bar sales - qualifying stock purchases - bar expenses), available = earned + carried in - carried out - reserved - withdrawn. Reserve purchases are added back to earned. | `availableMoney.ts`, `ownerReserve.ts` (`applyOwnerReserve`) | `src/lib/calculations/availableMoney.test.ts`, `src/lib/calculations/ownerReserve.test.ts` |
| OWN-R10 | Headline "left to take" is `ownerLeftToTake`: each side counted from zero, with the Game Club part limited to what its methods can give (`availableForPaymentMethod`) when methods are supported; it equals what "All" lets the owner take. Its split bar and percentages use `leftToTake.shares`. | `ownerProfitSnapshot.ts` | `src/lib/calculations/ownerProfitSnapshot.test.ts` |
| OWN-R11 | Headline Earned and Withdrawn are the plain sums of the two sides' earned and withdrawn; Withdrawn shows its share of earned (`withdrawnShare`, capped at 100%). | `MoneyTakenPage.tsx` | gap |
| OWN-R12 | Method rows come from `gameClubWithdrawalsByMethod` (method left for the month incl. exchanges, carryovers and reserve, minus method withdrawals); withdrawals without a method go to the unassigned row, never guessed. | `ownerProfitSnapshot.ts` | `src/lib/calculations/ownerProfitSnapshot.test.ts` |
| OWN-R13 | The US dollars row: earned = UZS moved into dollars in the month (`dollarsForMonth`) + reserve dollar spending, reserved = net reserve flow of `usd`, withdrawn always 0, a purple reserve badge "$N in the reserve" (`heldUsd`) under the label, and a dash instead of 0 in any money cell of this row. Dollars are never withdrawable and never converted at a current rate. | `moneyExchanges.ts`, `ownerReserve.ts` | `e2e: OWN-006`, `qa: OWN-006`, `src/lib/calculations/moneyExchanges.test.ts` |
| OWN-R14 | "Into reserve" per side and per method is `reservedNet(reserveForMonth(...))` (deposits minus returns of that month). | `ownerReserve.ts` | `e2e: OWN-008`, `src/lib/calculations/ownerReserve.test.ts` |
| OWN-R15 | "Carried" per side is `carryoversForMonth`: + money carried in from the previous month, − money carried on to the next. | `ownerProfitSnapshot.ts` | `src/lib/calculations/ownerProfitSnapshot.test.ts` |
| OWN-R16 | Side "Actually lost" is `cashShortageTotalsForMonth(summarizeCashShortages(...))[side].lost` (amount - live recovery fines). Shortages are already ordinary `shortage` expenses, so they are never subtracted again. | `cashShortages.ts` | `e2e: OWN-007`, `src/lib/calculations/cashShortages.test.ts` |
| OWN-R17 | Bar write-offs figure is `summarizeStockWriteOffs` of the month's negative `adjustment_quantity` stock counts, excluding reason kind `other`; cost only, already inside bar cost, shown as the month's loss. Shortages charged to staff (OWN-R58) never lower it: the loss at cost stays whole and the charge line sits beside it. | `MoneyTakenPage.tsx`, `src/lib/stockWriteOffs.ts` | `src/lib/stockWriteOffs.test.ts`, `src/app/(dashboard)/money-taken/BarWriteOffsSection.test.tsx` |
| OWN-R58 | When some of the month's bar shortages were charged to staff (migration 215), the write-offs card adds a row "Shortages charged to staff" with three tiles: Charged (the live charges' money on the month's shortage rows), Recovered (each charge's share of its employee's live repayments through the business today, matched to their loans and charges oldest first, `recoveredByCharge`, spread over the charge's rows like its amount) and Still lost (the month's shortage write-off cost − recovered, never below 0), from `monthShortageChargeTotals` over `fetchShortageChargeLedger`. Display only: nothing is taken off owner money again (the write-off cost is already in bar cost; a repayment from salary already lowers salary cash). Each tile opens `/write-offs` (`writeOffsHref`) for the current business month, and for a past month that month's write-offs on Reports (`reportsHref(monthRange(month), { view: 'writeOffs' })`, the same charges read-only, REP-R85), since Write-offs opens on the current month. No row when nothing was charged, the month has no write-offs, before 215 (the read answers unsupported) or when the charges cannot be read (`barWriteOffChargeRow`); the card and its loss at cost still show (OWN-R52). Owner only; the card waits for the charges to load. | `BarWriteOffsSection.tsx` (`barWriteOffChargeRow`), `MoneyTakenPage.tsx`, `src/lib/calculations/shortageCharges.ts`, `src/lib/supabase/shortageCharges.ts` | `src/app/(dashboard)/money-taken/BarWriteOffsSection.test.tsx`, `src/lib/calculations/shortageCharges.test.ts`, `e2e: STOCK-009` |
| OWN-R18 | Trend: one side at a time (Game Club default, Bar switch), six months ending at the selected month (`recentYearMonths`, `monthlyPairs`), earned vs withdrawn bars; stats: earned this month (with change vs previous month only for a finished month, `changeRatio`), 6-month earned with average over months that have data, 6-month withdrawn with share of earned, best month. | `OwnerProfitTrend.tsx`, `pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R19 | One month picker drives the whole page; default is the club's business month (`useBusinessToday`), max is that month. No URL parameter is read or written. | `MoneyTakenPage.tsx` | gap |
| OWN-R20 | On business-day rollover the default month moves forward; a month the user picked is kept (`useBusinessRollover`). A club switch resets the form to the current business month. | `MoneyTakenPage.tsx` | gap |
| OWN-R21 | Trend month chips select that month for the whole page. | `OwnerProfitTrend.tsx` | gap |
| OWN-R22 | History filter chips All / Game Club / Bar (shown when there is history) narrow the entries and the month cards; invested and reserved stay per side under All. | `WithdrawalHistory.tsx` | `src/app/(dashboard)/money-taken/WithdrawalHistory.test.tsx` |
| OWN-R23 | History month cards row: this month and last month always, then every month with history (withdrawals, carryovers, investments, reserve entries or shortages, OWN-R57), newest first; each shows withdrawn, invested (`investedBySourceForMonth`, `investments` expenses) and reserved. Month sections start collapsed. | `WithdrawalHistory.tsx`, `ownerProfitSnapshot.ts` | `src/app/(dashboard)/money-taken/WithdrawalHistory.test.tsx` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R24 | Withdrawal form: Source (All, Game Club, Bar; default Game Club), Payment method (Game Club only, when methods are supported), Amount, required note (3 words, `useEntryNoteGuard`), "Take all" fills the withdrawable amount. | `MoneyTakenPage.tsx` | `qa: OWN-001` |
| OWN-R25 | Withdrawable limit: per method `availableForPaymentMethod(method left, Game Club available)`; All with methods = `allSourcesWithdrawable` (methods + bar, dollars and unassigned excluded); otherwise the side's positive available, or both sides' positive balances for All. The limit is the whole sums that can be given, rounded down (`wholeSumLimit`; bar money can hold a fraction from weighted-average stock costs and the database refuses anything above it), and the source and method hints, the method picker, the PlayStation card, "All", the clamp, the check and the withdraw / carry / reserve buttons all use that one figure. Typed amounts are clamped to the limit (`clampWithdrawalInput`); a value above it shows "exceeds available" and disables Save. | `MoneyTakenPage.tsx`, `src/lib/withdrawalInput.ts` | `src/lib/withdrawalInput.test.ts`, `qa: OWN-003` |
| OWN-R26 | The method picker shows each method's withdrawable amount, disables methods with nothing, hides switched-off methods unless they still hold money (PlayStation always listed), and auto-selects the first method with money. | `MoneyTakenPage.tsx` | `e2e: OWN-006` |
| OWN-R27 | Save calls one RPC: `withdraw_owner_game_club_money_by_method` (Game Club with a method), `withdraw_owner_money_all_by_method` (All with methods: Game Club by method first, then Bar) or `withdraw_owner_money_for_month` (otherwise), with `p_period_month = YYYY-MM-01`. Never direct inserts. | `MoneyTakenPage.tsx` | `qa: OWN-001` |
| OWN-R28 | Withdrawal errors: note too short reopens the note guard; 23514 shows "exceeds available"; a missing RPC shows the matching migration-required message; anything else a save error. Every outcome reloads balances silently. | `MoneyTakenPage.tsx` | gap |
| OWN-R29 | "Carry to <next month>" (when carryovers are supported) needs one source (not All) and, for Game Club, a method; it confirms, then calls `carry_owner_profit_to_next_month` with the method. It does not run the note check. | `MoneyTakenPage.tsx` | `src/lib/supabase/ownerProfitCarryovers.test.ts` |
| OWN-R30 | "Put <amount> into reserve" (when the reserve is supported) needs one source and a method for Game Club, plus a deposit date picker limited to the selected month and not after the business today (default today, or the month's last day for a past month); it posts one deposit to `/api/reserve`. | `MoneyTakenPage.tsx`, `src/lib/ownerReserveRequests.ts` | `e2e: OWN-008` |
| OWN-R31 | Reserve card "Put all in · <amount>" per side moves everything left of the selected month into the reserve after a confirm: Bar as one part, Game Club split per method (`planGameClubDepositAll`), sent together; a partial refusal names what went in and what did not. | `ReserveSection.tsx`, `MoneyTakenPage.tsx` | `e2e: OWN-008` |
| OWN-R32 | Delete a withdrawal (owner, after confirm) deletes the `owner_withdrawals` row scoped by `club_id`; zero affected rows (RLS) is shown as an error. Delete a carryover calls `delete_owner_profit_carryover`; 23514 says the next month already used it. | `MoneyTakenPage.tsx`, `WithdrawalHistory.tsx` | gap |
| OWN-R33 | Shortages card "Shortage" button opens `CashShortageModal`: month (max business month), side, method (enabled UZS methods, plus PlayStation for Game Club), amount capped at the month's limit (`cash_shortage_limits`, in whole sums rounded down), reason (stolen, short handover, unknown), optional responsible employee (non-hidden), optional "take back from salary now" ≤ amount, required note. Dated at the limit's date; refused when every day of the month is closed. | `CashShortageForm.tsx` | `e2e: OWN-007` |
| OWN-R34 | A shortage saves through `POST /api/cash-shortages` → RPC `record_cash_shortage` (owner, business date, method and recovery checked atomically; retried id saved once). It writes one `shortage` expense, so cash, profit and limits drop by it. | `src/app/api/cash-shortages/route.ts` | `e2e: OWN-007`, `src/app/api/cash-shortages/route.test.ts` |
| OWN-R35 | "Take back from salary" on a shortage row (when `recoverableAmount` > 0) opens a modal prefilled with what is still lost and calls `recover_cash_shortage` with a request id; it never edits the shortage. | `MoneyTakenPage.tsx`, `src/lib/supabase/cashShortages.ts` | `src/lib/supabase/cashShortages.test.ts` |
| OWN-R36 | Deleting a shortage confirms first and calls `delete_cash_shortage`; a shortage with recoveries is refused in the page (`has_recoveries`). | `MoneyTakenPage.tsx` | `src/lib/supabase/cashShortages.test.ts` |
| OWN-R37 | Every mutation is single-flight (`mutationPending`) and dropped if the club or business day changed while it ran or while its confirm was open. | `MoneyTakenPage.tsx` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R38 | Each side card opens its money details for the selected month (`moneyDetailsHref(side, monthRange(month))`). | `MoneyTakenPage.tsx` | gap |
| OWN-R39 | Headline Withdrawn tile opens `#withdrawal-history`; headline Earned stays plain. | `MoneyTakenPage.tsx` | gap |
| OWN-R40 | Breakdown rows: Game Club and method rows open Game Club money details for the month; Bar opens Bar money details; US dollars opens `reportsHref(month, { category: 'exchange' })`; unassigned opens `/money-taken#withdrawal-history`. | `MoneyTakenPage.tsx` | gap |
| OWN-R41 | Reserve card: UZS account tile opens `reserveHistoryHref()` (`/reserve?view=history`), USD account tile opens `reserveHref()` (`/reserve`), "Charts and history" opens `/reserve`. | `ReserveSection.tsx` | `e2e: OWN-008`, `e2e: RES-001` |
| OWN-R42 | A shortage row opens its details modal; inside, "Open the day" opens `reportsHref(dayRange(date))` and the employee opens `employeeSalaryHref(id)` (the name on the row links there too). | `CashShortagesSection.tsx` | gap |
| OWN-R43 | Write-offs "See all" opens `reportsHref(monthRange(month), { view: 'writeOffs' })`; the charge tiles (OWN-R58) open `/write-offs` for the current business month and the same Reports link for a past month. | `BarWriteOffsSection.tsx` | `src/app/(dashboard)/money-taken/BarWriteOffsSection.test.tsx` |
| OWN-R44 | A history month card with entries expands that month and scrolls to it; a month without entries is plain. An entry opens its details modal (profit month, moved to, taken from, made on, changed on, comment). | `WithdrawalHistory.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R45 | Every read and write names the selected `club_id`; RLS and the RPCs are the boundary. A non-owner who reaches a mutation sees "owner only" and nothing is sent. | `MoneyTakenPage.tsx` | `e2e: AUTH-002` |
| OWN-R46 | Shortages, write-offs and shortage charges are read only for owners (shortages and charges are owner-only by RLS); other roles never request them. | `MoneyTakenPage.tsx` | gap |
| OWN-R47 | History delete buttons and the details modal's Delete are owner-only. | `WithdrawalHistory.tsx` | gap |

### Telegram and side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R48 | A saved withdrawal, carryover, carryover delete, withdrawal delete, recovery or shortage delete calls `announceActivity(clubId)` (activity audit notice to the club, 183). | `MoneyTakenPage.tsx` | gap |
| OWN-R49 | A new shortage is posted once, after the response, to the club's owners-only Telegram group (`ownerChatId`), never to the club group; a retried id posts nothing; with no owners group nothing is sent. | `src/app/api/cash-shortages/route.ts` | `src/app/api/cash-shortages/route.test.ts` |
| OWN-R50 | Reserve deposits from this page go through `/api/reserve`, which posts one club-group notice per request (see `reserve.md`). Owner money bot moves (collected/reserve marks) arrive here only as reserve entries and collections in the same ledgers; the page has no bot controls. | `src/lib/ownerReserveRequests.ts` | `src/app/api/reserve/route.test.ts` |
| OWN-R55 | An owner's Game Club deposit can put in a method's whole month left even after a collector took it: `deposit_owner_profit_to_reserve` (198) takes what the till can give on the deposit date from the till and the rest from collected money, both or neither; it refuses only when the till and collected money together hold less on that day (`day_balance`). More than the month left is still refused as `exceeds_available`. An admin's one-tap deposit stays till-only. | `src/lib/supabase/ownerReserve.ts`, `migrations/198_reserve_deposit_from_till_and_collected.sql` | `src/lib/supabase/reserveDepositFromCollectedMigration.test.ts`, `src/lib/supabase/ownerReserve.test.ts` |
| OWN-R56 | An owner's Bar deposit works the same way once the bar's cash was collected (COL-R49): `deposit_bar_profit_to_reserve` (201) takes what the bar till can give on the deposit date (whole sums) from the till with the request id, and the rest from collected bar money (`move_collected_to_reserve`, an id derived from the request id, or the request id itself when the till gives nothing), both or neither; a retry is stored once and the same id for another amount is refused (`request_reused`). More than the bar's month bucket is still refused as `exceeds_available`. Whatever neither holds still comes out of the bar till unchecked, as before 201. Not an owner, or before 201: the till-only RPC. | `src/lib/supabase/ownerReserve.ts`, `migrations/201_bar_money_collections.sql` | `src/lib/supabase/barMoneyCollectionsMigration.test.ts`, `src/lib/supabase/ownerReserve.test.ts` |
| OWN-R57 | History month groups also list that month's `investments` expenses (by date, per side), reserve deposits and returns (by profit month, a return shown with a minus) and, for the owner, cash shortages (by date, with method, reason and comment), so every month the month cards count has its entries, under the same side filter. For the owner (shortages loaded) the month cards and month legend also show each side's shortage total (`cashShortageTotalsForMonth`). These rows are read-only here: an investment opens `reportsHref(day, { category: 'expense:investments', source })`, a shortage `reportsHref(day, { category: 'expense:shortage', source })`, a reserve entry `reserveHistoryHref()`; no delete button or details modal. | `WithdrawalHistory.tsx` (`linkedHistoryRows`) | `src/app/(dashboard)/money-taken/WithdrawalHistory.test.tsx` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| OWN-R51 | Route loading shows `OwnerProfitSkeleton` (headline, two side cards, trend, form, five table blocks); in-page loading keeps the layout with skeletons for each figure, the trend, the form, the table, the reserve card, shortages and write-offs. | `loading.tsx`, `OwnerProfitSkeleton.tsx`, `MoneyTakenPage.tsx` | gap |
| OWN-R52 | A failed owner-money load shows only the retry alert (balances are unknown, not zero) and disables every mutation. A failed shortages or write-offs read shows its own retry alert in place of that card. A failed shortage-charge read only leaves the write-offs card's charge row out (OWN-R58); the card and its loss at cost stay. | `MoneyTakenPage.tsx` | gap |
| OWN-R53 | Empty states: no history, no history for the chosen side, no shortages this month, no write-offs this month. | `WithdrawalHistory.tsx`, `CashShortagesSection.tsx`, `BarWriteOffsSection.tsx` | `e2e: OWN-007` |
| OWN-R54 | Money uses `formatCurrency` with the UZS unit and tone by sign (`toneForAmount`); inputs use `CurrencyInput` / `formatCurrencyInput` / `parseCurrencyInput`; dollars use `formatDollars`; months use `formatYearMonth`; dates and times use `formatDateOnly` / `formatDateTime` in the app language. | `MoneyTakenPage.tsx` | gap |

## Links into this page

- Sidebar and bottom bar item "Owner Profit"; command palette page `/money-taken`.
- `ownerProfitHref()` and `cashShortagesHref()` (`detailLinks.ts`): money check `repeated_shortage` in Financial analysis, for the owner and the current business month only (`moneyCheckHref`).
- Financial analysis Overall tab owner-profit card (`OverallAnalysis.tsx`, `/money-taken`).
- Edit history entries for withdrawals and carryovers (`entryHistory.ts`).
- Assistant links (`ownerProfitHref`).
- Daily Cash's "record shortage" button opens the same shortage form (`CashShortageForm`), not this page.

## Test coverage gaps

1. OWN-R27, OWN-R25: no e2e records a withdrawal. Add `e2e: OWN-009` that withdraws by method, checks one RPC call, the method row and the headline drop, and that a value above the limit is clamped.
2. OWN-R32, OWN-R47: withdrawal and carryover delete. Add an e2e that deletes a withdrawal as owner and checks an admin sees no delete button.
3. OWN-R45, OWN-R46, OWN-R04: role view. Extend `AUTH-003` to open Owner Profit as a viewer: no form, no reserve, shortages or write-offs card, no delete.
4. OWN-R29: carryover through the UI. Add an e2e that carries cash to next month and checks both months' Carried column.
5. OWN-R10, OWN-R11: headline totals. Add a component test of `MoneyTakenPage` headline with fixture balances.
6. OWN-R38 to OWN-R44: tap targets. Add one e2e that taps each side card, breakdown row and write-offs link and checks the URL.
7. OWN-R35, OWN-R36: recovery and shortage delete through the page. Extend `OWN-007`.
8. OWN-R19 to OWN-R21: month picker, rollover and trend chips. Add a component test with a mocked business day.
9. OWN-R48: activity notices. Unit test that each handler calls `announceActivity` on success only.
10. OWN-R51 to OWN-R54: skeleton shape, error-only view and formatting. Covered by visual review only.
