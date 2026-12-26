# QR code: its own field on Daily Cash

Status: live since 26 December 2026 (migrations 243 to 245). Both clubs start on business date
26 December 2026 (migration 247; 246 had said the 28th): the owner, 16:22, "Qr code field should start from
today right away". Square's links, made at 11:50 that day, count from a day earlier, as its payments were complete.

The owner, 26 December 2026: "Let's create a separate qr code field for game clubs it will
be different than terminal. That qr core will be taken right away from the bot non editable
field. Only the app puts that field."

## Facts (production, read-only, 26 December)

- Terminal holds the QR money today. Square, saved Terminal against the online payments of
  the same closed day: December 25 of 25 days at or above (gap 0 to 1 005 000, median
  440 000); September to November 89 of 91.
- So with a QR field and an unchanged habit, every day would count the QR money twice.
- `terminal_income` is read by 12 database functions and about 20 modules of the app. An
  expense may not exceed what its method holds (`expense_method_balance`); Square pays
  about 19 million a month from Terminal.

## Questions for the owner

1. From the start on, admins type Terminal WITHOUT QR. Agreed?
2. Do Click, Payme and Beepul pay into the same account as the terminal? Yes: QR is its own
   line of income and shares "left" with Terminal. No: QR is a method with its own "left".

## Rules

- `daily_cash_entries.qr_income`, nullable, no default: null = no QR field that day, never 0.
  Days saved before the start stay null; nothing is backfilled and no past total changes.
- Only the database sets it: at the first save, from the payments of the day up to that
  moment, in the transaction that fixes the close. A value from any browser, owner's too, is
  refused by the database. Editing the entry never moves it; deleting the entry drops it,
  and a new save counts again.
- The form shows it live, disabled, with each source and the time it is counted to. No tap:
  Посчитать and the questions around it go. Terminal gets the hint "without QR payments".
- Not readable: the form says so, and the save is refused with the reason or stored as
  "not counted" for the owner to see and repeat. Never a silent 0, never a lost day.
- A payment that arrives late for a closed day is not added: the owner is told.
- Saving sends the club's closing message: each source, QR, Terminal.
- A club without payment groups: no field, nothing changes.
- QR is Game Club income beside cash and terminal in every place that adds the methods:
  the 12 functions, the calculations, dashboard, reports, day details, owner profit,
  collection, salary inputs, history, assistant, 08:00 report, exports. The KPI formula
  itself does not change; its income input includes QR as it includes it today in Terminal.
- The start is a date kept per club, so the first day is unambiguous.

## Order

1. Column, start date, who may write it, the 12 functions, with agreement tests old = new
   for every day without QR. Ships dark.
2. The app's totals and pages. Ships dark.
3. The form, the message, the hint; Посчитать goes. Switched on for Square by the start date.

## While question 2 is open

- Income by method always names QR on its own. Only "money left" and what an expense,
  exchange, collection or withdrawal may use depend on the answer: that is ONE choice in one
  place in SQL and one in `src/lib/calculations`, which a test holds together.
