# Audit second pass: fixes for the serious (S1) findings

Source: the 28 Nov 2026 page-by-page audit (Claude Doc "Finance app audit,
second pass"). The user said "Do it" for all nine S1 items. Each slice below is
independently buildable and shippable and leaves `main` working. Re-verify each
finding in the current code before changing it. No slice changes how money is
stored; only slice 7 changes a payroll figure and it waits for the user's yes.

## Slice 1. Closing stock: an old page cannot erase newer counts

Problem: on the open (today's) day `persistStockCounts`
(`src/app/(dashboard)/closing-stock/ClosingStockPage.tsx`, ~line 561) sends
every product row. `save_closing_stock_counts` (latest in migration 164) has no
version check, so a sheet loaded at 10:00 and saved at 12:00 overwrites a
write-off recorded at 11:00 on `/write-offs` (adjustment back to 0, sold
quantity and bar income up). An admin with the same stale sheet is refused
with `errorAdjustmentOwnerOnly`, which does not say why.

Fix (client only, no migration):

1. Whenever the selected day already has saved counts (open day or past day),
   send only the rows the user changed (`changedClosingStockRows` against the
   loaded snapshot), as past days already do. A day with no saved counts is
   still saved whole. Products without a saved row count as changed.
2. Right before saving, re-read the day's saved rows for the products being
   sent (one club-scoped query). If any of them differs from the snapshot the
   page loaded (`closingRowFingerprint`), do not save: show an inline error
   "These counts changed since you opened the page (product names). Reload to
   see them." with a Reload action, and keep the user's typed values in the
   draft. Same for the bulk update path (`handleBulkStockSave`).
3. Copy in en/ru/uz (`closingStock.*`).

Tests: unit tests for the row selection and the staleness comparison in
`src/lib/closingStock.test.ts` (pure helpers; put new logic there). Existing
`e2e/` closing-stock specs stay green; add a case only if cheap.

## Slice 2. Expense and exchange forms offer only money in the till

Problem: `ExpenseRegistrationForm.tsx` (`heldBy`, game_club source) and
`src/app/(dashboard)/reports/ExchangeForm.tsx` limit by
`get_expense_method_balance(s)` (month balance, migration 136/184), which has
no `money_collections` term and ignores day timing. The triggers that also
run (`expenses_never_negative` 169, `money_exchanges_never_negative` 146/169)
check the day-by-day till, so the form offers money the database refuses.

Fix (client only): for a Game Club expense paid from the till, and for the
"from" side of an exchange, the limit is `min(month method balance, till on
the form's date)` where the till comes from `get_collection_balances(club,
date)` (`fetchCollectionBalances`, already loaded in the expense form for the
collected source). Put the min in a pure helper (e.g. in
`src/lib/calculations/collectedMoney.ts`) with tests. If the till read is
unavailable (null, older DB) fall back to today's behaviour. The shown
"available" text uses the same number. No copy change unless the form names
the limit; if it does, keep the wording.

## Slice 3. Owner Profit "Left to take" counts each side from zero

Problem: `MoneyTakenPage.tsx` (~line 360-365) sums signed `side.available`, so
Game Club 1 000 000 and Bar −300 000 shows 700 000 though "All" lets the owner
take 1 000 000; the split bar (~1057-1076) draws 143% / 0%; withdrawn share
uses the same sum. Also the PlayStation card (~1194-1212) shows its raw
balance without the Game Club cap the form applies
(`availableForPaymentMethod`).

Fix: headline left to take = sum of `max(0, side.available)` (the same as the
"All" limit, `allSourcesWithdrawable`); the split bar and legend use the
clamped values; when a side is negative show it on its own card as it is
today (no hiding). PlayStation card shows `availableForPaymentMethod` for
PlayStation (the withdrawable amount). Keep the earned/withdrawn sums as they
are (the owner-approved exception in domain-finance.md). Pure helper + test in
`src/lib/calculations` if logic is added.

## Slice 4. AI assistant keeps club and bar money apart

Problem: `src/lib/assistant/prompt.ts` (~19, 29) defines income as computers +
PlayStation + bar sales + new debts and profit as a combined figure, against
the never-add-club-and-bar rule; it mentions a "total" row the money dataset
does not have. Dataset keys `gameClubLeft`/`barLeft` mean accounting profit in
the summary/daily datasets (`datasets.ts` ~100, 114, 186, 190) but money left
in the money dataset.

Fix: rewrite the definitions per side exactly as domain-finance.md states
(Game Club income, expenses, profit; Bar sales, cost, expenses, profit; never
a combined figure; say so explicitly). Rename the profit keys in the summary
and daily datasets to `gameClubProfit`/`barProfit` (and any consumer/tests).
Explain that summary Game Club expenses include reserve-paid purchases while
the money dataset's expenses are only what left the till. Remove the "total"
instruction. Update `src/lib/assistant` tests.

## Slice 5. One meaning for "Game Club expenses", taps that land on the number, one "average per day"

5a. "Game Club expenses" (audit X1). Today: Dashboard, Financial Analysis,
Daily and Monthly report count every non-bar expense including reserve-paid
and dollar expenses (`totals.gameClubExpenses`); the Reports card
(`sumGameClubPaidExpenses`, `moneyReport.ts` ~213) leaves those out; money
details' "deductions" adds net reserve deposits under the same label.
Decision: "Game Club expenses" everywhere means every Game Club expense
(profit view, the Dashboard number). On Reports the card shows that total,
with a second muted line "Not from the till: X" (reserve and dollar
purchases) when X > 0, and "Game Club left" stays collected − till expenses
(its helper says so). The card's tap list then adds up to the card. Money
details: the deductions line is labelled for what it holds ("Expenses and
reserve moves") with expenses and net reserve moves shown separately. Keep
the formulas in `src/lib/calculations`; no change to money left.

5b. Taps (audit X2). Every tappable figure opens a page where that same
number is visible for the same period:
- Game Club income (Dashboard, Monthly report) → Reports income for the range
  (`reportsHref(range, { category: 'income' })`, as the Daily report does).
- Game Club / Bar profit (Dashboard, Daily cash tiles, Closing stock "Bar
  profit", Financial Analysis scorecard) → Financial Analysis for that month,
  as the Daily/Monthly reports already do.
- Bar "Spent" and cost of goods sold → Financial Analysis month (or plain if
  nothing shows it).
- Owner Profit hero "Earned" → make it plain (no page shows the combined
  cash-based earned); the per-side cards keep their links.
- Daily cash "Month to date" → Reports income for the month.
- Money details opened from a current month uses `to` = business today, not
  month end.
Use `src/lib/detailLinks.ts` builders and `pathIfAllowed`/`canAccessPath` as
the dashboard does.

5c. Average per day (audit X3). Money details' "average per day" of collected
money uses the shared rule (`getAverageIncomeDayCounts` in
`dashboardMetrics.ts`) so it equals the Dashboard's average daily income for
the same range; the second "average per day" (money left per listed day) is
renamed "Money left per day" or removed if it only confuses.

Copy for every changed label in en/ru/uz together. Update skeletons only if a
tile's shape changes (a second line counts). Update unit tests for changed
helpers and `e2e/` specs that read these labels or links.

## Slice 6. Debts: date filter and dated links

Problem: `/debts` reads all-time; `debtsHref()` carries no date; Daily report
"Debt income" (one day's new debt principal) and Dashboard "Active debts on
31 Oct" both open today's all-time list.

Fix:
- `debtsHref` accepts an optional `{ from, to }` (debts added in a range) or
  `{ asOf }` (open on a date). Debts page reads `from`/`to`/`asOf` from the
  URL (validated with `isoDateParam`).
- With `from`/`to`: a period strip at the top ("Added 12 Nov: 2 debts, 300
  000") listing the debts whose `date` falls in the range, paid or not, with
  their current remaining; a clear control removes the filter.
- With `asOf`: "Open on 31 Oct" total and list computed with the same
  `debtsOpenAsOf` rule the dashboard uses (`dashboardSnapshot.ts` ~53), from
  debts and payments, never rewriting history.
- Without params the page is unchanged. Daily report debt income →
  `debtsHref({from: day, to: day})`; Dashboard past-month active debts →
  `debtsHref({ asOf: range.to })`; current month stays plain `/debts`.
- Pure filtering in `src/lib/calculations` (or `debt.ts`) with tests; copy in
  three locales; `e2e/` debts spec if it checks the URL.

## Slice 7. Salary KPI on Overall profit counts every salary (needs the user's yes)

Problem: `src/lib/calculations/salaries.ts` (~201-224) adds back every salary
payment from the pool (`paidFrom(source)`) but subtracts only the group's own
fixed pay, so salaries of staff on another basis or pool vanish from the
profit base. Help text says "after all salary costs". Do not build until the
user confirms; the fix is to subtract the paid-but-not-in-group salaries (or
add back only the group's own payments), with tests showing the 909 091 case.

## Risks

- Slices 1 and 2 change what a save accepts on the client only; the database
  stays the authority.
- Slice 5 touches many pages; keep it to labels, links and the one money
  details average.
- No migrations in slices 1-6.
