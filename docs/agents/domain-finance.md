# Finance domain guide

Read this before changing dashboard totals, reports, owner money, Telegram
finance output, or the meaning of an accounting field.

## Sources of truth

| Concept | Current ledger |
|---|---|
| Game-club collections | `daily_cash_entries` |
| Bar sales and cost of goods sold | `daily_stock_counts` |
| Inventory cash outflow | `stock_purchases` |
| Operating expenses | `expenses` |
| Customer debt principal | `new_debts` |
| Cash collected from debts | `debt_payments` |
| Owner money taken | `owner_withdrawals` |
| Money moved between methods or into dollars | `money_exchanges` |

The older `income_transactions`, `expense_transactions`, and `cash_movements`
tables are retired ledgers. They remain readable for history but must not accept
new application writes.

Every row above is club-owned. Always scope reports and mutations by `club_id`.

## Canonical formulas

Use the implementations under `src/lib/calculations`; these definitions explain
their intent but are not a second implementation.

```text
gameClubIncome = cash + terminal + qr + card + playstation + debtIncome
barSales       = sum(daily_stock_counts.bar_income)          -- sold units only
barCost        = sum(daily_stock_counts.bar_cost)            -- sold + promo giveaways, at cost
gameClubProfit = gameClubIncome - gameClubExpenses           -- expenses paid from game_club
barProfit      = barSales - barCost - barExpenses            -- expenses paid from bar
```

`qr` is `daily_cash_entries.qr_income`: Click, Payme and Beepul payments, apart
from Terminal from the club's start date `clubs.qr_income_from` on (migrations
243 and 244, `docs/plans/daily-cash-qr-field.md`; null, as for every club until it is
set, is off). On those days Terminal is typed without them.

