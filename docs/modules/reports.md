# Reports (closeout and write-offs): requirements

| | |
|---|---|
| Routes | `/reports` with `?from&to` (period), `?category` (one closeout category), `?source=game_club\|bar` (side that paid), `?view=writeOffs`. `?view=collected` redirects to `/collected`. Legacy `/balance`, `/expense`, `/expenses` redirect to `/reports` |
| Area and nav | Money. Sidebar item "Reports"; section tab row `SECTION_TABS.reports` (`src/lib/navigation.ts`): Reports, Collected, Write-offs (owner only), Day, Month |
| Who | Opens with the `reports` or the `expenses` feature (`canAccessPath`). `reports`: figures, closeout, filters (viewer included). `expenses`: Register Expense and Exchange. `collection`: tick a day collected, Collect money. Owner: delete entries, correct expenses, untick days, Put in (reserve), Write-offs view. `collection` or owner: Collect an income entry's money from its sheet with one tap. Nothing on the entry sheet puts money into the reserve (`reserve_deposit` no longer gates anything here) |
| Code | `src/app/(dashboard)/reports/` (`page.tsx`, `ReportsPage.tsx`, `ReportsTabs.tsx`, `PaymentMethodSection.tsx`, `MethodDaysModal.tsx`, `DayBreakdownModal.tsx`, `EntryDetailsSheet.tsx`, `CollectMoneyForm.tsx`, `ExchangeForm.tsx`, `WriteOffsTab.tsx`, `ReportsSkeleton.tsx`, `loading.tsx`); `src/components/expenses/ExpenseModal.tsx`, `src/components/owner-reserve/ReserveDepositModal.tsx`, `src/components/stock-adjustments/StockAdjustmentsLedger.tsx`; `src/lib/calculations/{moneyReport,collectedMoney,reportPaymentMethodFilter,dayExclusion,entryReserve,entryCollect,ownerReserve,insights,expenseMoneySource}.ts`; `src/lib/supabase/{moneyExchanges,reserveMoves,moneyCollections,ownerReserve,dailyCashCollections,entryReserveMarks,entryCollectMarks}.ts`; `src/lib/{entryReserveRequestId,entryCollectRequestId,moneyCollectionRequests}.ts`; `src/app/api/{expenses,exchanges,money-collections,collections,daily-cash,reserve}/route.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

What money the club took in and paid out over a picked period, where that
money is (till, collector, reserve), how much each payment method was left
with, and every entry behind it, day by day, so the owner can check, correct
and close the days.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R01 | Page header: title "Reports", the Reports section tabs (with Reports access), and the actions Register Expense, Collect money, Exchange and the period picker, each shown only to who may use it (see Permissions). | `ReportsPage.tsx` (`PageHeader`) | `e2e: NAV-001` |
| REP-R02 | Closeout view, top to bottom: four summary cards, "Where the money is", "Money left by payment method", the day-by-day chart beside the spending donut, then the "Daily closeout" table card (`#report-closeout`). | `ReportsPage.tsx` | `e2e: EXP-001` / `ReportsSkeleton.test.tsx` |
| REP-R03 | The summary cards always describe the whole period: category, method, source, search and Open/Closed filters narrow only the closeout table, never the cards, "Where the money is" or the method tiles. | `ReportsPage.tsx` (`report` built with `'all'`) | gap |
| REP-R04 | The day-by-day chart shows only when the period has more than one day with entries; the donut only when there is Game Club spending; both show skeletons while loading. | `ReportsPage.tsx` | gap |
| REP-R05 | Write-offs view (`?view=writeOffs`): the period's bar write-offs and corrections valued at cost (`StockAdjustmentsLedger showCost`), owner only. A non-owner asking for it gets the closeout view and no tab. | `WriteOffsTab.tsx`, `ReportsPage.tsx` | `e2e: STOCK-008`, `e2e: REP-009`, `qa: STOCK-009` |
| REP-R06 | The section tabs switch Reports' own views in place (closeout, write-offs) and keep `?view` in the address (`history.replaceState`, other params kept). Collected, Day and Month are pages of their own. | `ReportsTabs.tsx`, `ReportsPage.tsx` | `e2e: NAV-001` |
| REP-R07 | Every other tab opens on the period picked here (`reportsTabHref`): Collected with `?from&to`, Day on the period's last day, Month on that day's month. | `ReportsTabs.tsx`, `src/lib/detailLinks.ts` | `src/lib/detailLinks.test.ts`, `e2e: NAV-001` |
| REP-R08 | `/reports?view=collected` redirects server-side to `/collected`, keeping a valid `?from&to`. | `page.tsx` | `e2e: REP-010` |
| REP-R09 | `/balance`, `/expense` and `/expenses` redirect to `/reports` (query dropped). | `src/app/(dashboard)/{balance,expense,expenses}/page.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R10 | All closeout figures come from `buildMoneyReport` (through `buildFilteredMoneyReport(..., 'all', ...)`) over the period's snapshot (`get_money_report_snapshot`), exchanges, dollar expenses and reserve moves. Game Club and bar money are never added together. | `src/lib/calculations/moneyReport.ts` | `src/lib/calculations/moneyReport.test.ts` |
| REP-R11 | "Total collected" = `report.totalCollected`: daily income plus debt payments, summed over the method breakdowns. | `moneyReport.ts` | `moneyReport.test.ts` |
| REP-R12 | "Game club expenses" = `report.gameClubAllExpenses`: every Game Club expense whichever money paid it (reserve-paid included, bar excluded); helper "Paid from the reserve" = `gameClubReservePaidExpenses` when above zero. | `moneyReport.ts` | `moneyReport.test.ts` |
| REP-R13 | "Game club left" = `report.gameClubLeft`: sum of the methods' `left` (collected minus Game Club-paid expenses, minus net reserve moves and dollars bought; UZS-to-UZS exchanges net to zero). Matches the dashboard headline. | `moneyReport.ts` (`gameClubLeftOf`) | `moneyReport.test.ts`, `e2e: DASH-001` |
| REP-R14 | "Bar cash left" = `report.barLeft`: `calculateBarMoney` (bar sales minus stock purchases) minus bar expenses, plus bar purchases the reserve paid, minus bar reserve moves. | `moneyReport.ts` | `moneyReport.test.ts` |
| REP-R15 | Method tiles (Cash, Terminal, Card, PlayStation) show each method's `paymentMethods[m].left` over the period's own days only (no opening balance carried in since 4ed28ef); the tiles add up to "Game club left". Tone danger when negative. Description names the period. | `PaymentMethodSection.tsx` (`PaymentMethodTiles`) | `moneyReport.test.ts` |
| REP-R16 | A method the club turned off is hidden unless it carries money in the period (opening, collected, expenses, exchanged in/out, reserved or held by the collector); PlayStation is always shown. | `ReportsPage.tsx` (`shownPaymentCards`) | gap |
| REP-R17 | Dollars tile: value = `dollarsHeldAtPeriodEnd` (every exchange and dollar expense before the period from `LEDGER_START_DATE` via `earlierDaysRange`, plus the period's `report.usd`); second line "This period: ±$X" = `report.usd` (bought minus sold and spent). Shown when either is non-zero; a note under the tiles explains it. Never added to a UZS figure. | `moneyReport.ts`, `PaymentMethodSection.tsx` | `moneyReport.test.ts` |
| REP-R18 | "Where the money is" stands on `whereaboutsDay(range, today)`: the period's last day, or today when the period reaches today. Description says which ("Today, {date}" or "At the end of {date}"). | `src/lib/calculations/collectedMoney.ts`, `ReportsPage.tsx` | `collectedMoney.test.ts`, `e2e: REP-010` |
| REP-R19 | "With the admin" (kassa) = `moneyStillHeldByMethod(moneyLeftByMethod(methods), collected).total`, where `methods` is the till's balance from the 1st of that day's month through it (`tillBalanceSpan`, extra snapshot load) unless the period already is that span (`periodIsTillBalance`). | `ReportsPage.tsx` (`loadTillBalance`) | `collectedMoney.test.ts`, `e2e: REP-010` |
| REP-R20 | "Collected" = `collectedHeldNow(moves, balanceDay).total`: what the collector holds at the end of that day, counting moves from the 1st of its month. Same function and figure as the Collected page's held card. | `collectedMoney.ts` | `src/app/(dashboard)/collected/CollectedNowCard.test.tsx`, `e2e: REP-010` |
| REP-R21 | "In the reserve" (owner only) = reserve sums at the end of that day: `fetchReserveHoldings().sums` for today, `fetchReserveSumsOn(club, day)` (migration 195) for an earlier day. Hidden for non-owners (two tiles instead of three). | `ReportsPage.tsx` (`loadReserveSums`), `src/lib/supabase/ownerReserve.ts` | `src/lib/supabase/ownerReserve.test.ts` |
| REP-R22 | Method breakdown dialog (`MethodDaysModal`): share bar (expenses, exchanged out, into reserve, `periodOwnLeft`), list of collected, expenses, exchanged in/out, into reserve, left, "With the collector" (`collectedMoneyHeld` of the period's moves via `collectedMovesWithin`) and "Still with the admin" (`moneyStillHeld`); then the days that moved the method, newest first; footer days sum, period-only moves (reserve), left. | `MethodDaysModal.tsx` | gap |
| REP-R23 | Each day header shows date, entry count, "Closed" badge when collected, day total (`day.total`, signed and toned), Income, Expenses (Game Club-paid only), Bar expenses (when > 0) and each non-zero method's left. Income minus Game Club expenses equals the day total; reserve moves are per period, not per day. | `ReportsPage.tsx` (`dayHeader`) | `moneyReport.test.ts` |
| REP-R24 | With payment methods chosen, each day header's figures count only those methods (`rowsForPaymentMethods` + `paymentMethodDayFigures`) and the per-method chips step aside; only `usd` chosen uses `day.total`. | `src/lib/calculations/reportPaymentMethodFilter.ts` | `reportPaymentMethodFilter.test.ts` |
| REP-R25 | Day breakdown dialog (`DayBreakdownModal`): the day's figures, the entries behind the tapped figure (`contributionsTo`), and checkboxes to leave entries out and preview the day without them (`dayWithout`); a preview only, nothing is saved. Resets per day and figure. | `DayBreakdownModal.tsx`, `src/lib/calculations/dayExclusion.ts` | `dayExclusion.test.ts` |
| REP-R26 | Day-by-day chart: per day `income` and `gameClubExpenses` from `report.days`, oldest first; reserve-paid purchases excluded. | `ReportsPage.tsx` (`dailyFlow`) | gap |
| REP-R27 | Spending donut: `expenseTotalsByCategory(expenses, 'game_club', { includeReservePaid: true })`, small slices grouped as "Other". | `src/lib/calculations/insights.ts` | `insights.test.ts` |
| REP-R28 | An expense paid from the reserve's dollars (124/184) shows in the closeout amount cell as dollars spent (`formatDollars`, signed) with its sum value (`formatCurrency` + UZS) on a muted line below; in the entry sheet the hero is the dollars, labelled "counted as {sums} at {rate}", payment method "USD" (not editable). | `ReportsPage.tsx`, `EntryDetailsSheet.tsx`, `src/lib/supabase/moneyExchanges.ts` (`withDollarAmounts`) | `EntryDetailsSheet.test.tsx`, `src/lib/supabase/moneyExchanges.test.ts` |
| REP-R29 | Exchange rows show "from amount → to amount" (dollars with cents, sums whole) and no payment method; the sheet shows the rate "$1 = X UZS". | `ReportsPage.tsx`, `EntryDetailsSheet.tsx` | gap |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R30 | Default period: this business month, first to last day (`getDashboardRange('month', businessToday)`, `useBusinessToday` with the club's day-start hour). A valid `?from&to` wins (swapped if reversed; malformed ignored). | `ReportsPage.tsx` (`requestedReportRange`) | `e2e: REP-010` |
| REP-R31 | The range resets to the default on a club switch and rolls forward on a business-day rollover only while it still shows the previous default (`useBusinessPeriod`). | `src/lib/useBusinessPeriod.ts` | `qa: AUTH-005` |
| REP-R32 | One `DateRangePicker` drives every section: cards, whereabouts, tiles, charts, closeout, Write-offs view, and the period other tabs open on. The range is not written back to the URL. | `ReportsPage.tsx` | gap |
| REP-R33 | `?category` preselects one category filter: `money_in`, `income`, `debt_payment`, `expense`, `exchange`, or `expense:<known category>`; anything else means all. | `ReportsPage.tsx` (`requestedCategoryFilters`) | gap |
| REP-R34 | `?source=game_club\|bar` narrows closeout expenses to that side (`expensesFromSource`), drops exchanges for `bar`, narrows reserve moves to that side, and shows an info alert with "Show all". | `ReportsPage.tsx`, `moneyReport.ts` | `moneyReport.test.ts` |
| REP-R35 | Category filter is a multi-select `FilterMenu` (groups: income kinds, expense categories; plus Exchanges) giving the union of chosen filters (`buildMultiFilteredMoneyReport`); whole groups collapse to `money_in` / `expense` (`collapseCategoryFilters` / `expandCategoryFilters`); an old category from a link stays listed while chosen. | `ReportsPage.tsx`, `moneyReport.ts`, `FilterMenu.tsx` | `moneyReport.test.ts`, `FilterMenu.test.tsx` |
| REP-R36 | Payment-method filter is a multi-select `FilterMenu` over the shown methods, plus USD once the period used dollars, plus anything already chosen; an entry matches when it moved money in any chosen method (`activityUsesPaymentMethod`). | `ReportsPage.tsx`, `reportPaymentMethodFilter.ts` | `reportPaymentMethodFilter.test.ts` |
| REP-R37 | Search matches comment, person, type, category, method and amount; digits match with or without thousands separators ("1 200 000" finds 1200000). | `ReportsPage.tsx` (`searchText`, `matchesSearch`) | gap |
| REP-R38 | Open/Closed chips: All ({n}), Open ({n}), Closed ({n}) days, counted over the category-filtered days. | `ReportsPage.tsx` | gap |
| REP-R39 | Any filter on: removable chips per chosen category and method plus "Clear filters" (resets search, categories, methods, source). Days with no matching entry are left out. | `ReportsPage.tsx` | gap |
| REP-R40 | Button labels follow `FilterMenu`: "All …" when empty, the option when one is chosen, "{first} +N" when more. On phones: search full width, the two menus side by side, chips on their own row. | `ReportsPage.tsx`, `FilterMenu.tsx` | `FilterMenu.test.tsx` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R41 | Register Expense opens `ExpenseModal` (also via quick-add and the command palette "Add an expense"); saves through `POST /api/expenses` (club methods only, date not after business today, 3-word note, idempotent id); Telegram group notified after the response. Toast and silent reload. | `ExpenseModal.tsx`, `src/app/api/expenses/route.ts` | `e2e: EXP-001`, `e2e: NAV-003`, `src/app/api/expenses/route.test.ts` |
| REP-R42 | Without the `reports` feature but with `expenses`, the page shows the expense registration form inline and no figures. | `ReportsPage.tsx` | gap |
| REP-R43 | Exchange opens `ExchangeModal`: from/to methods (club methods plus USD; picking the same side swaps), amount capped by `tillSpendableAmount` (month balance and the till on the date), rate required only with USD (dollars and rate keep decimals), date not after business today, closed day refused, 3-word note. Saves via `POST /api/exchanges` → `record_money_exchange` (idempotent id); Telegram notice when created. | `ExchangeForm.tsx`, `src/app/api/exchanges/route.ts` | `e2e: REP-009`, `src/app/api/exchanges/route.test.ts` |
| REP-R44 | Collect money (collector or owner) opens `CollectMoneyModal`: each method prefilled and capped with what the till holds on the date (`get_collection_balances`), PlayStation only when it holds money, date not after business today, total > 0. Saves via `POST /api/money-collections` → `collect_money` (idempotent request id); Telegram "money collected" notice. | `CollectMoneyForm.tsx`, `src/app/api/money-collections/route.ts` | `e2e: REP-010`, `src/app/api/money-collections/route.test.ts` |
| REP-R45 | Owner "Put in" beside the reserve tile opens `ReserveDepositModal` for today, each method filled from the till; saves through `POST /api/reserve` (deposit, Game Club); Telegram reserve notice; toast and reload. | `PaymentMethodSection.tsx`, `ReserveDepositModal.tsx` | `e2e: RES-005` |
| REP-R46 | Tick a day collected (collection feature) or untick it (owner) from the day header, after a confirm dialog; `POST` / `DELETE /api/collections` (`mark_daily_cash_collected` / `unmark_daily_cash_collected`); Telegram notice only on a real change. 403 shows access denied. | `ReportsPage.tsx`, `src/lib/collectionsApi.ts`, `src/app/api/collections/route.ts` | `src/app/api/collections/route.test.ts`, `src/lib/collectionsApi.test.ts` |
| REP-R47 | Owner deletes an entry after a confirm naming type, category, amount and date: expenses via `DELETE /api/expenses`, exchanges via `DELETE /api/exchanges`, income via `DELETE /api/daily-cash`. Debt payments, cash-shortage expenses and closed days cannot be deleted here. The Telegram deletion notice replies to the original message. | `ReportsPage.tsx` (`handleDeleteActivity`) | `e2e: EXP-013`, `src/app/api/expenses/route.test.ts`, `src/app/api/exchanges/route.test.ts` |
| REP-R48 | Delete refusals map to messages: payroll expense (delete it from Salaries), shortage (delete it on Owner Profit), day closed, exchange whose money was spent, income already spent, access denied. | `ReportsPage.tsx` | `src/app/api/expenses/route.test.ts` |
| REP-R49 | Tapping a closeout row opens the entry sheet (`EntryDetailsSheet`): type, category, amount, date and time, added by, rate, payment method(s) as rows with share bars, description, and a "day closed by {name}" alert on a closed day. | `EntryDetailsSheet.tsx` | `EntryDetailsSheet.test.tsx`, `e2e: EXP-009` |
| REP-R74 | An expense's sheet has a read-only "Paid from" row after its payment method, naming the money that paid it (`expenseMoneySource`, the expense form's sources and copy): Reserve when `paid_from_reserve` (136) is set or the method is `usd` (124/143); else Collected money when a `kind: 'expense'` collected move (169, `collectedMoves`) carries its id; else Bar money when `payment_source = 'bar'`; else Game Club money. Other entries have no such row. | `EntryDetailsSheet.tsx`, `ReportsPage.tsx`, `src/lib/calculations/expenseMoneySource.ts`, `moneyReport.ts` (`paidFromReserve`) | `expenseMoneySource.test.ts`, `moneyReport.test.ts`, `EntryDetailsSheet.test.tsx` |
| REP-R50 | Owner corrects an ordinary expense on an open day from the sheet: date (DatePicker ≤ business today), category (the manual categories its source allows), payment method (club methods; never into or out of USD). `PATCH /api/expenses` via `update_expense_date`, `update_expense_category`, `update_expense_payment_method`; the Telegram message is edited and the change announced. | `EntryDetailsSheet.tsx`, `src/app/api/expenses/route.ts` | `e2e: EXP-009`, `e2e: EXP-012`, `src/app/api/expenses/route.test.ts` |
| REP-R51 | A payroll expense allows only a method change (cash, terminal or card) through `update_salary_payment_method`; a cash-shortage expense cannot be corrected. | `ReportsPage.tsx`, `src/app/api/expenses/route.ts` | `e2e: EXP-014` |
| REP-R52 | Collect from an income entry (`collection` feature or owner, as `collect_money` checks): each method row that brought money in has a `HandCoins` button "Collect {method}", and the footer "Collect money" collects every method not yet done; no form, no confirm, dated the entry's day. When the sheet opens on a Game Club income entry it reads what the till can still give from that day on (`fetchCollectionBalances`, `get_collection_balances`); each method offers what is left of its part after earlier one-tap collects, capped by that (`entryCollectActions`). A method with nothing left in the till that is not collected shows a muted "Money collected" badge (labelled "{method}: money collected") and no button; the footer sends only what can be taken and is disabled when nothing can. While the till is read every collect action waits; when it cannot be read (before 169) the whole part is offered. One `POST /api/money-collections` with `parts`, one `collect_money` call per method in order, stopping at the first refusal (a 23505 unique violation counts as already stored), so a repeat tap is stored once and the group hears once; partial failures name what was and was not collected (`INSUFFICIENT_BALANCE`: the till held less on that day). Request ids (`entryCollectIds`): `entry-collect:<entry>:<method>` for the first collect, `entry-collect:<entry>:<method>:<current part>` for the remainder when that stored less (entry edited later, or a till-capped collect). The "already collected" toast names what the stored id holds (the route reads it back), not the entry's part. Available on closed days too. A collected method shows a "Collected" success badge (labelled "{method} collected") in place of its button, on every load and every phone: done = the stored amounts of both ids (`money_collections.request_id` and `amount`, `fetchEntryCollectMarks`; none on a failure) plus collects from a sheet since the page opened reach the entry's current part, or both ids are used (the rest goes through Collect money), or that day's `collect` moves of the method reach what that day's income entries brought in by it (`collectCoveredMethods`; the Collect money form and the owner bot count). A method already in the reserve (an old one-tap move stored under `entryReserveRequestId`, `get_entry_reserve_marks` 196, or the day's reserve moves covering it, `reserveCoveredMethods`) shows "In the reserve" (labelled "{method} moved to reserve"), read-only, with no collect action, and "Collect money" skips it. | `EntryDetailsSheet.tsx`, `ReportsPage.tsx` (`handleEntryCollect`, the till effect), `src/lib/calculations/entryCollect.ts`, `src/lib/calculations/entryReserve.ts`, `src/lib/supabase/entryCollectMarks.ts`, `src/lib/supabase/entryReserveMarks.ts`, `src/lib/supabase/moneyCollections.ts` (`fetchCollectionBalances`), `src/lib/entryCollectRequestId.ts`, `src/lib/moneyCollectionRequests.ts`, `src/app/api/money-collections/route.ts` | `e2e: REP-011`, `e2e: REP-012`, `EntryDetailsSheet.test.tsx`, `entryCollect.test.ts`, `entryReserve.test.ts`, `entryCollectMarks.test.ts`, `entryReserveMarks.test.ts`, `entryCollectRequestId.test.ts`, `moneyCollectionRequests.test.ts`, `src/app/api/money-collections/route.test.ts` |
| REP-R73 | For a member who may collect, a Game Club income row of the closeout carries success badges beside its category: "Collected" when every method not in the reserve is collected (as in REP-R52), "Partly collected" when some are (`entryCollectStatus`); and, as before, "In the reserve" / "Partly in the reserve" when methods are in the reserve (`entryReserveStatus`). The row stays tappable as before. | `ReportsPage.tsx` (category column), `entryCollectStatus`, `entryReserveStatus` | `e2e: REP-011`, `entryCollect.test.ts`, `entryReserve.test.ts` |
| REP-R53 | Removed (2026-12-01, the owner asked that the entry sheet never put money into the reserve; the "In the reserve from this day" card is replaced by REP-R75). | n/a | n/a |
| REP-R75 | The sheet shows "Collected on this day" (`collectedOn`: that day's `collect` moves, every method, however collected) to members who may collect when above zero, with a `HandCoins` chip; it opens the Collected page on that day (`collectedHref({ from: date, to: date })`). | `EntryDetailsSheet.tsx`, `src/lib/calculations/entryCollect.ts` | `EntryDetailsSheet.test.tsx`, `entryCollect.test.ts`, `e2e: REP-011`, `e2e: REP-012` |
| REP-R54 | Export (`ExportButton`) writes exactly the filtered closeout rows: date, type, category, amount (UZS), method, description, recorded by; file named `reports_<from>_<to>`. Disabled while loading or when empty. | `ReportsPage.tsx` (`exportCloseout`) | `qa: REP-006` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R55 | "Total collected" narrows the closeout to `money_in` and scrolls to it; "Game club expenses" narrows it to `expense` with source `game_club`. | `ReportsPage.tsx` (`showCloseout`) | gap |
| REP-R56 | "Game club left" opens `moneyDetailsHref('game_club', range)`; "Bar cash left" opens `moneyDetailsHref('bar', range)`. | `ReportsPage.tsx`, `src/lib/detailLinks.ts` | gap |
| REP-R57 | "With the admin" toggles the closeout to Open days and scrolls (second tap clears; selected state shown); "Collected" opens `collectedHref(range)`; "In the reserve" opens `/reserve`. | `PaymentMethodSection.tsx` | `e2e: REP-010` |
| REP-R58 | A method tile opens its `MethodDaysModal`; a day there opens `DayBreakdownModal` on that method. The dollars tile narrows the closeout to all categories and method `usd` (exchanges and dollar-paid expenses). | `ReportsPage.tsx` | gap |
| REP-R59 | A donut slice narrows the closeout to `expense:<category>` with source `game_club`. | `ReportsPage.tsx` (`spendingSlices`) | gap |
| REP-R60 | Each day-header figure (income, expenses, bar expenses, a method) opens `DayBreakdownModal` on that figure; the header row itself is not tappable. | `ReportsPage.tsx` (`dayFigureButton`) | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R61 | Every read passes `selectedClubId` (snapshot RPC, exchanges, dollar expenses, reserve moves, collections, collected moves, reserve sums); RLS and RPCs enforce it. Nothing loads without Reports access. | `ReportsPage.tsx` (`loadReport`) | `e2e: AUTH-002` (dashboard only), `qa: AUTH-005` |
| REP-R62 | A club switch closes every dialog (entry, day, method, expense, exchange, collect, reserve deposit) and clears errors and the collected-method marks made since the page opened (stored marks reload with the new club); a dialog or confirm that outlives the switch never writes to the old club. | `ReportsPage.tsx` | gap |
| REP-R63 | No `reports` and no `expenses` feature: info alert "access denied", nothing else. | `ReportsPage.tsx` | gap |
| REP-R64 | Viewers (reports only) see figures and the closeout with no actions column, no delete, no ticks, no corrections. Collectors see the tick column; only owners see delete and untick. | `ReportsPage.tsx` (`showActions`) | `e2e: REP-009` (admin) / gap (viewer) |
| REP-R65 | Server side: expense delete checks owner membership; exchange delete, corrections, collections and reserve RPCs check access in the database. | `src/app/api/*/route.ts` | `src/app/api/expenses/route.test.ts`, `qa: EXP-002` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| REP-R66 | Route `loading.tsx` and the Suspense fallback draw `ReportsSkeleton` in the shape of the view the link opens (closeout or write-offs): four cards, whereabouts tiles (tall, with action), method tiles, chart pair, closeout card with its filter row. In-page: card loaders, `MoneyTilesSkeleton`, chart skeletons, `TableSkeleton`. | `ReportsSkeleton.tsx`, `loading.tsx`, `page.tsx` | `ReportsSkeleton.test.tsx`, `src/app/(dashboard)/loadingSkeletons.test.tsx` |
| REP-R67 | A failed load shows `LoadErrorAlert` with Retry and no figures (unknown, not zero), on the closeout view. | `ReportsPage.tsx` | `qa: EXP-006` |
| REP-R68 | Empty closeout: "No report data for this period", or "No entries match these filters." with Clear filters when any filter is on. | `ReportsPage.tsx` | `qa: REP-007` |
| REP-R69 | Collected days are closed: header tinted with a red edge and a Lock badge, rows red-edged, a lock icon instead of delete, no corrections. | `ReportsPage.tsx` | gap |
| REP-R70 | Money: UZS via `Money` / `formatCurrency` with thousands separators and no decimals; dollars via `formatDollars` with cents; dates via `formatDateOnly` / `formatTime` in the app language; signed amounts green for in, red for out. | `ReportsPage.tsx` | `e2e: I18N-003` |
| REP-R71 | The closeout table becomes cards on a phone (`DataTable mobileCards`) with no cell off screen. | `ReportsPage.tsx` | `e2e: UI-002` |
| REP-R72 | The migration 047 fallback (separate table reads when `get_money_report_snapshot` is missing; `paid_from_reserve` column optional) stays. | `ReportsPage.tsx` | gap |

## Links into this page

- Sidebar "Reports", command palette (page and "Add an expense"), quick-add "Add an expense".
- Dashboard income cards and money checks: `reportsHref(range, { category: 'income' })`, `expense:<cat>` with source.
- Daily cash: saved entry and month income (`category=income`), the "Reports" button.
- Daily report and Monthly report: income, Game Club and Bar expenses (`category`, `source`).
- Financial Analysis: income, spent, plan rows and cells (`expense:<cat>` + `source`).
- Money details lines: `moneyDetailLineHref` (`expense:<cat>`, `income`, `debt_payment`) on one day.
- Debts: a payment opens its day with `category=debt_payment`.
- Salaries history: a payment opens its day with `category=expense:salary` and source.
- Owner Profit: cash shortage day (`dayRange`), the USD method (`category=exchange`), Bar write-offs (`view=writeOffs`).
- Closing Stock: write-off cost tile (`view=writeOffs`, owner).
- Side glance donut slices (`expense:<cat>` + source); assistant answer links.
- `/balance`, `/expense`, `/expenses` redirects.

## Test coverage gaps

1. REP-R03, REP-R32: filters never change the cards; one range drives every section. e2e: choose a category and a method and assert the four cards and tiles stay the same; change the range and assert each section reloads.
2. REP-R62: a club switch with an open entry sheet or confirm never writes to the old club. Component test with a mocked club switch mid-confirm.
3. REP-R64: a viewer sees no actions column, delete, tick or Exchange. e2e signed in as a viewer.
4. REP-R22, REP-R58: the method breakdown reconciles (days sum + period moves = left) and the dollars tile opens the dollar entries. Component test of `MethodDaysModal`; e2e tapping the USD tile.
5. REP-R55, REP-R56, REP-R59, REP-R60: summary cards, donut slices and day figures open the right filter or page. One e2e per target.
6. REP-R33, REP-R39, REP-R37, REP-R38: URL category preselection, chips and Clear filters, search with separators, Open/Closed counts. Component test of the filter row.
7. REP-R16: a disabled method is hidden unless it carries money. Unit test after extracting `shownPaymentCards`.
8. REP-R69: a closed day disables delete and corrections. e2e that ticks a day, then opens a row.
9. REP-R29: exchange row and sheet text. Component test.
10. REP-R42, REP-R63: expenses-only and no-access states. e2e with feature access set.
11. REP-R09: legacy redirects. e2e `goto('/balance')` lands on `/reports`.
12. REP-R26, REP-R04: chart data and visibility. Unit test after extracting `dailyFlow`.
13. REP-R72: the 047 fallback path. Unit test with a mocked missing RPC.
