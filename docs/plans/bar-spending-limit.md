# Bar money cannot be overspent

Owner, 29 Dec 2026, on Reports' "Bar money now" showing the till 1 579 320 short:
"do not allow anyone to spend more than what is actually have".

## Goal

Nobody (owners included) can record spending of bar money above what the chosen
source holds. Game Club money, collected money and the reserve already refuse it
(125, 146, 155, 169, 203); the bar till never did (migrations 169 and 203 return
early for it, and the forms leave "Bar money" unlimited).

## What happened (read from production, 29 Dec 2026)

Algoritm's till was at 0 after its days were closed and collected. On 28 Dec
770 000 of sales came in, while 2 054 508 of stock and a 142 500 expense were
recorded as paid from the till; 152 312 of stock followed on 29 Dec. The count of
28 Dec was saved, so a late count does not explain the shortage. Those existing
rows are NOT touched by this plan (a separate question to the owner).

## Rules

1. **Bar till.** A stock purchase not paid from collected money, and an expense
   (salary payments included) with `payment_source = 'bar'` that is not paid from
   collected money, the reserve or dollars, is refused when it would leave the bar
   till's running balance below zero on its date or any later day. The refusal is
   the existing one: `INSUFFICIENT_BALANCE` (`assert_method_never_negative`, same
   per-club lock). Exempt, as for Game Club: a cash shortage's expense (the money
   is already gone), rows written without a user (`auth.uid()` null), and a change
   that spends no more, from the same source, no earlier.
2. **A sale is in the till once its stock count is saved.** The form says so when
   it blocks: save the day's closing stock first (the open day can be counted and
   counted again), or pay from collected bar money. No guess is made about
   uncounted sales.
3. **The till's shortage counts against collected bar money.** While the till is
   below zero, that money was really taken from what was collected, so spending
   collected bar money is limited to `collected + least(0, till now)`, the "Bar
   money now" total. In the database: `assert_collected_never_negative` for `bar`
   adds the till's latest balance when it is negative. Giving a collection back
   moves both sides equally, so it is never refused by this. "Collected" as a
   displayed figure does not change.
4. **Collecting cannot take the till below zero either.** 205 added stock bought
   after the last counted day back to what a collection may take, because such
   stock was assumed to be paid from sales not counted yet. With rule 1 that stock
   was paid from counted money, so the exception goes: `bar_till_cap_balances`
   returns the till's own balances, and `till` equals `shown_till`. Check the day
   close, `get_day_close_ledger`, `collectClosedDay`, Collect money, the owner bot
   and `deposit_bar_profit_to_reserve` still agree and never fail because of it.

5. **The reserve.** (Added after the review, 29 Dec 2026.) Bar money put into the
   reserve from the till, and deleting a bar return, may not take the till below
   zero either (`owner_reserve_never_negative`, same exemptions).
   `deposit_bar_profit_to_reserve` takes the till, then collected bar money up to
   rule 3, and refuses the rest (`INSUFFICIENT_BALANCE`, which the app and the bot
   already translate). The owner bot's bar reserve button goes through it, offers
   no more than the bar holds, keeps one mark and one request id, and its undo
   deletes both parts.
6. **Dates before 2026-12-01.** The till does not count them, so nothing there is
   checked and the forms show no limit for Bar money; collected bar money stays
   unavailable.

Lowering a saved count (fewer sales) is a correction, not spending: never refused.
Owner withdrawals keep their month-profit limit, and from collected money rule 3.

## Data model

Migration `255_bar_spending_limit.sql`, functions only (same signatures, security
definer, search_path, grants), no row is written: `stock_purchases_never_negative`,
`expenses_never_negative`, `assert_collected_never_negative`,
`bar_till_cap_balances`, `get_collection_balances` (one more key,
`bar.collected_spendable` = whole sums of rule 3, 0 at least). Also replaced:
`money_collections_never_negative` (a collection given back is not checked against
the till's shortage), and for rule 5 `owner_reserve_never_negative`,
`deposit_bar_profit_to_reserve`, `owner_bot_amount_limit`, `owner_bot_confirm_any`
and `owner_bot_undo_any`; two internal helpers, `bar_till_shortage` and
`assert_collected_covered`. Start from the
latest definition of each (search every migration). Regenerate the manifest.

## App

- `CollectionBalances.bar` gains `collectedSpendable` (falls back to `collected`
  before 255). The "Paid from" forms use it for collected bar money.
- `moneySourceHeld`: Bar money in cash (and every other bar method the form offers,
  since the till is one pot) holds `shownTill`; the `barTill` option goes away.
  `salaryOverdrawRefused` is then true for every source: remove it and its special
  cases instead of leaving a constant.
- Expense form: Bar money shows what it holds and is blocked above it, with the
  existing suggestion (move to collected bar money when the till holds nothing).
- Salary form: same, through the shared rule.
- Stock purchase form: read the balances for everyone who can write (today only
  for those who can collect). Under "Paid from" (or on its own for a member who
  cannot pay from collected money) show "In the bar till: X". Block above it, with
  the message of rule 2; name collected bar money only to whoever may pay from it.
  Move to collected bar money on its own when the till holds nothing, by the
  shared `suggestedMoneySource`/`autoMoneySourceMove` rule. After a refusal reload
  the balances. Reload them after a save and a delete.
- API/route error texts and all three message files: `INSUFFICIENT_BALANCE` for a
  bar expense/salary uses the bar message (rule 2).
- Unknown balances never block; the database decides.

## Module files

`bar-stock-purchase.md`, `reports.md` or wherever the expense form's requirements
live (REP-R91), `salaries.md` (SAL-R76), `collected.md`: edit the requirements
that say the bar till is unlimited, add new IDs for rules 1 to 4 with their tests.
Update `docs/agents/domain-finance.md` ("payroll and Bar expenses are not
limited", the 205 exception) and `inventory.md` if it describes paying for stock.

## Tests

- PGlite test on the full schema for 255: purchase, expense and salary within and
  above the till; as owner and as admin; exactly the whole till; backdated before a
  later collection; no-more-spending edits pass, a raised cost price is refused;
  cash shortage passes; no-user writes pass; a till already short refuses till
  spending and caps collected spending at the total; undoing a collection passes
  with a short till; closing a day with stock bought later never takes the till
  below zero and does not fail; Game Club results unchanged; no row changed by the
  migration; the other club unaffected.
- Unit tests of the changed calculations, form tests for the purchase, expense and
  salary forms, and the e2e fixtures/specs that buy stock with an empty till
  (`e2e/fixture.mjs`, `p0.spec.mjs`) adjusted to have money first.

## Slices

1. All of the above, in one push: the database rule and the forms must go together.