Terminal comes from the approved photos of the card terminal's reports from the club's start
date `clubs.terminal_reports_from` on (265, CASH-R79 to R83; null is off, and Terminal is typed).
`terminal_kind` `missing` is a day without an approved report: `terminal_income` is 0 there, and every
total counts it as 0. That there is no report is said beside the 0 (`isTerminalMissing`) only on Daily Cash
(the form and the month glance), in Reports (the day's header, its income entry, the close dialog), in History,
and in Telegram (the save message, the change notices, the 08:00 report). Everywhere else (Dashboard, Analysis,
Day and Month reports, the owner money bot, the assistant, MCP) such a day reads as a plain 0. It can be closed (275), and a photo approved
after that fills it: the late amount is that day's own Terminal money in the till, not collected (CASH-R84).

- `qr_income` null is never a 0. `qr_kind` null: the day has no QR field. `qr_kind`
  `auto` without an amount: the payments could not be counted yet
  (`isQrUncounted`), and the day's income is without them until a later save counts
  them; surfaces say so.
- `auto` (every payment group of the club was linked by the day's own start, CASH-R71)
  is set by the database alone at the first save; `manual` is typed. Every total treats
  the two the same.
- **Whose "money left" QR is: Terminal's.** That is our default, because the owner did
  not answer the bank account question; it is not their final decision. It is one choice in one place on each side: `QR_MONEY_METHOD` in
  `src/lib/calculations/qrMoney.ts` and `qr_money_method()` (244). Change both, in one
  change; `qrMoney.test.ts` fails while they differ, and `qrIncomeTotals.test.ts` proves
  that nothing else decides it. Moving QR to cash, card or PlayStation needs no more. A
  "QR left" of its own is a larger change: QR would have to become a payment method that
  an expense, exchange, collection or withdrawal can name, with its own `collections`
  and `reserve_moves` rows.
- Where a day's or a period's income is listed by method, QR has its own line beside
  Terminal, which is without it (`shownMethodMoney`, `splitQrFlow`; Reports' day header
  and entry sheet, the 08:00 report's day, the day collected notice, Financial Analysis'
  money in). Expenses and exchanges stay on Terminal, so its line may be below 0 and
  QR's never pays anything. Money left that is spent, collected or moved stays one
  figure, "Terminal + QR code".
- Anything that adds the methods of a cash entry reads `qr_income` too: two tests fail
  when a function of the database or a module reads `terminal_income` without it.

The game club and the bar are separate businesses. **Never add their money
together**: there is no combined income, combined spending, combined profit, or
share of a club + bar total, in the app, reports, assistant data, or Telegram.
Show each side's figures side by side instead. The one exception, at the
owner's request, is the Owner Profit headline: above the Game Club and Bar cards
it shows the month's remaining, earned and withdrawn owner profit of both sides
added together. `totalExpenses` (every expense,
whichever money paid it) exists only for expense-category breakdowns.

Money is rounded to the tiyin (2 decimals) once, at the end of each figure,
by `roundMoney` (`src/lib/calculations/roundMoney.ts`; decision D6, 14 Dec
2026). `buildClubMoney`, `calculateDashboardTotals`, `buildMoneyReport` (totals,
method breakdowns, days) and the Telegram month money round their results with
it, so two surfaces that add the same rows in a different order, or in SQL,
show the same number. A period's total is computed in one pass over its rows
(the Monthly Report's totals too, MR-R06), never by adding day figures that
are already rounded: those can be a tiyin off, so a day column added up may
differ from its total by a tiyin. Do not add a second rounding helper.
Whole-sum rules of forms and limits (`wholeSums`) are a different rule.

Average daily income has one definition (`getAverageIncomeDayCounts` in
`dashboardMetrics.ts`), used by the dashboard and financial analysis: each side
divides its period income by the days from the range start through its own
latest entry in the range (game club: latest daily cash entry or new debt; bar:
latest stock count), or the full range when it has none.

Financial analysis labels `income - spent` per side as **Profit** (accounting
profit, after bar cost of goods sold). The dashboard's "Money left" is cash left;
do not label one as the other.

Financial analysis has two tabs. **Monthly** analyses one calendar month and
compares it with the previous month (the same days of it while the month is in
progress). **Overall** covers every month since the club's first ledger row:
each side's all-time profit, month-by-month history (`buildMonthlyAnalysis`,
`buildOverallSummary`) and, for users with `owner_profit` access, each side's
owner profit earned, withdrawn and left to take, summed over the months by
`sumAvailableMoneyResults` from the same `loadOwnerProfit` read as Owner Profit.
Owner profit is cash-based, so its "earned" differs from accounting profit.
Its all-time left to take (`sumOwnerBalances`) counts money carried out of the
current month: the receiving month is not listed until it arrives.

`debtIncome` in financial reports represents new debt principal for the period.
Debt payments are collections used in retained/available game-club money; do not
count the same cash as both new income and collection without checking the
specific report definition.

A day has two named Game Club figures (decision D8, 14 Dec 2026), both from
`dayIncomeAndReceived` (`src/lib/calculations/dayIncome.ts`) and never mixed:

- **Income** (earned) = the daily cash entries' methods + PlayStation + the
  principal of the debts written that day.
- **Received** (money in) = the daily cash entries' methods + PlayStation + the
  debt payments received that day.

The Dashboard's day sheet shows Income with Received under it (naming the debts
paid back inside it); Reports' day header shows Received with "On debt" for the
debts written that day. Both views read the same function, so a debt day and a
debt-payment day show the same two numbers on each. Period totals are unchanged:
a period's income is still `gameClubIncome` (with `debtIncome`) and its money in
`totalCollected`.

Promo giveaways (migration 078, see `inventory.md`) are units handed out free:
no income, cost included in `barCost`, repeated in `giveaway_cost`.

Accounting profit and available cash answer different questions:

- Cost of goods sold (`barCost`) reduces accounting profit.
- Inventory purchases are cash outflow and reduce bar cash left only on or after
  `STOCK_PURCHASE_DEDUCTION_START_DATE` (`2026-07-02`). This historical cutoff is
  defined in `src/lib/calculations/barMoney.ts`; do not duplicate or casually
  change it.
- An expense reduces the source selected by `payment_source`: `game_club` or
  `bar`.
- A Game Club expense can also be paid from PlayStation money (`payment_method =
  'playstation'`, migration 114, `expensePaymentMethods`). It is always offered,
  not a configurable club method, and a Bar expense cannot name it. It reduces
  the PlayStation balance, not card. Payroll payments and a plan's usual method
  do not offer it.
- An expense can be paid from the owner reserve's **USD account**, the dollars
  bought through money exchanges (`payment_method = 'usd'`, migrations 124,
  143). The person enters the dollars only; nobody types a rate. The database
  counts it at **what its dollars cost** (migration 184, `dollar_cost_rate`,
  trigger `expenses_at_dollar_cost`): the average purchase price of the dollars
  held just before it,

  ```text
  usd_rate = round(sums value of the dollars held / dollars held, 2)   -- cost per dollar
  amount   = round(usd_amount × usd_rate)
  ```

  where the sums value is the reserve's `'usd'` bucket (sums paid for dollars −
  sums received for dollars − every dollar expense's `amount`, all time) and the
  dollars are bought − sold − spent. So `usd_rate` means cost per dollar, not a
  market rate, and spending dollars never moves the average price of the dollars
  left; only buying or selling does. Whatever rate a client sends is ignored for
  a signed-in user (service-role seeds and migrations keep what they pass). A
  backdated dollar expense is priced at today's cost, the all-time basis the
  dollar limit uses. With no dollars held the balance trigger refuses it
  (`INSUFFICIENT_BALANCE`); with dollars held but no positive sums value the
  cost is unknown and it is refused (`dollar_cost_unknown`). Profit and expense
  totals count `amount` in UZS. It lowers the dollars held (`heldDollars`,
  `dollarsForMonth`), never cash, terminal, card or PlayStation, and its method
  cannot be corrected afterwards. Wherever it is shown (Reports entry details,
  Reserve history, Telegram) it leads with its dollars (`$90`); the app adds
  "Counted as 1 082 003 UZS · cost 12 022.26 per $1" beneath, and the Telegram
  notices name the account ("Долларовый счёт") and no sums figure.
- A manual Game Club expense cannot spend more than its method holds
  (migration 125, `expense_method_balance`). A UZS method holds its Reports
  "left" for the expense's month: collections plus debt payments, minus Game
  Club expenses paid that way, plus or minus exchanges. Dollars hold every
  dollar still held. The database trigger enforces it for application users,
  including method or date corrections, and for payroll too (146). A bar expense is
  limited by the bar till instead (255, below).
- Terminal money, QR money inside it included, is spent by the owner only,
  whatever source it is paid from (262, `guard_terminal_spending`). Others may
  still collect it and exchange into it.

```text
barCashLeft = barSales - qualifyingStockPurchaseCost - barExpenses
```

## Bar: three figures

The bar has three figures, each with one definition and one home
(`buildBarSummary` in `src/lib/calculations/barSummary.ts`, loaded by
`loadBarSummary` in `src/lib/usecases/bar.ts`; docs/plans/one-bar-use-case.md):

```text
bar profit           = sales - cost of goods sold - bar expenses (every one paid from bar money)
bar left for period  = sales - stock bought (from 2026-07-02) - expenses the bar paid
                       - the bar's net deposits into the reserve
in the bar till now  = get_collection_balances(club, today).bar.shown_till   -- since 2026-12-01 and what was carried into it, not the period
```

Reports' "Bar money now" card (REP-R96, `loadBarMoneyNow`) is not a fourth
figure but the bar's cash today from two that exist:

```text
bar money now  = collected bar money held (bar.collected) + in the bar till now
till short by  = how far the till's running sum through today is below zero (`barTillShortfall`),
                 read (get_bar_till_breakdown) only when the till shows 0; under one sum is none
bar money now  = collected bar money held - till short by        -- when the till is short
```

Its parts are rounded to whole sums before adding (`barMoneyNowFigures`). An
unknown shortfall gives no total: the card is then the till alone. Everywhere
else the till stays floored at zero.

"Expenses the bar paid" leave out the ones the owner reserve paid (sums or
dollars, 156). The two period figures differ only by these lines, the
bridge `buildBarSummary` returns (each line rounded, a tiyin of residue put
into the largest line, so the lines add up to money left exactly):

```text
bar profit
- (stock bought - cost of goods sold)     stockNotSold (or soldFromEarlierStock when positive)
+ bar expenses the reserve paid           reservePaidExpenses
+ what collected bar money paid           collectedPaid (till rule only, below)
- the bar's net deposits into the reserve reserveNet
= bar left for the period
```

A day is the same function over the day's rows. Reports' day headers show a
fourth, day-only figure, "Bar till for the day" (`bar.tillForDay`, REP-R89),
the day under the till rule (`tillOnly`): what collected bar money paid,
expenses and stock, never left the till, so it is not taken off. It has its
own name because it is not "bar left for {period}": every other surface,
the bar money details of that same day included, counts collected-paid
spending as bar money spent, so with a one-day range the two can differ by
`collectedPaid` (and by the bar's reserve moves, which are per period). The
bar primitives in `barMoney.ts` are imported only by `barSummary.ts`
(guard R5).

The till now and the period's bar left are joined by a second bridge,
`buildBarTillBridge` (`src/lib/calculations/barTillBridge.ts`), loaded by
`loadBarTillBridge` (REP-R95, MD-R25, DASH-R52) from the period's figures a
page already has (the Dashboard's `data.bar`, the bar money details'
`loadBarMoneyDetails(...).bar`, `loadBarSummary`'s period for Reports' dialog,
which returns it as `tillBridge`) and "In the bar till now" as `loadBarTillNow`
read it. The till line stays its own read (one RPC, never throws, independent
of the period), so a failed period or bridge read never hides it. The bridge
reads the till rule (204, 217, 225, 230, 234: what the club carried over from
November, then a running sum from 2026-12-01 of
sales, minus stock bought not paid from collected money, each
purchase on its own day, counted or not, minus bar expenses not paid by the
reserve, dollars or collected money, minus bar reserve moves not from
collected money by entry date, minus owner bar withdrawals before 2026-12-04,
minus collections; floored at zero and capped by later days) against the
period rule above, through `get_bar_till_breakdown` as of the day before the
period, the period's end (when before today) and today, and
`get_collected_money_moves` for the period:

```text
in the till before the period            carriedIn (the running sum, before floor and cap)
+ bar left for the period                periodLeft
+ the period's part before 2026-12-01    beforeTillStart (the till never counted it)
+ carried over into 2026-12-01           carriedOver (234; a period that starts later has it in carriedIn)
+ what collected money paid              collectedPaid (expenses, stock, reserve deposits)
- taken by the owner from the till       withdrawals ("other money taken" for a member who cannot open /money-taken)
- collected from the bar till            collected
+ what moved after the period            afterPeriod (or datedAfterToday for a running period)
+ the till's floor and cap               other (one sum or more, only what nothing else explains)
= in the bar till now
```

In Reports' dialog alone (`tillShortfall`) a till that is short ends below
zero, in its shortfall, with no `other` line for the floor.

Both rules date a reserve move by its entry date (get_reserve_moves since
162, the till since 204), so the reserve has no line: the till's reserve
moves plus what collected money deposited must equal the period's, as its
sales and its spending (less what collected money paid) must match the
period's own rows, and its collections the period's bar collections in
collected money's moves; when they do not (a write between reads, rows the
member cannot see) the bridge is null rather than a guess.

Bar money taken in a period is `barMoneyTaken` (`collectedMoney.ts`): the bar
collections dated in it, not what they paid for since. It is `loadBarSummary`'s
`taken` (null when collected money cannot be read, never 0), the bridge's
`collected` line and the Collected page's own bar figure. Collected's "Bar for
{period}" card (COL-R69) calls `loadBarSummary` with `tillBridge: false`, which
only skips the bridge's reads.

Rounding: the ledger lines (periodLeft, collectedPaid, withdrawals,
collected) always equal their ledger. What is left under one sum
(the till keeps whole sums) goes onto carriedIn, else onto afterPeriod, else
is not shown, so the lines then miss the till by under one sum (1 December 2026 to
today, bar left 1 000.40, till 1 000: 1 000 over 1 000, no "other"). The line
that took it (else `other`) is set so the lines as shown in whole sums add up
to the till as shown.

## Owner available money

`src/lib/calculations/availableMoney.ts` calculates independent monthly and
source-specific buckets:

```text
gameClubEarned = gameClubCollections + debtCollections - gameClubExpenses
barEarned      = barSales - qualifyingStockPurchases - barExpenses
available      = earned - prior withdrawals for the same month and source
```

Positive money in another month or source cannot validate an over-withdrawal.
The database RPC `withdraw_owner_money_for_month` atomically validates and records
a custom positive amount for one month. For `all`, it allocates Game Club first,
then Bar, without overdrawing either bucket; the form caps `all` at the sum of
the two positive balances, a withdrawal limit only and never a figure shown as a
club + bar total. Money Taken shows each side's remaining, earned and withdrawn
separately (`AvailableMoneyResult` has no combined totals).
One owner-requested exception: each month row of the profit withdrawal
history shows the month's overall withdrawn total (Game Club + Bar), followed
by each side's own amount (`withdrawnBySourceForMonth`). It is the only place a
club + bar figure is displayed; keep it there and nowhere else. The legacy
`take_all_owner_money_for_month` remains available for older clients. Never
replace these RPCs with direct browser inserts.

Game Club withdrawals can be taken from one payment method
(`withdraw_owner_game_club_money_by_method`, migration 066). A method's
withdrawable amount is `min(method left for the month - method withdrawals,
Game Club available for the month)`; see `gameClubWithdrawalsByMethod` and
`availableForPaymentMethod` in `ownerProfitSnapshot.ts`. Withdrawals without a
method (older rows and `all`) are shown as unassigned, never guessed.

Unwithdrawn profit can be moved into the next calendar month
(`owner_profit_carryovers`, migration 071) through
`carry_owner_profit_to_next_month`; Game Club moves name a payment method and
land in the same method. A carryover is neither earnings nor a withdrawal:
reported earnings and withdrawn totals (including salary KPI on owner
withdrawals) are unchanged, while `available` becomes
`earned + carried in - carried out - withdrawn`
(`applyOwnerProfitCarryovers`). `delete_owner_profit_carryover` refuses when the
next month has already withdrawn or moved that money, and, for bar profit
carried into December 2026, when the bar till already collected or spent its
cash (234, "Collected money" below).

Migration 218 lets the owner say where a withdrawal physically comes from
(`ownerWithdrawalPools.ts`):

- **Month profit**: everything above, unchanged.
- **Collected money** (`withdraw_owner_money_from_collected`,
  `paid_from_collected`, `taken_on`): an ordinary withdrawal of that month
  (Game Club by method, or the bar from 1 December 2026) in every month figure, that
  also lowers collected money on `taken_on` (see Collected money). Its limit is
  `min(collected held for the line on the day and later, the month's
  withdrawable for that method or the bar)`, whole sums: exactly what the
  database enforces, with no share cap for the bar (below).
- **Reserve** (`withdraw_owner_money_from_reserve`, `source = 'reserve'`,
  no method): money out of the reserve's sums, dated the business today. It is
  no month's profit: it is never in withdrawn, left, carryovers or salary KPI
  (`buildOwnerProfitBalances` keeps it out of `withdrawals`; the database's month and
  method limits skip it), and lowers only the reserve (see Owner reserve).

What Owner Profit shows as left to take (its month card's top line, side panels
and payment methods, `buildOwnerProfitMonth`) is the month's balance with
collected money in it: money collected from the admins is not money the owner
took (the owner, 2 January 2027, for that page only). The collected part is
named beside it as a part of it, never subtracted.

The three pools never offer the same money. A withdrawal from month profit is
net of collected money (`monthProfitOutsideCollected`): per line, `max(0, the
month's withdrawable for the method or the bar - collected held for that line)`
in whole sums. The Game Club side is its left less its collected part, counted
once for that limit, its side card's collected row and the picker
(`gameClubCollectedPart` = `min(max(0, side left), sum over methods of
min(max(0, method left), method held))`), never below zero, and no method
offers more than that. Game Club collected money starts each month at zero and
is read on the month's withdrawal day; the bar's is one running balance, so it
is counted out oldest month first (`collectedHeldForMonth`,
`barCollectedShareForMonth`), and no month counts as collected more than it
could ever take from Collected. Walking the months from December 2026 (the first
month bar money can be collected in) up to the selected one,
`share(M) = max(0, min(max(0, M's bar left), unassigned, takeable(M) - earlier
shares))`, where `takeable(M)` is the collected bar money held from M's
withdrawal day (`collectedWithdrawalDate`) on, which is what
`get_collection_balances` gives for the bar on that day and what 218 lets M
take (a collected withdrawal is dated inside its month and
`assert_collected_never_negative` checks that day and every later one), and
`unassigned` is the balance on the business today less the shares already
given. The page reads each earlier month's withdrawal day and today
(`barShareReadDates`) in parallel beside the month's own read; only Month
profit's limit and the collected parts wait for those reads. With October 2 000 000, November
1 000 000 and December 3 000 000 left and 3 000 000 collected on 10 December,
the takeables are 0, 0 and 3 000 000, so October and November offer 2 000 000
and 1 000 000 from Month profit with nothing in collected money and December
offers 0 with 3 000 000 in Collected: nothing offered twice, nothing hidden.
Money collected in October and still held is October's share, and a later
month's takeable less that share leaves nothing to count again. The share only
decides what the page names as already collected and Month profit counts out; a collected bar
withdrawal keeps the database's limit. December may take the 3 000 000 from
Collected; afterwards the bar holds nothing collected, December has nothing
left, and October and November still offer 2 000 000 and 1 000 000 from month
profit. Each offer is at most the month's left and the
database refuses a withdrawal above it, so one withdrawal never takes more than
the month's left; once booked, the month's left (and both pools' offers) goes
down. The method picker, "Take all", carry, the single "Put into reserve" and
"Put all in" use that figure, while collected money is its own
pool. "All" is not offered while any line of the month holds collected money:
its RPCs walk each line's whole balance and would book collected money as
month profit. Earned, withdrawn, `available` and every database limit are
unchanged (the RPCs still accept up to the month's whole withdrawable, and a
collected withdrawal up to what collected money holds from its day on, with no
share rule).

## Planned expenses

`expense_presets` (migration 091) is each club's own list of recurring costs
(Electricity, iCafe, Server maintenance, ...) with a monthly planned amount and
one money source. Staff pick a preset in the expense form and type the amount,
or leave it empty to use the monthly amount (a typed 0 is refused);
the expense stores `preset_id`, with the preset's category and source. It is an
ordinary expense in every total. Financial analysis compares plan with actual
per side through `buildExpensePlanSummary` in `expensePlans.ts`: the plan for a
range is each month's amount times the share of its days in the range, actual
is the sum of linked expenses. Unlinked expenses never count against a plan.
Archived presets keep their linked history but have no plan. Editing a monthly
amount changes the plan for past ranges too (there is no plan history).
Once a payment links to a preset, its category and money source are fixed
(migration 093), so linked payments never move to the other side's plan.
The preset category check must list every manual expense category;
`migrationReplay.test.ts` fails when it drifts from `expenses_category_allowed`.

## Required notes

Every new manual spending entry carries a note of at least 3 words (`MIN_NOTE_WORDS`
in `src/lib/entryNote.ts`): expenses, money exchanges, new debts, debt payments
and owner withdrawals. Forms use `NoteField` + `useEntryNoteGuard` (a popup and
a live "2 of 3" count), `/api/expenses` and `/api/exchanges` answer
`NOTE_REQUIRED` (400), and migration 108's `require_entry_note` insert trigger (3 words since 163)
refuses the rest (SQLSTATE 23514, hint `note_required`, `isNoteRequiredError`).
Payroll expenses (`salary_entry_id`), daily income, stock purchases and profit
carryovers are exempt. Existing rows with short notes stay valid.

## Money exchanges

`money_exchanges` (migration 092) moves Game Club money between cash,
terminal and card, or into and out of US dollars at a rate the user types
(UZS per $1). An exchange is neither income nor an expense: collections,
expenses and profit are unchanged. The "from" method loses `from_amount`, the
"to" method gains `to_amount` (`exchangeNetByMethod` in `moneyExchanges.ts`,
applied inside `calculateGameClubMoneyLeftByPaymentMethod`). Dollars are a
separate holding shown as their own Reports card and are never added to a
UZS total. Game Club money left (Reports, day totals, dashboard, money details,
Telegram, the assistant) is unchanged by exchanges: the method cards show where
the money sits, so with dollars bought they sum to less than the headline. The
monthly analysis payment-method panel shows the same per-method money
(`buildPaymentMethodFlow`), with the exchanged amount on its own line.
The form takes dollars and rates with two decimals (`DecimalInput`); UZS amounts
stay whole.
A rate gain or loss on dollars is not profit and is not counted.

Owner per-method withdrawal limits follow exchanges: the 092 version of
`owner_payment_method_earned_for_month` includes them, and Money Taken adds
them to the 050 snapshot balances with `withExchangesByMonth`. Dollars cannot
be withdrawn. Game Club profit is unchanged by a dollar purchase, so Money Taken
shows the difference as its own row under the methods (`dollarsForMonth`): the
UZS actually moved in that month, plus the dollars still held. That figure is
never a conversion at a current rate. Members with the expenses feature record
exchanges through `record_money_exchange`; only owners delete
(`delete_money_exchange`), which also removes the club-group Telegram message.

## Cash shortages

A cash shortage (`cash_shortages`, migration 135) is money that should be in
the till but is not: stolen, handed over short, or unknown. It is recorded by
an owner from Daily Cash or Owner Profit and writes one ordinary expense in the
`shortage` category, on the shortage's date, side (`payment_source`) and method.
So every existing total already loses it: dashboard money left, reports, the
method balances and Owner Profit withdrawal limits, accounting profit, salary
KPI profit and the daily Telegram report. There is no second formula; do not
subtract shortages again anywhere.

Part of a shortage can be taken back from the responsible employee's salary as
a salary fine that names it (`salary_entries.cash_shortage_id`). Recovery lowers
what payroll pays out; it never edits the shortage. Actually lost = amount -
live recovery fines (`summarizeCashShortages` in `cashShortages.ts`). Owner
Profit lists each month's shortages per side with missing, recovered and
actually lost. Shortages are never added across Game Club and Bar.
A new shortage is posted once (through `/api/cash-shortages`) to the club's
owners-only Telegram group (`TELEGRAM_<TARGET>_OWNER_CHAT_ID`), never to the
club group that admins read; without that group nothing is sent.

## A closed month

An owner can close a month that is over (migration 278, Owner Profit). Nothing
that makes its result changes from then on: no entry, count or charge is added,
corrected or deleted in it. Money still moves (collections, the reserve,
withdrawals, carryovers), because none of that is part of the result. No figure
is stored: a closed month is computed from its rows like any other.

## Bar shortages charged to employees

A bar shortage (missing stock, see `inventory.md`) can be charged to employees
as a debt (migration 215). It is not a fine and not an expense: each person's
share is a `salary_entries` row of kind `shortage_charge` with no expense and
no cash move, counted with employee loans in what they owe.

Since migration 228 (owner's rule, 17 Dec 2026,
`docs/plans/shortage-charge-bar-cost-credit.md`) a charge takes its money off
bar cost of the write-off's day, and the shortage part of a repayment from
salary is a salary cost in profit. Together they raise profit by exactly the
write-off cost recovered, never more, and no figure counts the money twice:

```text
row write-off cost  = daily_stock_counts.writeoff_cost              (141, at cost)
charged money(row)  = sum of live lines on the row of
                      charge.amount x line.amount / sum(line.amount of that charge)
charge_credit(row)  = round(least(charged money(row), writeoff_cost), 2), 0 or more
bar_cost(row)       = (sold + giveaway) x cost_price + writeoff_cost - charge_credit
bar_profit(row)     = bar_income - bar_cost

owes(employee)      = live loans + live shortage charges - live loan repayments
recovered(charge)   = its share of the employee's live repayments, matched to
                      their loans and charges oldest first (recoveredByCharge)
shortage repaid from salary (repayment r, loan_repaid_from = 'salary')
                    = the part of r paying back shortage charges
                      (shortageRepaidByRepayment; the loan part is as before)
accounting profit of side S, on r's date  -= that part      (shortageSalaryRows)
  S = the side of the employee's latest live salary payment on or before r,
      else the Game Club
money left, tills, method balances, collected money, owner money, KPI,
earned, salary balance = unchanged by a charge or by its repayment
```

- The credit lives in the database: `bar_cost`/`bar_profit` are stored net of
  `charge_credit`, so every reader (snapshot RPCs, `get_bar_product_sales`,
  repositories, Telegram, assistant) shows the same figure without
  subtracting anything. Never subtract `charge_credit` again on read.
- "Charged to staff" (`barChargedToStaff`, `bar.chargedToStaff`, the sum of
  `charge_credit`) is shown as its own line wherever bar cost is shown, and
  the bar bridge's `stockNotSold` uses the cost before the credit.
- "Repaid from salary (shortages)" (`gameClubSalaryRepaidShortages`,
  `barSalaryRepaidShortages`, expense-category key `salaryRepaidShortages`)
  is a salary cost with no cash: it lowers its side's profit only (like
  reserve-paid expenses, 156) and is never mixed with cash `salary`. Without
  it the money would count twice: once as the credit, once as salary cash not
  paid.
- A repayment "to the owner" adds no salary line: the credit stays, and the
  cash went to the owner outside the tills, as before.
- Owner Profit's write-offs card shows loss at cost W, charged to staff -C,
  left in bar cost W - C and repaid so far R of C (`monthShortageChargeTotals`,
  display only, as cash shortages' "actually lost" is).
- Reversing: deleting the charge's salary entry (refused while repayments
  cover it) puts the cost back; deleting a repayment removes its salary cost.
- Past days with live charges changed when 228 backfilled them; Telegram
  reports already sent are not resent.

## Owner reserve

The owner reserve (migration 136) is owner profit set aside in the club instead
of taken home, as a working fund: put a month's money in, then pay repairs
and purchases from it. A `deposit` takes money out of a
month's owner profit (it is not a withdrawal: withdrawn totals and owner-profit
KPI are unchanged), a `return` gives it back to a month, and a purchase paid
from the reserve is an ordinary expense with `paid_from_reserve`.

