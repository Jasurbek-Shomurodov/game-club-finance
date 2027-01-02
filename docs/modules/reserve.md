# Reserve: requirements

| | |
|---|---|
| Routes | `/reserve` (overview), `/reserve?view=history` (history tab) |
| Area and nav | Owner area (`system-design.md` §1). Its own sidebar item (`RESERVE_PATH`, `navigation.ts`), outside any section; no tab row |
| Who | Owners only: `featureForPath('/reserve')` is the owner-only `team` feature, so admins and viewers cannot open it even with `owner_profit` or `reserve_deposit` |
| Code | `src/app/(dashboard)/reserve/` (`ReservePage.tsx`, `ReserveExplorer.tsx`, `ReserveHistoryList.tsx`, `ReserveReturnModal.tsx`, `ReserveExchangeModal.tsx`, `ReserveSkeleton.tsx`), `src/components/owner-reserve/ReserveDepositModal.tsx`, `src/components/expenses/ExpenseModal.tsx`, `src/app/api/reserve/route.ts`, `src/app/api/reserve/exchange/route.ts`, `src/lib/ownerReserveRequests.ts`, `src/lib/useReserve.ts` (`useReserve`), `src/lib/usecases/reserve.ts` (`loadReserve`), `src/lib/repositories/reserve.ts` (`fetchReserveLedgers`), `src/lib/calculations/{reserveView,ownerReserve,reserveExplorer,moneyExchanges,insights}.ts`, `src/components/charts/BalanceFlowChart.tsx`; `src/lib/repositories/entryLookups.ts` (the lookups of `/api/reserve` and `/api/reserve/exchange` around their writes) |
| Verified against | Commit `4ed28ef`, `2026-11-30`; salary lock (RES-R23, migration 212), `2026-12-08`; owner withdrawals (RES-R42, migration 218), `2026-12-12` |

## Purpose

