# Daily cash: requirements

| | |
|---|---|
| Routes | `/daily-cash` (reads and writes no query parameters). `/income` is a redirect to `/daily-cash` (`src/app/(dashboard)/income/page.tsx`), kept for old bookmarks. |
| Area and nav | Every day. Sidebar item "Daily Cash" (`Sidebar.tsx`, feature `daily_cash`); also in the phone bottom bar (`navigation.ts`) and the command palette (`commands.ts`: page `dailyCash`, action `enterCash`). No section tabs. |
| Who | Feature `daily_cash` (owners always; admins by default; viewers never). Owners edit any entry and delete; admins edit only within 15 minutes of creating it; shortage button owner-only; expense button needs `expenses`; day summary needs stock-count read; profit tiles need finance-total read; month glance needs owner or `reports`. |
| Code | `src/app/(dashboard)/daily-cash/` (`DailyCashPage.tsx`, `DailyCashMonthGlance.tsx`, `DailyCashSkeleton.tsx`, `OnlinePaymentsCount.tsx`, `useOnlinePaymentsCount.ts`, `loading.tsx`); `src/app/api/daily-cash/online-payments/route.ts`; `src/lib/onlinePaymentsCount.ts`; `src/lib/calculations/paymentDays.ts`; `src/lib/usecases/onlinePayments.ts`; `src/app/api/daily-cash/route.ts`; `src/lib/dailyCashApi.ts`; `src/lib/calculations/dailyCash.ts`, `dailyReport.ts`, `clubMoney.ts`, `pageGlance.ts`, `insights.ts`; `src/lib/repositories/dailyCash.ts` (`fetchDailyCashEntry`, `fetchDailyCashGlanceRows`); `src/lib/supabase/dailyCashSummary.ts`, `dailyCashEntries.ts`, `dailyCashCollections.ts`; `src/lib/time/editWindow.ts`; `src/lib/useCollectedDay.ts`; `src/components/expenses/ExpenseModal`, `src/components/cash-shortages/CashShortageForm`; `src/lib/repositories/entryLookups.ts` (`/api/daily-cash`'s lookups of the entry it deletes or corrects) |
| Verified against | 2026-12-04; all-zero entries and the table check (CASH-R52, migration 221), 2026-12-13 |

## Purpose

Where the shift records the Game Club's takings for one business day, by payment method, and sees what the day and the month add up to so far.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R01 | `PageHeader` titled "Daily Cash Entry" with up to three actions: Record shortage (owner), Register expense (`expenses` feature), and a Reports link to `/reports`. | `DailyCashPage.tsx` | `e2e: INC-001` (heading) / gap (actions) |
| CASH-R02 | One column at every width: the entry form card, the day summary strip under it, then the month glance. No side column. | `DailyCashPage.tsx` | `e2e: UI-001` |
| CASH-R03 | Entry form card: a header with the date picker and, when the day has a saved entry, its status (Saved badge, "Created <time> by <name>", the admin edit-window badge, the owner's Delete); lock alerts; one amount field per payment method, in one row on wide screens (columns follow the fields shown: 2 → two, 3 → three, 4 → two from `sm` and four from `xl`; one on phones); a compact comment that grows with its text; a footer with the live Game Club total on the left and Reset and Save Entry on the right (Save first and full width on phones). | `DailyCashPage.tsx` | `e2e: INC-001` |
| CASH-R04 | Day summary card ("Day summary", subtitle = picked date), a full-width strip under the form, with Bar sales, Bar profit and Game Club profit tiles in one row from `sm` (as many columns as tiles shown); shown only to members who can read stock counts. A profit tile may carry the shortage lines of CASH-R53 under its figure (`StatTile` `rows`). | `DailyCashPage.tsx` | gap |
| CASH-R05 | No separate saved-entry card: a saved day shows its "Saved" badge, "Created <time> by <name>", the admin edit-window badge and the owner's Delete in the form header (CASH-R03). The form's fields and total show the saved amounts, so there are no per-method or Total tiles. | `DailyCashPage.tsx` | gap |
| CASH-R06 | Month glance card under the form: four figures, missing-days chips, a calendar heatmap, a payment-method donut and weekday bars. | `DailyCashMonthGlance.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R07 | The live total under the fields is `calculateGameClubIncome` of the four parsed fields (cash + terminal + card + PlayStation); it updates as the user types and is hidden after a failed load. | `calculations/dailyCash.ts` | `src/lib/calculations/dailyCash.test.ts` |
| CASH-R08 | Bar sales, Bar profit and Game Club profit come from `calculateFinancialReportTotals` over `loadDailyCashSummary` (the day's stock totals with their `charge_credit`, expenses, new debt principal and, for members who see profit, the day's shortages repaid from salary, `fetchShortageSalaryRows`, migration 228) with the form's unsaved total as manual income; game club and bar are never added together. The page calls the formula itself, on purpose, because its input is the form as typed, not a saved figure (the one figure call the architecture guard still allows it). | `calculations/dailyReport.ts`, `clubMoney.ts`, `supabase/dailyCashSummary.ts` (the day's debts through `fetchDebtAmountsOn` in `repositories/debts.ts` when the report function is missing or refuses the member (CASH-R09), summed by `sumDebtIncome`) | `src/lib/calculations/dailyReport.test.ts`, `src/lib/supabase/dailyCashSummary.test.ts` |
| CASH-R09 | Bar profit and Game Club profit tiles show only to members with `canReadFinancialTotals` (dashboard, reports or owner_profit); others load no expense or debt rows at all. The profit inputs come from `get_finance_report_snapshot` only for members it accepts (dashboard or reports, `canReadFinanceReportSnapshot`); a member with Owner Profit alone reads them from `daily_stock_counts`, `expenses` and `new_debts` directly (RLS allows it), so the summary no longer fails for them (qa 2026-12-12). Game Club profit also needs the summary to have loaded. | `permissions.ts`, `dailyCashSummary.ts` | `src/lib/supabase/dailyCashSummary.test.ts` |
| CASH-R10 | Removed 2026-12-04 (balanced layout): there is no saved Total tile any more. The delete confirm still names the total with `calculateManualIncome(entry)` (CASH-R30). | n/a | n/a |
| CASH-R11 | Month to date = `dailyCashMonthGlance(...).total`, the month's entries summed over all four methods; its hint compares with the previous month over the same number of days (`monthToDateTotal`, `changeRatio`). | `calculations/pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |
| CASH-R12 | Average per entered day = `averagePerEnteredDay` (entered days only), hint shows the entered-day count. | `pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |
| CASH-R13 | Projected = `projectedTotal` (average x days in month; the actual total once the month is over; a dash before the month starts); hint shows last month's full total when above zero. | `pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |
| CASH-R14 | Days entered = `enteredDays/expectedDays`, warning tone when days are missing; expected days run through `lastDueCashDay` (today counts only once it has an entry). Hint names the last entered date or "no entries". | `pageGlance.ts` | `src/lib/calculations/pageGlance.test.ts` |
| CASH-R15 | Donut "By method" shows cash, terminal and card only if the club enables them or they hold money, PlayStation always; empty state when there are no slices. | `DailyCashMonthGlance.tsx` | gap |
| CASH-R16 | Weekday bars (`averageByWeekday`, missing days count as zero) show only when more than one day is entered. | `calculations/insights.ts` | `src/lib/calculations/insights.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R17 | The form opens on the club's business today (`useBusinessToday` with `businessDayStartHour`), never a UTC or calendar date. | `useBusinessToday.ts` | `qa: CASH-002` |
| CASH-R18 | The date picker cannot go past business today; saving a later date is refused with "future date" (the route and migration 024 refuse it too). | `DailyCashPage.tsx`, `api/daily-cash/route.ts` | `src/app/api/daily-cash/route.test.ts` |
| CASH-R19 | Changing the date loads that day's entry into the form (`fetchDailyCashEntry`), or an empty form when there is none. | `DailyCashPage.tsx`, `repositories/dailyCash.ts` | `src/lib/repositories/dailyCash.test.ts` (the read) / gap (the form) |
| CASH-R20 | When the business day rolls over with the page open, an untouched form on the old today moves to the new today; a form with unsaved input stays (`useBusinessRollover`). | `useBusinessPeriod.ts` | gap |
| CASH-R21 | Switching club empties the form to that club's business today, clears errors and closes the expense dialog; an in-flight save never paints over the new club. | `DailyCashPage.tsx` | gap |
| CASH-R22 | Payment fields: cash, terminal and card show when enabled for the club (`enabledPaymentMethods`), or when the saved entry holds money in that method (so the form total equals the saved total and a save does not drop it); PlayStation always shows. | `DailyCashPage.tsx` | `qa: CASH-004`, `qa: INC-005` |
| CASH-R23 | The month glance shows the picked date's month (and loads the previous month for comparison, one `fetchDailyCashGlanceRows` read over both); it reloads after every save or delete. | `DailyCashMonthGlance.tsx`, `repositories/dailyCash.ts` | `src/lib/repositories/dailyCash.test.ts` (the read) / gap (the reload) |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R24 | Amount fields are `CurrencyInput` with thousands separators while typing; saving parses with `parseCurrencyInput`, rounds to whole UZS and treats blank, negative or invalid input as 0. | `DailyCashPage.tsx` | `e2e: INC-001`, `qa: INC-003` |
| CASH-R25 | Comment is an optional textarea, max 300 characters with a counter; trimmed, empty saved as null. | `DailyCashPage.tsx` | gap |
| CASH-R26 | A new day's entry inserts straight into `daily_cash_entries` (club_id, date, the four amounts, comment, `created_by` = signed-in user). One entry per club and date: a duplicate shows "already exists". | `DailyCashPage.tsx` | `qa: INC-001` |
| CASH-R27 | Editing a saved entry goes through `PATCH /api/daily-cash` (`requestDailyCashUpdate`), never a browser table write; success toast "Entry updated." and a silent reload. | `api/daily-cash/route.ts`, `dailyCashApi.ts` | `e2e: INC-001`, `src/app/api/daily-cash/route.test.ts` |
| CASH-R28 | PATCH validates UUIDs, an ISO date not after the club's business today, non-negative amounts and a string-or-null comment of at most 300 characters (trimmed), and accepts an all-zero entry (CASH-R52); runs as the user so RLS decides; a filtered-out update is 404 ("entry locked" after reload). | `api/daily-cash/route.ts` | `src/app/api/daily-cash/route.test.ts` |
| CASH-R29 | Save errors are told apart: duplicate date, day collected ("day closed"), income already spent (`INSUFFICIENT_BALANCE`, migration 146), a count of the online payments that cannot be used (CASH-R58), access denied, generic save error. | `DailyCashPage.tsx`, `api/daily-cash/route.ts` | `src/app/api/daily-cash/route.test.ts` |
| CASH-R30 | Delete (owner only, entry editable, day not collected) asks a confirm naming the date and total, then calls `DELETE /api/daily-cash` (`requestDailyCashDeletion`); 409 shows day closed or already spent. | `DailyCashPage.tsx`, `api/daily-cash/route.ts` | `src/app/api/daily-cash/route.test.ts`, `src/lib/dailyCashApi.test.ts` |
| CASH-R31 | Telegram: a real PATCH change posts `buildIncomeChangedNotice` (old vs new) to the club group; a PATCH that changes nothing posts nothing; a DELETE posts `buildIncomeDeletedNotice`. A new entry posts no notice of its own (the nightly report totals it). What the group is told about the day's online payments is TG-R70. Notices send after the response. | `api/daily-cash/route.ts` | `src/app/api/daily-cash/route.test.ts` |
| CASH-R32 | A double click on Save or Delete writes once (`mutationPending` guard). | `DailyCashPage.tsx` | `qa: INC-002` |
| CASH-R33 | Reset restores the saved entry (or an empty form), drops the count in use (CASH-R58) and is disabled when nothing changed and no count is in use. | `DailyCashPage.tsx` | gap |
| CASH-R34 | Picking a calendar day or a missing-day chip opens that date; with unsaved input it first asks to discard; future days are ignored; the page scrolls to the top. | `DailyCashPage.tsx` | gap |
| CASH-R35 | Register expense opens the shared `ExpenseModal`; on save a toast shows and the day summary reloads without touching unsaved cash input. | `DailyCashPage.tsx` | gap |
| CASH-R36 | Record shortage (owner) loads employees with `fetchCashShortages`, hides hidden employees, opens `CashShortageModal` defaulted to the picked date's month; a database without the migration shows a toast; save reloads the summary. | `DailyCashPage.tsx` | gap |
| CASH-R37 | The one-tap collect of an entry's money (until 2026-12-01 a move to the reserve) does not live here: it is in the Reports Entry details sheet (see `reports.md` REP-R52, `docs/plans/entry-one-tap-collect.md`). | n/a | `e2e: REP-011` |
| CASH-R52 | An entry whose four amounts are all zero is allowed, as a new entry and as a correction (page, `PATCH /api/daily-cash` and table alike): it is how a day with no Game Club income is closed, so that day's Telegram report goes out (`telegram-report.md` TG-R56). Amounts must be non-negative and the comment at most 300 characters: `PATCH /api/daily-cash` answers either with 400 `INVALID_REQUEST`, and the table refuses both on every insert and update (`daily_cash_entries_amounts_check`, migration 221: added NOT VALID and validated only when no old row breaks it, so old rows are never changed). | `api/daily-cash/route.ts`, migration 221 | `src/app/api/daily-cash/route.test.ts`, `src/lib/supabase/dailyCashEntryChecksMigration.test.ts` |
| CASH-R53 | Under Bar profit, "Charged to staff (shortages)" −X (`barChargedToStaff`, opens the day's write-offs (`chargedToStaffHref`: `/write-offs` in the running business month, otherwise that period's write-offs on Reports for the owner, plain for anyone else)) and "Repaid from salary (shortages) · no cash" Y (`barSalaryRepaidShortages`); under Game Club profit the same salary line for its side (`gameClubSalaryRepaidShortages`). Each only above 0, amounts only, opening its page for a member who may open it, else plain; display of figures already inside the profits (docs/plans/shortage-charge-bar-cost-credit.md). | `DailyCashPage.tsx`, `components/bar/ShortageChargeRows.tsx` | `src/lib/supabase/dailyCashSummary.test.ts`, `src/lib/calculations/dailyReport.test.ts` |

### Counting the online payments

Owner's ask, 25 Dec 2026, `docs/plans/click-payments-bot.md`, migrations 238 to 240. For checking only: no figure of this page or any other counts them, and nothing but the person's own save ever writes the Terminal amount.

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R54 | `Посчитать` (Count, Hisoblash) under the Terminal field, only where Terminal shows (CASH-R22); disabled while saving, locked or counting, and Save waits for the answer. It writes the day's online total into the field as if typed, in whole UZS; nothing is saved until Save Entry and the field stays editable. | `OnlinePaymentsCount.tsx`, `useOnlinePaymentsCount.ts` | `src/app/(dashboard)/daily-cash/OnlinePaymentsCount.test.tsx`, `e2e: payments.spec.mjs` |
| CASH-R55 | Under the field: each source with its total and number ("no data" without payments, never 0), the moments counted from and up to, and what is not counted (messages to check, a new service). No payments, no linked group with a known service, or a failed read: the reason shows, the amount stays and no count is kept; 0 is never filled. | `OnlinePaymentsCount.tsx`, `api/daily-cash/online-payments/route.ts` | `src/app/(dashboard)/daily-cash/OnlinePaymentsCount.test.tsx`, `src/app/api/daily-cash/online-payments/route.test.ts` |
| CASH-R56 | An amount already in Terminal is never lost silently: Replace, Add to it or Cancel, each showing the amount it gives. Add follows one rule: when the online part already inside the amount is known (the total the form filled in, else that of the count the saved entry names) and is not above Terminal, that part is exchanged for the new total and the rest stays; when no count was used for the day, in this form or in the entry, the total is added. In every other case there is no Add, and the dialog says why with the online total in it: the amount is below its count, was cleared and typed anew after a count, was changed by hand after it (the entry then names none, `forget_payment_count`), was saved without a count although the day had been counted before, or is left from a refused count. An unchanged total changes nothing. Nothing is asked either when the amount is the total or exactly that online part. Cancel, and a tap that fails, leave the form as it was. | `onlinePaymentsCount.ts` (`onlinePartInEntry`, `onlinePartInTerminal`, `withOnlinePayments`, `fillChoice`), `api/daily-cash/online-payments/route.ts` (`inEntry`), `migrations/239_payment_day_counts.sql` | `src/lib/onlinePaymentsCount.test.ts` (random sequences too), `src/app/api/daily-cash/online-payments/route.test.ts`, `src/lib/supabase/paymentDayMigration.test.ts`, `e2e: payments.spec.mjs` |
| CASH-R57 | `POST /api/daily-cash/online-payments` `{clubId, date}`: 401 signed out (the form says to sign in again), 400 malformed or a date after the club's business today, 403 for anyone but a member of that club with `daily_cash` who may write, 409 for a collected day or an entry this role may not edit any more (the save's own rules, CASH-R45 and R46), before any payment is read with the service client. It answers totals per service, never a payment. | `api/daily-cash/online-payments/route.ts`, `dailyCashApi.ts` | `src/app/api/daily-cash/online-payments/route.test.ts`, `src/lib/dailyCashApi.test.ts` |
| CASH-R58 | While Terminal holds a count's money, the save names that count: otherwise the day would end at another moment than the amount was counted to. The only exception is a figure the person typed. The save names its count (`payment_count_id`, `paymentCountId` in the PATCH) only while one is in use; every other save is written as before and works on a database without the column. Reset, another date or club, a cleared Terminal, or a loaded entry replacing the form drops it, with any answer still on its way; editing the amount keeps it. The database refuses a count of another club or date, one already used by another save, or one that no longer begins and ends where its day does (CASH-R60): then nothing is saved, and Save stays blocked, with the reason, until Count succeeds or the person changes Terminal by hand (or resets the form); counting again then asks, and offers no Add (CASH-R56). | `useOnlinePaymentsCount.ts`, `DailyCashPage.tsx`, `migrations/239_payment_day_counts.sql` | `src/lib/supabase/paymentDayMigration.test.ts`, `src/app/api/daily-cash/route.test.ts`, `src/lib/onlinePaymentsCount.test.ts`, `e2e: payments.spec.mjs` (naming, cleared Terminal, a refused count and what the next day then counts) / gap (change of date) |
| CASH-R59 | A count older than 15 minutes is taken again at Save. The same total goes on; another one is shown with the amount Terminal would get (the online part exchanged, the rest kept) and saved only when confirmed, and only while the form is still on that date and club. When Terminal is below the earlier total it was typed over: it is saved as typed, without a count, and the person is told. Declined: nothing is saved and the earlier count stays in use. If it cannot be counted again nothing is saved yet, and the error says so; the earlier count stays in use, as it still is what the amount was filled from, and the next Save names it without counting again. | `onlinePaymentsCount.ts` (`checkRecount`), `DailyCashPage.tsx` | `src/lib/onlinePaymentsCount.test.ts`, `e2e: payments.spec.mjs` |
| CASH-R60 | A day's online payments run from the close of the day before to its own close, also when that is after the club's start hour the next morning, and everywhere they are shown. A day closes (1) where the next day's saved count began, else where its own saved count ended; (2) else when its entry was first saved, if that is after the day's normal start, at most 12 hours after its cutoff and at least an hour from the closes of the days beside it; (3) else at its cutoff, the start hour of the next day. So days entered together or days later end at their cutoffs. Each payment is in exactly one day, and a saved count keeps its payments whatever is counted, saved by hand, deleted, moved or saved again on any day. A new count runs from the close of the day before to the tap; after the cutoff, to the close of a day that has its entry, or to the cutoff when the tap is too late to be a close. The database checks a count under one lock per club when it is made and again when it is saved. An unsaved count changes nothing; an edit never moves the first save, and a save without a count takes no lock and is never refused for this. Deleting the entry, or moving it to another date, removes the count of the date it leaves; a moved entry keeps when it was first saved, a new one after a delete does not. | `calculations/paymentDays.ts`, `usecases/onlinePayments.ts`, `migrations/239_payment_day_counts.sql` (`payment_day_count_fits`) | `src/lib/calculations/paymentDays.test.ts`, `src/lib/usecases/onlinePayments.test.ts`, `src/lib/supabase/paymentDayMigration.test.ts`, `e2e: payments.spec.mjs` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R38 | Bar sales tile opens `closingStockHref(date)` (`/closing-stock?date=`). | `detailLinks.ts` | gap |
| CASH-R39 | Bar profit and Game Club profit tiles open `financialAnalysisHref(<date's month>)`. | `detailLinks.ts` | gap |
| CASH-R40 | The "Created <time> by <name>" line in the form header opens `reportsHref(dayRange(date), { category: 'income' })`. | `detailLinks.ts` | gap |
| CASH-R41 | Month to date opens `reportsHref(rangeThrough(monthRange, businessToday), { category: 'income' })`, the month's income cut at today. | `DailyCashPage.tsx` | gap |
| CASH-R42 | Each link is set only when `canAccessPath` allows the target page; otherwise the figure is plain. Average, projected and days entered stay plain. | `DailyCashPage.tsx` | gap |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R43 | Only members with `daily_cash` reach `/daily-cash` or `/income`; the shell sends others to an allowed page. | `permissions.ts` | `src/lib/permissions.test.ts`, `e2e: AUTH-003` |
| CASH-R44 | Every read and write is scoped to the selected `club_id`; RLS is the boundary (owner delete only, 032/036; author integrity, 084). | `DailyCashPage.tsx`, `route.ts` | `e2e: AUTH-002` (shell) / gap (this page) |
| CASH-R45 | Admin edit window: 15 minutes from `created_at` (`canEditEntryForRole`); admins see a live badge with the deadline and an m:ss countdown; after it the fields lock with "entry locked". Owners see no edit-window badge or note and can always edit. Viewers cannot edit. | `time/editWindow.ts` | `src/lib/time/editWindow.test.ts` |
| CASH-R46 | A date whose money was collected (`useCollectedDay`, migration 097) is closed to everyone: danger alert "day closed", fields and delete disabled; the database refuses it too. | `useCollectedDay.ts` | `src/lib/supabase/collectedDayLockMigration.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| CASH-R47 | Loading: header stays, body is `DailyCashSkeleton` in one column: the form card (date line, a row of field blocks with a button block under Terminal, a one-line comment block, a footer with a total block and a button block), the summary card with three tiles in a row (`sm:grid-cols-3`) if allowed, then the month glance if allowed; `loading.tsx` uses the same skeleton. The month glance has its own body skeleton. | `DailyCashSkeleton.tsx` | gap |
| CASH-R48 | Failed day load: `LoadErrorAlert` with retry; no saved entry, total or month glance is shown (unknown, not zero); fields disabled. | `DailyCashPage.tsx` | gap |
| CASH-R49 | Failed summary load alone: a retryable alert where the day summary would be (under the form); the cash form stays usable. | `DailyCashPage.tsx` | `src/lib/supabase/dailyCashSummary.test.ts` (loader) / gap (UI) |
| CASH-R50 | Month glance load error shows its own retry; no entries shows "no entries"; all days entered shows "all entered". At most 10 missing chips, then "+N more". | `DailyCashMonthGlance.tsx` | gap |
| CASH-R51 | Money uses `formatCurrency` / `Money` with "UZS"; dates use `formatDateOnly`, `formatDateTime`, `formatDateShort`, `formatYearMonth` in the app locale; all copy in en, ru, uz. | `DailyCashPage.tsx` | `e2e: I18N-003` (format, other pages) / gap |

## Links into this page

- Sidebar, phone bottom bar (NAV-002) and command palette (`commands.ts`).
- `/income` redirects here.
- Test checklist: "cash missing" checks link to `/daily-cash`.
- No page passes a date: the page reads no query parameters.

## Test coverage gaps

1. CASH-R44 / R45 / R46: e2e that an admin edit after 15 minutes and any edit on a collected day are refused by the database, not just the UI.
2. CASH-R26 / R32: e2e that a new entry inserts once (one POST) and a duplicate date shows the duplicate error.
3. CASH-R38 to R42: e2e that each tile and Month to date open the right link, and are plain for a member without the target page.
4. CASH-R30: e2e that the owner deletes with confirm and the admin sees no Delete.
5. CASH-R20 / R21: unit test of the rollover rule in the page (untouched form moves, dirty form stays) and an e2e club switch on this page.
6. CASH-R34: e2e that a calendar day or missing chip opens the date and asks before discarding input.
7. CASH-R48 / R49 / R50: component tests of the load-error, summary-error and empty states.
8. CASH-R35 / R36: e2e that the expense and shortage buttons open the shared forms and refresh the profit tile.
9. CASH-R15, R47: component tests of the donut filtering and skeleton shape.
10. CASH-R58, R59: e2e of a change of date or club while the button counts, and while the "changed" dialog is open.