The reserve holds two accounts (155): the **UZS account** (its sums, whatever
side or method they came from; a purchase from it is stored as cash) and the
**USD account** (its dollars, 143; a purchase from it is a `payment_method =
'usd'` expense counted at what its dollars cost, 184, see Canonical formulas).
The USD account's "bought for" is its `'usd'` bucket and its average price is
that bucket over the dollars held (`reserveDollarRates`); both stay exact
because a dollar purchase takes out exactly its dollars' cost.

A reserve figure is right or absent: when any of its ledgers (entries,
purchases, exchanges, dollar expenses, withdrawals) cannot be read, every
surface (the Dashboard, the Reserve page, Owner Profit, the assistant,
Telegram) shows its load error instead of a sum that leaves spending out
(decision D5, 14 Dec 2026). A database without a part is not a failed read.

```text
reserve held   = deposits - returns - reserve purchases - owner withdrawals from the reserve
                 (per side; per method on Game Club; a withdrawal (218) is taken from the Game Club cash bucket)
month effect   = - deposits(month) + returns(month) + reserve purchases(month)   (owner withdrawals: none)
```

`owner_source_earned_for_month`, `owner_payment_method_earned_for_month` and
`expense_method_balance` add the month effect, so every withdrawal and carryover
limit respects the reserve, money reserved this month cannot pay ordinary
expenses, and a reserve purchase does not use the month's money. In the app,
`applyOwnerReserve` (`ownerReserve.ts`) applies the same effect to Owner Profit
month balances and adds reserve purchases back to that month's earned. A
reserve purchase still counts as an expense in profit (dashboard, analysis,
Telegram): it is real money leaving the club. It takes nothing from any payment
method, so the Reports closeout (`buildMoneyReport`) leaves it, and dollar
expenses, out of the methods' money and the daily expense figure
(`gameClubExpenses`): collected minus those is Game Club left. "Game club
expenses" means every Game Club expense on every page: the Reports card shows
`gameClubAllExpenses` (the Dashboard's figure, and what its list adds up to)
with the reserve's part (`gameClubReservePaidExpenses`) on a second line, and
the purchase is listed in the closeout table.

A deposit or return also has the business day the money moved,
`entry_date` (migration 162), always inside its `period_month`. The owner
picks it when depositing (for example the day of the purchase it pays for).
By default it is the day it is recorded, kept inside its month, which is how
every row was dated before 162. Reports, the never-negative check and the
Reserve history take the method's money out of the till on that day.

Collecting does not touch the reserve (migration 148); collected money moves
into it only through `move_collected_to_reserve` (169, see Collected money). The reserve changes only
when the owner moves owner profit in or out of it (136), when money is exchanged
into or out of dollars (143), or when it pays for a purchase. Ticking a date as
collected (`mark_daily_cash_collected`) only closes the day (096, 097); closing
it through `POST /api/collections` then collects the day's own money into
collected money (REP-R77, COL-R57), which leaves the reserve alone too.
Migrations 137 and 139 used to deposit a collected day's Game Club money into
the reserve (`owner_reserve_entries.collection_date`); 148 removed every such
deposit, so that money is owner profit of its month again.

## Collected money

Collected money (migration 169, `money_collections`) is Game Club money a
collector took out of the admin's till. It is a third place the money sits,
between the till and the owner reserve; it is still the month's owner profit.

```text
till (with the admin) = method money left - (collected held + owner withdrawals from collected)
collected held        = collections - expenses paid from collected - deposits from collected
                        - owner withdrawals from collected (218)
```

Method money left is before owner withdrawals, so an owner withdrawal from
collected money (218) leaves the till as it was: `collectedOutOfTill` (held +
taken per line) is what the till derivation subtracts (Reports "With the
admin", the Telegram till, both `buildMoneyWhereabouts` in
`calculations/moneyWhereaboutsView.ts`).

Both are running balances that start at zero each month, per UZS method, and
the database keeps both at zero or above on every day (146's rule):
`method_daily_balances(club, method, date, 'till' | 'collected')`. A
collection is an amount per method (`collect_money`), not a day: the admin can
keep three days of cash and pay a bill from it on the third without that day
reading as negative. The Collect form starts every method at what the till can
give (`get_collection_balances`).

`expenses.paid_from_collected` pays a Game Club expense from collected money
instead of the till: an ordinary expense of its method in every total, profit
and the 125 month limit; only where the cash sat differs. The one exception is
a day's per-method figures (Reports day header and day total, the Telegram
"Оплаты за день", the owner bot's day): they show the till's own money that
day, so a collected-paid expense never lowers them (owner's rule, 11 Dec 2026).
All three are one function, `calculateGameClubDayByPaymentMethod`: the day's
takings and debt payments in, its till expenses out, and that day's exchanges
(decision D2, 14 Dec 2026): cash sent into dollars that day is not in the
till, and the method's line says what the exchange moved. Reserve deposits and
returns are not part of a day: they show on the period's method cards. Owners move collected
money into the reserve with `move_collected_to_reserve`
(`owner_reserve_entries.from_collected`); owner profit sees an ordinary
deposit. A closed day does not lock an expense collected
money paid (277), as it does not lock the reserve's (199): only what the day's
tills paid is the day's money. `delete_money_collection` (owners) gives a
collection back while its money is unspent. Money left per method (Reports cards, dashboard, Telegram)
is unchanged: it is till + collected. Reports shows the Game Club's With
the admin and Collected with their total, then the bar's till and collected
money with theirs (REP-R100); the two totals are never added, and In the
reserve is in neither. The calculations are in `collectedMoney.ts`.

The 096 day tick itself only closes the day (097) and is labelled "Close the
day", but closing a day through `POST /api/collections` also collects it right
away (REP-R77, COL-R57), and only that day's own money (owner, 26 Dec 2026):
per line the smaller of the day's own net not collected yet and what the till
can still give from that day on, in whole sums (`planDayClose` over
`get_day_close_ledger`, 249 and 250). Which day's money a collection
took (`uncollectedByDay`, which the Telegram report's uncollected days share)
depends on `money_collections.own_day`: a day's own (a close, collecting it
again, an entry's one-tap collect, all through `collect_day_money`; and, without
the mark, every collection made before `COLLECTIONS_MARKED_FROM`, 26 Dec 2026
12:52 UTC, which closes made, 250) pays off the day it is dated first, then
earlier days, oldest first; one by hand (`collect_money`: the Collect money
form, the owner bot) pays off money that is no day's own first, then the oldest days up
to its date, its own day last. (While there is carried bar
money, a sum that is exactly the day's own bar money is that day's.) The days' own all count before the ones by hand.
Earlier open days' money stays in
the till until they are closed, and money that is no day's own (November's
carried bar profit) until Collect money takes it. It is two `collect_day_money`
calls dated that day, cash, terminal, card and PlayStation, then the bar's cash
(since 23 Dec 2026). The database cannot refuse a second collect while other
days' money is in the till, so each request id is derived from the state read
(`closeDayRequestId`) and two closes at the same moment store it once. A
balance refusal reads the ledger again and retries that side once; a failed
side leaves the day closed, never undoes the other, and the page says which.
Money that later comes back to the till (a deleted or corrected Game Club till
expense, salary payment, exchange or till reserve deposit, or income raised or
moved on an open day) is collected the same way into the closed days of that
month that were short of it, earliest first, each re-checked as still closed
(COL-R61, `src/lib/closedDayCollect.ts`); the bar's cash is left for a close or
Collect money. Reopening the day gives all its collections
back, the bar's included (REP-R76, COL-R46). Migration 169 recorded, for every month with
ticked days, the till's balance at the end of the last ticked day as collected.

The bar's cash (migration 201) is a collected line of its own, `bar`, beside
the four Game Club methods, with the same till/collected split. Unlike Game
Club money, the bar till and bar collected never start again on the 1st
(migration 204): each is one running balance from 2026-12-01
(`BAR_BALANCE_START` in `collectedMoney.ts`; migration 230, the owner's
decision of 23 Dec 2026, "from the december 1 let's do the calculation for all
bar money"; 219 had started it on 2026-07-01). What the bar took in or paid
before that day is in neither balance, for every club, except the bar profit an
owner carried from November into December, which the till opens with (migration
234, the owner, 25 Dec 2026: "yes do it for all branches not only one"). A month's own figures
(bar left, bar profit, owner profit) still count every month, with stock
purchases from 2026-07-02 (`STOCK_PURCHASE_DEDUCTION_START_DATE`), so the bar
till does not equal owner profit's bar money left:

```text
bar till(day)      = bar profit carried into 2026-12 (owner_profit_carryovers: source 'bar', to_month 2026-12-01)
                     + sum from 2026-12-01 through day of
                       bar sales - stock bought (not paid from collected)
                       - bar expenses (not from the reserve, not from collected)
                       - bar reserve deposits + returns (not from collected, by entry_date)
                       - owner bar withdrawals dated before 2026-12-04 (by the club business date of created_at)
                       - bar collections
bar collected(day) = sum from 2026-12-01 through day of
                       bar collections - bar expenses paid from collected (cash)
                       - stock purchases paid from collected (cash, 203) - bar deposits from collected
```

Owner bar withdrawals count only when their business date
(`club_business_date(club, created_at)`, the club's start hour, the rule
`todayIso` / `serverTodayIso` apply) is before 2026-12-04
(`bar_withdrawals_from_till_before` in 204): before collecting existed the
owner took bar cash straight out of the bar. From 2026-12-04 a bar withdrawal
is only an accounting record of profit, as on the Game Club side (withdrawals
never touch a Game Club till): the cash leaves through a collection, and
counting the withdrawal too would take it out twice.
Any other carryover (into a later month, or the Game Club's) moves no cash and
is ignored: the running balance already holds that money. The one into December
2026 is cash in the till, never sales, bar left, collected money or a day's own
bar money; a collection may take it, a day's close leaves it (COL-R57). Undoing it
(`delete_owner_profit_carryover`) is refused when the till without it would be
below zero on any day (`method_daily_lowest_balance`, under the lock a
collection takes). The till is therefore no longer one
month's bar money left: bar money left (Reports, monthly), owner profit, KPI
and withdrawal limits are unchanged and read none of this. Collected bar money
is never dated before 2026-12-01 (check constraints, 230, beside the
2026-07-02 ones of 203, 204 and 218), so none of it sits outside its balance.
Migration 231 then gave each December day already closed the bar collection its
close would have made (COL-R57). On the client,
`collectedMovesHeldOn` and `buildCollectedLedger` count the bar's moves from
`BAR_BALANCE_START` and Game Club's from the 1st, and the Collected page
fetches moves from `collectedMovesFetchStart` (one request).

`collect_money` and `move_collected_to_reserve` accept `bar` (a bar reserve
deposit: `source = 'bar'`, no method); `get_collection_balances` returns a
`bar` key. A stock purchase paid from collected bar money
(`stock_purchases.paid_from_collected`, migration 203) may not leave bar
collected below zero.

Bar money is never overspent (migration 255, the owner, 29 Dec 2026: "do not
allow anyone to spend more than what is actually have"), owners included:

- A stock purchase and a bar expense (salary payments included) not paid from
  collected money, the reserve or dollars are refused when they would leave the
  bar till below zero on their date or any later day, by the refusal and lock
  Game Club money has (`INSUFFICIENT_BALANCE`). A sale is in the till once its
  stock count is saved. Not checked: a cash shortage's expense, a write with no
  user, a date before 2026-12-01, a purchase that cost nothing, and a change
  that spends no more, from the same source, no earlier. Lowering a saved count
  is a correction, never refused, so the till can still be short.
- While the till is short, spending collected bar money leaves what it is short
  by there: at most `collected + least(0, till now)`, "Bar money now"
  (`bar.collected_spendable`). "Collected" as shown does not change, and giving
  a collection back is not checked against the shortage.
- A bar collection is refused while any later day would read below zero (204: not
  only the days of its month), stock bought on a day not counted yet included
  (from 205 to 255 such stock was added back).
- Bar money put into the reserve from the till, and a bar return deleted again,
  are refused the same way as a purchase (`owner_reserve_never_negative`). The
  month's bar profit still limits a deposit first.

What the bar till holds (225, owner 14 Dec 2026: "It should take too ... correct
it everywhere we show"), and since 255 also what a collection may take:

```text
shown till   = get_collection_balances(...).bar.shown_till   (bar_till_shown_from)
             = bar till(day) floored at zero, capped by every later day, whole sums;
               every stock purchase off on its own day, counted day or not
collect cap  = get_collection_balances(...).bar.till          (method_spendable_from)
             = the same figure since 255
```

Every surface that shows the bar till reads the shown till through
`loadBarTillNow`, or `loadBarMoneyNow` over the same balance read (Reports'
"Bar money now" and the Bar section of "Where the money is"; the bar till dialog and both bridges, the bar money details, the Dashboard, the
Collect form's "The admin holds now", Bar money in the expense, salary and
stock purchase forms). Only
collecting reads the cap: the Collect form's Bar row offer, its "Can be
collected" and "Take all", `collect_money` (`assert_method_never_negative`
through `method_daily_lowest_balance`) and the till's part of
`deposit_bar_profit_to_reserve`. Closing a day is capped by the shown till, in
`get_day_close_ledger`'s balances. Before 225 the
reply has no `shown_till` and the app shows the cap, as it did.
The Collect form prefills the Bar row with the picked day's bar money not yet
collected that day (`barDayMoney`, `barDayOffer` in
`src/lib/calculations/barDayMoney.ts`, flows from `get_bar_day_money`, 205),
at most the bar till; "Take all" fills the whole till.
A bar deposit from Owner Profit goes through `deposit_bar_profit_to_reserve`
(198's split for the bar): what the bar till holds, then collected bar money up
to what it can still pay; more than both hold is refused (255). The owner bot's
bar reserve goes the same way.
Bar money is never added into a Game Club total: `ByCollectedMethod.total` is
Game Club only and the bar sits in `.bar`.

## Debts

- New debts begin unpaid with `paid_amount = 0` and the full amount remaining.
- Payment dates cannot precede the debt date or use a future club business date.
- A debt counts once in what is still owed, however often its row is read
  (`oncePerDebt` in `debtsView.ts`, shared by `debtsOpenAsOf` and the Telegram
  report's `calculateOutstandingDebtsAsOf`; decision D7, 14 Dec 2026).
- Payments cannot exceed the remaining debt.
- Debt and payment rows are append-only for application users.
- A database trigger updates the parent balance and status after payment insert.
- The overpayment check runs before the id's unique check, so a retry of a saved
  payment can be refused as exceeding the remainder. The page then looks the id
  up (`debtPaymentIsRecorded`) and treats a found row as saved; the check itself
  is unchanged.

Keep UI validation for feedback, but rely on database constraints/triggers for
integrity under concurrency or direct API access.

## Dates and periods

Browser/server finance pages use the selected club's configurable business-day
start from `src/lib/utils.ts`. Scheduled Telegram reporting uses
`Asia/Tashkent` and reports the previous Tashkent business date. A calendar
month owner bucket is stored as its first day (`YYYY-MM-01`).

## Change checklist

When a formula changes, inspect all consumers: dashboard, daily/monthly reports,
money details, owner money, Telegram report, and tests. Prefer changing one pure
calculation and its tests rather than fixing each consumer independently. A
period's income, expenses, profit and money left of each side are
`buildClubMoney` (`clubMoney.ts`), under both `calculateDashboardTotals` and
`calculateFinancialReportTotals`; change them there.

## Employee salaries

`src/lib/calculations/salaries.ts` is the canonical payroll calculation.
`salary_employees` identifies staff (independent of login/team memberships),
`salary_rates` preserves effective-dated daily/monthly rates, KPI and active
status, and `salary_entries` holds append-only payments, bonuses and fines.

Daily salary accrues on active calendar days including the current business
date. Monthly salary accrues proportionally to the actual calendar days in
that month. Changes start today; deactivation starts on the
date the owner picks (past or future); historical rates stay intact. A
deactivated employee can be hidden (migration 122): they leave the salary pages
and totals, including any unpaid balance, but their paid salaries stay in
expenses and their fixed pay still counts towards their KPI group.
Same-business-day settings can be corrected.

From January 2027 (`KPI_BY_DAY_FROM`, owner's rule of 2 January 2027) profit KPI
is worked out day by day, so a change of KPI, pools, salary or status, or an
absence, never moves the KPI of an earlier day, the employee's own or a
colleague's (`profitKpiByDay`, SAL-R87). Each elapsed day earns what the month
would earn had that day's terms held all month, times the day's part of the
month's income from the group's pools (Game Club net income, bar sales; an even
part when there is none), and the month's KPI is the sum of its days. Bar sales
per day therefore affect money, so a failed read of them fails the page. Months
through December 2026 keep the old figure (`profitKpiByMonth`): one per group and
month, with KPI percentages weighted by eligible days over elapsed days.

Each salary rate carries a KPI basis (migration 070) and the pools it draws from
(`kpi_game_club`, `kpi_bar`; at least one):

- `overall_profit` (default for all older rates): the Owner Profit **earned** cash
  of the ticked pools before owner withdrawals, calculated live every day. Add
  back linked salary payments and `investments` expenses paid from those pools
  (migration 109: KPI profit is net of every expense except investments), then deduct the group's
  fixed pay (base + bonus - fine). With `P` as that remainder and `r` as the sum
  of the group's KPI fractions, remaining profit is `max(0, P) / (1 + r)`; each
  employee receives their fraction of it. From January 2027 `r` and the base pay
  are the day's own, the base pay taken for all elapsed days.
- `owner_profit`: only money the owner actually withdrew from the ticked pools
  in the month; KPI is the percentage of that amount, with no extra deduction.
- `game_club_income` (migration 134): the percentage of each active day's Game
  Club income (cash + terminal + QR + card + PlayStation in `daily_cash_entries`),
  credited on that day with no expense, salary or bar deduction. It always uses
  the Game Club pool alone (a check constraint enforces it), forms no group and
  does not change other employees' KPI. `save_salary_employee` and
  `change_salary_term` accept it since migration 189 and store it with
  `kpi_game_club = true, kpi_bar = false`. `get_salary_profit_snapshot` returns the
  daily totals as `dailyGameClubIncome` (per date, never per payment method).
  Each day's amount is net of that day's Game Club `discount` (147) and
  `repair` (154) expenses.

A `salary_entries` row of kind `absence` (migration 153, amount 0, one live row
per employee per day) marks a day the employee did not come: that day earns no
base pay (a monthly rate loses its share of the month) and no KPI on any basis.

Employees sharing a basis and pools form a group; groups are independent, so
overlapping pools with different groups are not netted against each other.
Bonuses and fines count for the whole month. On a day the employee is not active
(after deactivation) they count against the group of their last active terms, or
of their first ones when they have not started yet.
`get_salary_profit_snapshot` therefore exposes monthly withdrawn totals (never
individual withdrawal rows) to club members. Salary payment timing cannot
change KPI. Existing manual salary expenses remain ordinary expenses; do not
record the same payout again through payroll.

Employee balance = accrued base + KPI + bonuses - fines - payments. Negative
balances represent advances/credit and carry across months. Bonuses and fines
affect salary entitlement, not immediate cash. Payments create ordinary salary
expenses atomically, so current dashboards, owner money, reports and daily
Telegram totals already include their cash outflow without separate deduction.
"Salaries of the month" is the Salaries page's paid on every surface
(`SalaryMonthMoney.paid`: payments and advances of the shown employees, no
loans, plus debt repaid from salary; decision D1, 14 Dec 2026): the Telegram
report's "Зарплаты за месяц" shows it, read by `loadSalaryMonthPayments`, and
the month's loans to employees (`SalaryMonthMoney.loans`) on their own line
under it, only when above 0. The salary cash out (`cashOut`, every salary
expense of the month, loans too) is no surface's "salaries".
Payroll balances/KPI are live estimates: later finance edits may change past KPI.
There is no closed payroll-period snapshot in this version.

Future salary employees are supported by migration `060_future_salary_employees.sql`. They accrue nothing before joining. `change_salary_term` changes only salary or KPI under the employee lock, effective on the club business date (or the future joining date), preserving the other terms and earlier rates.

Migration 062 adds audited deletion for salary entries and rates. `delete_salary_record` requires salary editing access and retains the original row with `deleted_at`/`deleted_by`. Payment deletion removes the linked expense atomically; direct payroll mutations remain forbidden. Calculations exclude deleted rows; history displays them. Deleting a rate extends the preceding rate until the next live rate and may change historical KPI/balances. Operations live at `/salaries`, employees at `/salaries/employees`, and individual history at `/salaries/employees/[employeeId]`.

Migration 065 preserves at least one live rate per employee. The Employee Settings
form can restore settings that were already deleted, effective today (or the
future joining date), without rewriting historical deleted rates. Payroll profit
inputs now use the member-authorized salary snapshot, independent of ledger
feature grants. Money Report expense totals include both payment sources;
method balances still deduct only Game Club expenses. Daily Cash uses the same
accounting-profit calculation as reports, including new debt principal and all
expenses; game club and bar profit are hidden when the member cannot read every
required ledger, and bar sales when they cannot read stock counts
(`canReadStockCounts`, which mirrors the read policy).