How much owner profit is set aside in the club (in sums and in dollars),
how it moved over time and what it paid for, with putting money in,
returning it to a month, paying from it and exchanging sums and dollars.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R01 | Header "Reserve" with three actions: Put in, Pay from reserve, Return to profit; under it an Overview / History · N switch (N = all activity rows). | `ReservePage.tsx` | `e2e: OWN-008`, `e2e: RES-002` |
| RES-R02 | Overview: "In the reserve now" region with two account cards (UZS account, USD account), then a card with Buy dollars, Sell dollars, "N exchanges", three tiles (Put in, Returned to profit, Paid from reserve) and a split bar (spent, returned, still held); then "Over time" with one period control over two charts: "Reserve over time" (explorer) and "What the reserve paid for" (donut). | `ReservePage.tsx` | `e2e: OWN-008`, `e2e: RES-007` |
| RES-R03 | History: kind filter (All plus each kind present: Put in, Returned, Paid, Exchanged), shown when more than one kind exists or a narrowing is set; a narrowing chip (dates and/or category) with a clear button; the list grouped by day. | `ReservePage.tsx`, `ReserveHistoryList.tsx` | `e2e: RES-003`, `e2e: RES-007` |
| RES-R04 | Two accounts, not sides: the reserve is one pot of sums and one of dollars whatever side or method the money came from; the source side and method appear only in an entry's details. | `ReservePage.tsx`, `ReserveHistoryList.tsx` | `e2e: OWN-008` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R05 | Data comes from `useReserve` (`loadReserve`: the reserve repository's `fetchReserveLedgers`, i.e. reserve entries, reserve-paid expenses, exchanges, dollar expenses and the owner's reserve withdrawals, then `buildReserveView`) for the selected club, only when the user is the owner. Any failed read, a purchase or dollar-expense read included, fails the load and shows the page's load error with Retry (RES-R38) instead of a partial figure, as on the Dashboard, Owner Profit and Telegram (decision D5, 14 Dec 2026). A club with no reserve rows reads as empty and shows zero; a database without a part (before 124, 136 or 218) is not a failed read. | `ReservePage.tsx`, `src/lib/useReserve.ts`, `src/lib/usecases/reserve.ts`, `src/lib/repositories/reserve.ts` | `src/lib/repositories/reserve.test.ts`, `src/lib/usecases/reserve.test.ts`, `src/lib/useReserve.test.ts`, `src/lib/usecases/agreement.test.ts` (D5) |
| RES-R06 | UZS account = `reserveSumsHeld(reserveBalances(...))` (`buildReserveView(...).sumsHeld`): deposits - returns - purchases on both sides, without the sums value of the dollars. The same figure as the Dashboard card, Owner Profit's Reserve card, the assistant, Telegram and Reports. | `ownerReserve.ts`, `reserveView.ts` | `src/lib/calculations/ownerReserve.test.ts`, `src/lib/calculations/reserveView.test.ts`, `src/lib/usecases/agreement.test.ts` |
| RES-R07 | USD account = `dollarsForMonth(exchangeRows, currentMonth, dollarExpenses).heldUsd` (`buildReserveView(...).dollarsHeld`; bought - sold - spent, all time). Helper lines: "bought for" = the reserve's `usd` bucket (`balances.game_club.byMethod.usd`), average price and last rate with its date and "worth at last rate" (`reserveDollarRates`); worth is shown only as a hint, never as a balance. | `ReservePage.tsx`, `moneyExchanges.ts`, `ownerReserve.ts`, `reserveView.ts` | `src/lib/calculations/ownerReserve.test.ts`, `src/lib/calculations/moneyExchanges.test.ts`, `src/lib/calculations/reserveView.test.ts` |
| RES-R08 | Put in, Returned and Paid tiles are all-time `reserveFlowTotals(reserveActivity(...))`; exchanges inside the reserve move nothing in or out. The split bar is `reserveFlowSplit` (never below zero). | `ownerReserve.ts` | `e2e: RES-001`, `e2e: RES-002`, `src/lib/calculations/ownerReserve.test.ts` |
| RES-R09 | Explorer series is `reserveExplorerSeries(activity, businessToday, period)`: daily buckets up to 31 days, Monday weeks up to 183, months beyond; opening balance carried in; never below zero; activity dated after today counts on today. The readout shows held (now or at bucket end), put in and taken out for the period or the selected bucket, plus the period change. | `reserveExplorer.ts`, `ReserveExplorer.tsx` | `src/lib/calculations/reserveExplorer.test.ts`, `e2e: RES-007` |
| RES-R10 | Donut is `reserveSpendingByCategory(reserveActivityInPeriod(...))` ranked by `rankShares`; the tail folds into "Other"; total is the period's spent. | `ReservePage.tsx` | `src/lib/calculations/ownerReserve.test.ts`, `e2e: RES-007` |
| RES-R11 | The figures above "Over time" stay all-time; only the charts follow the period. | `ReservePage.tsx` | `e2e: RES-007` |
| RES-R12 | A reserve deposit or return dates by `entry_date` (the day the money moved), else the day it was made kept inside its month (`reserveEntryDate`). | `ownerReserve.ts` | `src/lib/calculations/ownerReserve.test.ts` |
| RES-R13 | A purchase paid from the USD account shows its dollars first and "Counted as N UZS · cost R per $1" beneath (`dollarsCountedAs`); a sums purchase shows sums. | `ReserveHistoryList.tsx` | `src/app/(dashboard)/reserve/ReserveHistoryList.test.tsx` |
| RES-R42 | What the owner took from the reserve (migration 218, OWN-R60, `owner_withdrawals.source = 'reserve'`, read as `reserveWithdrawals`) lowers the UZS account: the database's `owner_reserve_balance` / `_on` take it from the Game Club cash bucket (so `owner_reserve_sums_held` and reserve purchases see it) and `reserveBalances`, `reserveHoldingsOn`, `reserveMonthMoves` (Dashboard), `reserveActivity` (kind `withdrawal`, dated `taken_on`) and the explorer follow. A "Taken by the owner" tile (opens the history narrowed to it) and split-bar part show when any; "Pay from reserve" is disabled when the sums hold nothing. History rows are "Taken by the owner", locked here (deleted on Owner Profit, with a link there). No month's profit changes (`applyOwnerReserve` ignores it). | `ownerReserve.ts`, `ReservePage.tsx`, `ReserveHistoryList.tsx`, `src/lib/repositories/reserve.ts`, `migrations/218_owner_withdrawals_from_collected_reserve.sql` | `src/lib/calculations/ownerReserve.test.ts`, `src/lib/supabase/ownerWithdrawalPoolsMigration.test.ts`, `e2e: OWN-010` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R14 | `?view=history` opens the History tab; the tab is written back to the URL with `replaceState` (no history entry); no other parameter is read. | `ReservePage.tsx` | `e2e: OWN-008`, `e2e: RES-003` |
| RES-R15 | Period control: 30 d, 90 d (default), 1 y, All (`RESERVE_PERIODS`), counted back from the business today (`reservePeriodStart`). | `ReservePage.tsx`, `reserveExplorer.ts` | `e2e: RES-007`, `src/lib/calculations/reserveExplorer.test.ts` |
| RES-R16 | Explorer selection: tap or keyboard (arrows, Escape) selects a bucket; Previous / Next step (stay focusable but inert at the ends), Clear returns focus to the chart; a period, club or reload change clears the selection. | `ReserveExplorer.tsx`, `ReservePage.tsx` | `e2e: RES-007` |
| RES-R17 | History filter (`filterReserveHistory`) narrows by dates, then a purchase category, then kind; choosing a kind other than All or Paid drops the category. The filter belongs to the club it was set on. | `ReservePage.tsx`, `reserveExplorer.ts` | `src/lib/calculations/reserveExplorer.test.ts`, `e2e: RES-007` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R18 | Put in opens `ReserveDepositModal` (same form as Reports): Game Club money by method, each field prefilled with what the till holds on the chosen day (`fetchCollectionBalances`) and capped at it; date not after the business today; one `/api/reserve` request per method, stopping at the first refusal and naming what was stored. | `ReserveDepositModal.tsx`, `ownerReserveRequests.ts` | `e2e: RES-005` |
| RES-R19 | Pay from reserve opens the expense form already paying from the reserve's sums (`defaultFromReserve`), posting to `/api/expenses` with `fromReserve: true`; a USD-account purchase asks for dollars only and is counted at what its dollars cost (184). Disabled when neither side holds sums. | `ReservePage.tsx`, `ExpenseModal.tsx` | `e2e: RES-002`, `e2e: EXP-011` |
| RES-R20 | Return to profit opens `ReserveReturnModal`, top to bottom: side (Game Club or Bar, full width, disabled when it holds nothing); for Game Club the method as a `ChoiceList` of rows, each with its returnable amount, and a note that the methods draw on the same pot when their amounts add up past the sums held; amount ≤ `reserveReturnLimits` (whole sums, rounded down: `wholeSumLimit`) with "Take all" and a hint naming the chosen method or Bar and its limit; profit month (default the business month, max it); over the limit shows "Enter at most N" and disables Return; one `/api/reserve` return with a request id. Disabled when `canReturnFromReserve` is false. | `ReserveReturnModal.tsx` | `e2e: RES-001`, `e2e: RES-004` |
| RES-R21 | Buy dollars / Sell dollars opens `ReserveExchangeModal`: direction, sums method (enabled cash, terminal, card; starts on the richest), amount (whole sums, or dollars with cents) ≤ `reserveBuyLimits` in whole sums rounded down (`wholeSumLimit`), or dollars held, rate (starts at the last rate), date not after today and not a closed day, required note; posts to `/api/reserve/exchange` (`exchange_owner_reserve`). Buy is disabled with no sums to buy with; Sell with no dollars. | `ReserveExchangeModal.tsx`, `src/app/api/reserve/exchange/route.ts` | `src/app/api/reserve/exchange/route.test.ts` |
| RES-R22 | Delete (row trash or details Delete) confirms first, then: a deposit or return through `DELETE /api/reserve` (refused once its money was used); a purchase through `/api/expenses` (the money is the reserve's again); an exchange through `/api/exchanges` (both halves). | `ReservePage.tsx`, `ownerReserveRequests.ts` | `src/app/api/reserve/route.test.ts`, `src/lib/ownerReserveRequests.test.ts` |
| RES-R23 | Entries that came from an exchange outside the reserve, and old deposits from a collected day, are locked: no delete, with the reason in the details. A salary the reserve paid (a purchase with a `salary_entry_id`, recorded on Salaries, SAL-R74, migration 212) is locked too: no trash and no Delete, the details say to delete the payment on Salaries (the money then comes back to the reserve) and offer "Open salary history" (`salaryHistoryHref()`); `/api/expenses` would refuse it (`SALARY_PAYMENT_IMMUTABLE`). | `ReserveHistoryList.tsx` (`reserveLockReason`), `src/lib/calculations/ownerReserve.ts` (`reserveActivity` carries `salaryEntryId`), `src/lib/repositories/ownerProfit.ts` | `ReserveHistoryList.test.tsx` (salary lock), `ownerReserve.test.ts`; other locks gap |
| RES-R24 | Each write carries a client id reused on retry, so a lost response is stored once; a repeat posts no second Telegram notice. | `ReserveReturnModal.tsx`, `ReserveExchangeModal.tsx`, `src/app/api/reserve/route.ts` | `src/app/api/reserve/route.test.ts`, `src/app/api/reserve/exchange/route.test.ts` |
| RES-R25 | Success toasts: put in, returned, paid, exchanged, deleted; then a silent reload. A club switch closes every open dialog; a delete confirmed under a previous club or day is dropped. | `ReservePage.tsx` | `e2e: RES-004` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R26 | UZS account card opens History (All); USD account card opens History filtered to Exchanged when any exchange exists, else All. | `ReservePage.tsx` | gap |
| RES-R27 | Put in, Returned and Paid tiles open History narrowed to that kind; "N exchanges" opens it narrowed to Exchanged. | `ReservePage.tsx` | `e2e: RES-003` |
| RES-R28 | Explorer "Show N entries" opens History narrowed to the selected bucket's dates, or the period's dates (All period: no dates). | `ReserveExplorer.tsx` | `e2e: RES-007` |
| RES-R29 | A donut slice opens History as Paid, narrowed to the period and that category; the folded "Other" opens all purchases of the period. | `ReservePage.tsx` | `e2e: RES-007` |
| RES-R30 | A history row opens its details modal (amount, profit month with hint, paid on, dollars/sums/rate for an exchange, made on, collection day, taken from / returned to / paid with, category, note). | `ReserveHistoryList.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R31 | Only owners open `/reserve`; admins and viewers are sent to an allowed page, including admins granted `reserve_deposit`. | `src/lib/permissions.ts` | `src/lib/permissions.test.ts` |
| RES-R32 | Every read and write names the selected `club_id`; each RPC checks owner access, the month's available profit, the day's till balance and the reserve's holdings atomically. | `src/app/api/reserve/route.ts` | `src/app/api/reserve/route.test.ts` |
| RES-R33 | The Dashboard reserve tile (sums held now, or on the range's last day for a past month) shows and links to `/reserve` only for members who may open it. | `src/app/(dashboard)/dashboard/DashboardPage.tsx` | `e2e: OWN-008`, `e2e: AUTH-003` |

### Telegram and side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R34 | A deposit or return request posts one club-group notice after the response (`buildReserveMoveNotice`) naming the month, side and every newly recorded part; refused parts stay unsaved and parts saved beside them are still announced. A delete posts `buildReserveEntryDeletedNotice`. Telegram never fails a save. | `src/app/api/reserve/route.ts` | `src/app/api/reserve/route.test.ts` |
| RES-R35 | An exchange inside the reserve is announced like any exchange (`notifyExchange`, marked as staying in the reserve); deleting it or a reserve purchase replies to its original message through `/api/exchanges` or `/api/expenses`. | `src/app/api/reserve/exchange/route.ts`, `ownerReserveRequests.ts` | `src/app/api/reserve/exchange/route.test.ts` |
| RES-R36 | Reserve deposits made by the owner money bot (collected money or bar profit; a bar deposit is two entries when it takes from both the till and collected bar money) appear in this history like app deposits; the page has no bot controls. | `docs/runbooks/owner-money-bot.md` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| RES-R37 | Route loading and the Suspense fallback show `ReserveOverviewSkeleton withSwitch`; in-page loading shows `ReserveOverviewSkeleton` or `ReserveHistorySkeleton`; the explorer and donut have their own chart skeletons while their code loads. | `loading.tsx`, `page.tsx`, `ReserveSkeleton.tsx` | gap |
| RES-R38 | A load error shows the header and a retry alert only; without the reserve migration the header and a "migration required" empty state; actions are disabled while loading, on error or while a delete runs. | `ReservePage.tsx` | gap |
| RES-R39 | Empty states: no reserve activity (with a hint), nothing matching the filter or the date range, chart empty, donut empty for the period vs never spent. | `ReservePage.tsx` | gap |
| RES-R40 | Sums use `formatCurrency` + UZS, signed (+ in, − out); dollars `formatDollars`; rates `formatUnitCurrency`; dates `formatDateOnly` / `formatDateRange` / `formatDateShort` in the app language; the year appears in the narrowing chip only when not this year. | `ReservePage.tsx`, `ReserveHistoryList.tsx` | gap |
| RES-R41 | A reserve expense (sums or USD account) may be dated on a collected (closed) day: the expense form does not show or enforce the closed-day lock while the source is the reserve, and the database lets a reserve expense be added, edited or deleted there (199). Reports lets the owner correct and delete such a row as on an open day (since 2 Jan 2027, REP-R69). Game Club and Bar till expenses stay locked on a closed day; one from collected money is not (277, REP-R103). | `ExpenseRegistrationForm.tsx`, `migrations/199_reserve_expenses_skip_day_lock.sql` | `src/lib/supabase/reserveExpenseDayLockMigration.test.ts` |
| RES-R43 | Bar money moved into the reserve from the bar till, and a bar return to profit that is deleted again, never take the till below zero on their date or any later day (migration 255, 29 Dec 2026, `owner_reserve_never_negative`): refused as `day_balance`, owners included. Not checked: a write with no user and a date before 1 December 2026. | `migrations/255_bar_spending_limit.sql`, `src/lib/supabase/ownerReserve.ts` (`reserveErrorCode`) | `src/lib/supabase/barSpendingLimitMigration.test.ts`, `src/lib/supabase/ownerReserve.test.ts` |
| RES-R44 | In a month an owner closed (OWN-R68, migration 278) the reserve pays no purchase and makes no dollar exchange, and neither is deleted: the exchange form says so at the date, and refusals are `month_closed`. Deposits, returns and withdrawals are taken as before: they move money and do not change what the month made. | `ReserveExchangeModal.tsx`, `src/lib/supabase/ownerReserve.ts` | `src/lib/supabase/monthCloses.test.ts`, `src/lib/supabase/closeMonthMigration.test.ts` |

## Links into this page

- Sidebar item "Reserve" (owners); command palette page `/reserve`.
- Dashboard reserve tile → `/reserve` (`pathIfAllowed`).
- Owner Profit: the pool row's Reserve card (OWN-R61): UZS account → `/reserve?view=history`, USD account → `/reserve`; the reserve card's "Charts and history" → `/reserve`.
- None from Reports Entry details since 2026-12-01: its one-tap action collects (`docs/plans/entry-one-tap-collect.md`); methods an earlier one-tap move put in the reserve show there as "In the reserve", read-only.
- Money details reserve line (`moneyDetailLineHref`, kind `reserve`) → `/reserve?view=history`.
- Edit history reserve entries (`entryHistory.ts`) and assistant links → `/reserve?view=history`.

## Test coverage gaps

1. RES-R22, RES-R23: delete through the page. Add `e2e: RES-009` that deletes a deposit, a purchase and an exchange from History and checks a locked entry has no delete.
2. RES-R21: no browser test buys or sells dollars in the reserve. Add `e2e: RES-010` that buys and sells, checks the USD account, "bought for" and that sums held is unchanged in total.
3. RES-R26: the two account cards' targets. Extend `RES-003`.
4. RES-R30: details modal facts per kind. Add a `ReserveHistoryList` component test.
5. RES-R38, RES-R39: error, migration and empty states. Add `ReservePage` component tests with a mocked `useReserve`.
6. RES-R19: Pay is disabled when only dollars are held. Confirm intent (see note) and test it.
7. RES-R36: bot deposits shown in history. Covered by the owner bot migration tests at the database, not on this page.
8. RES-R37, RES-R40: skeleton shape and formatting. Visual review only.