- Default until the answer: shared with Terminal (today QR money is in Terminal's "left").
- The start date is empty for every club, which means off: with it empty, every figure,
  form and message is exactly as before. A test proves it.

## The owner's decision, 26 December, 13:45 (replaces the rules above where they differ)

"Regarding qr code separation yes beepul click payme should be in qr code field if telegram
hisbochi is enabled if that particular branch did not have qr code calculation enabled enable
admins to enter for now"

- Every club gets the QR field from its start date. Who fills it depends on the club:
  - **automatic**: a payment group is linked to the club. As above: the database sets the
    amount, nobody can type or change it.
  - **by hand**: no payment group is linked (Algoritm now). Admins type it like Terminal,
    with the same checks, editing rights, locks and audit history. Empty is not 0: the form
    asks for 0 when there was none, and the database refuses a by-hand entry without it. No "counted to", no sources, no online payments card.
- The database decides which one applies at the day's first save, and the entry remembers it.
  A typed amount is accepted only for a by-hand entry. Linking a group later turns the club
  automatic from its next unsaved day; saved days keep their amount and their kind. Unlinking
  or a failed read never turns an automatic day into a typed one silently.
- Before the start date nothing changes, for both kinds.
- The Terminal hint "without QR payments" shows for both kinds.
- QR counts in every total the same way for both kinds.
- Question 2 (same account as Terminal?) was not answered. One shared "money left" for Terminal
  and QR is our default, because the owner did not answer the bank account question; it is not
  their final decision, and it is kept easy to split later.
- The field and its income go live together, by the start date, so no day is half changed.

## Inventory: everything that adds or lists the payment methods

Made before the change and ticked off with it. Two tests keep it complete from now on: no database
function or view (`qrIncomeTotals.test.ts`) and no module of `src` (`qrMoney.test.ts`) may read
Terminal of the entries without their QR amount. "Money left" = the method of
`QR_MONEY_METHOD` / `qr_money_method()`, now Terminal.

### Database functions that read `terminal_income` (12)

- [x] `get_dashboard_snapshot`, `get_finance_report_snapshot`, `get_money_report_snapshot`: list QR (244)
- [x] `owner_source_earned_for_month`, `get_salary_profit_snapshot`: income has QR (244)
- [x] `get_owner_profit_snapshot`: income has QR, and the method split puts it in money left (244)
- [x] `collection_day_method_money`, `expense_method_balance`, `method_daily_balances`,
  `owner_payment_method_earned_for_month`: money left (244)
- [x] `daily_cash_never_negative`: a lowered, moved or deleted entry is checked with its QR (244)
- [x] `queue_payment_day_message`: the group gets the fixed QR (243)

### Other database functions

- [x] `payment_day_limit`, `payment_day_counted_end`, `payment_day_count_fits`: a fixed QR range is a
  day's limit like a saved count (243)
- [x] `get_dashboard_bootstrap`: gives every page the club's start date (243)
- [x] `payments_bot_link_group`: another club or source is a new link, so that the club's earlier days are
  not an automatic 0 (243)
- [x] The clubs' `record_activity_audit` trigger (183): the start date is one of its columns (243)
- [x] `get_migration_health`: fingerprint of the replaced `get_owner_profit_snapshot` (244)
- [x] Nothing to do, they call the functions above or only check a method's name:
  `get_owner_profit_snapshot_with_methods`, `get_collection_balances`, `get_expense_method_balances`, `enforce_expense_method_balance`,
  `expense_method_bucket`, `expenses_collected_guard`, `collect_money`, `cash_shortage_limits`,
  `record_cash_shortage`, `carry_owner_profit_to_next_month`, `deposit_owner_profit_to_reserve`,
  `move_owner_profit_to_reserve`, `move_collected_to_reserve`, `exchange_owner_reserve`,
  `return_owner_reserve`, `reserve_expense_method`, `get_owner_reserve_balances`,
  `owner_reserve_never_negative`, `record_money_exchange`, `record_stock_purchase`,
  `update_expense_payment_method`, `update_salary_payment_method`, `owner_bot_day`, `owner_bot_pick`,
  `owner_bot_confirm_any`
- [x] Nothing to do, retired ledgers: `handle_debt_payment` (001), the `balances` triggers (014, 026).
  `owner_source_earned_through` (027) and the monthly average (043) no longer exist
- [x] Audit triggers (111) write whole rows: QR is in the history without a change
- [x] `daily_cash_entries_amounts_check` (221) stays; QR has its own check (243)

### Calculations (`src/lib/calculations`)

- [x] `dailyCash` (income of the form), `dashboardMetrics` (income, computers, money left),
  `dailyReport`, `dashboardDay`, `moneyDetails`, `moneyReport`, `entryReserve`, `financialAnalysis`,
  `availableMoney`, `pageGlance`, `reportPaymentMethodFilter`: QR added
- [x] `onlinePayments`, `paymentDays`: what a QR amount covers and is compared with
- [x] `qrMoney`: new, the one choice of money left
- [x] Nothing to do, they take the results above: `uncollectedDays`, `dayExclusion`, `dayReopen`,
  `entryCollect`, `collectedMoney`, `moneyExchanges`, `ownerProfitSnapshot`, `ownerProfitView`,
  `ownerReserve`, `ownerWithdrawalPools`, `sankeyDrill`, `dailyReportView`, `monthlyReport`,
  `moneyChecks`, `analysisSeries`

### Reads and use cases

- [x] Repositories `dailyCash`, `entryLookups`, `moneyDetails`, `onlinePayments`, `ownerProfit`,
  `paymentDays`, `periodLedgers`; readers `analysisLedgers`, `dashboardSnapshot`, `memberships`
- [x] Use cases `onlinePayments`, `dayCollected`, `telegramReportFigures`; the others (dashboard, Reports,
  owner profit, salaries, reserve, whereabouts) pass the calculations' results on

### API routes

- [x] `PATCH /api/daily-cash`: takes a typed amount, passes the database's refusal on
- [x] `POST /api/daily-cash/online-payments`: no count on a day with the field; `GET`: the QR amount
- [x] Nothing to do, they check a method's name: `expenses`, `salaries`, `cash-shortages`,
  `reserve/exchange`

### Pages and exports

- [x] Daily Cash: form, total, month glance, online payments card, "By day", skeleton
- [x] Dashboard: figures by the calculations; the day's dialog and the donut name QR
- [x] Reports: figures, day headers, entries, details, filter; its export names QR in an entry's methods
- [x] Money details, Daily report (tiles and total), Edit history, Test checklist
- [x] Financial analysis: "Money in" by method names "Terminal + QR Code", as Reports (FA-R44)
- [x] Reports, closing a day: warns when its QR is not counted (REP-R46)
- [x] Nothing to do: Owner profit, Collected, Reserve, expense and salary forms
  show money left by method (QR inside Terminal); the Monthly report and its export have one income
  figure; the exports of Collected, Debts and Products have no entry income

### Telegram

- [x] 08:00 report text, caption and images; change and delete notices; the day collected notice
- [x] The group's message about a day; the last line of `/payments`
- [x] The owner bot's `/today`: `Терминал и QR` on a day with a QR amount, as the 08:00 report
- [x] Nothing to do: the money collected notice names money left by method

### Assistant

- [x] `datasets` (summary, money), `prompt`, `tools`. Its Excel files are made from the datasets

### Scripts

- [x] `scripts/seed-test-data.cjs`: writes one entry of a club without a start date, nothing to do

## Differences from the plan above

- Not readable at the save: stored as "not counted", never refused (a day must always be savable).
  Every later save of the entry counts again.
- The day before still open: the button's refusal (CASH-R69) does not hold up a save. The database then
  begins the day at the club's start hour, and the day before, saved later, gets exactly the rest. The
  form says so first.
- A payment group whose bot is not known yet has nothing to count from, so the club is still by hand.
- So is every day that began before the last of the club's groups was linked, the day of the link
  included, whatever older payments were imported (CASH-R71). Another club or source for a group is a new
  link: `payments_bot_link_group` sets `linked_at` anew.
- Changing an entry's club or date decides afresh who fills the field. A typed amount stays typed on another
  by-hand date and is refused on one the app counts (migration 245, which replaces `set_qr_income`).
- An automatic day with no payment at all is saved as 0, and the form and the group say to check the bot; before the
  save only after 12 hours or once the day is over.
- Saving never waits for the page to know who fills the field: the database decides and the form follows.
- The start date is changed by maintenance only, and each change is in Edit history.
- `get_dashboard_bootstrap` is replaced too, so that the form knows of the field when the payments
  cannot be read.
