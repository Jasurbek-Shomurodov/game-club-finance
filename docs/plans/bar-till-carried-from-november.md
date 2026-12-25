# November's carried bar money is in the December bar till

## Goal

Migration 230 started every club's bar till at zero on 1 December 2026. The owner had already moved Square's bar money
(9 186 487, `owner_profit_carryovers`, from 2026-11 to 2026-12, recorded 3 Dec) into December, so Owner Profit counts it and the till does not:
Square's till reads "short by 1 079 586". Owner, 25 Dec 2026, on adding it to the till: "yes do it for all branches not only one.
Make sure it is correctly depicted in other places too about the bar reports".

## Rule

The bar till opens on 1 December 2026 with what the club carried into December: the sum of its `owner_profit_carryovers` rows with
`source = 'bar'` and `to_month = 2026-12-01`. Every club, by the same rule; a club that carried nothing opens at 0 (Algoritm).
No amount or club id is hard-coded. Later carryovers (December to January and on) move nothing: the till is one running balance and already holds them.

It is money in the TILL, not collected and not sales: it never enters bar sales, bar profit, "Bar left for {period}", Collected or any Game Club figure.

Expected from the data on 25 Dec, if nothing else is entered: Square till 8 106 901, collected 3 117 348, Bar money now 11 224 249. Algoritm unchanged (2 085 500 / 1 438 285).

## Data model: next migration number (check `migrations/`, 234 at the time of writing)

Same-signature `create or replace`, security definer, search_path, revokes and grants kept; no row inserted, changed or removed; `set local lock_timeout = '5s'`:

- `method_daily_balances` (230): for `p_method = 'bar'`, till side, one more flow dated 2026-12-01: the carried amount.
- `get_bar_till_breakdown` (230): a new key `carried_in`, the same sum, for any `p_date >= 2026-12-01`.
- `delete_owner_profit_carryover` (071): undoing a carryover into December after its cash was collected or spent must not leave the till below what it can give.
  Take the bar's balance lock (the one `collect_money` takes) and refuse as the other never-negative checks do, with the message the page already shows for used money.
  A till already short for another reason must not block unrelated carryovers (Game Club ones, other months).
- Check every dependent follows without a change of its own and say so in the header: method_daily_lowest_balance, method_spendable_from, bar_till_shown_from,
  bar_till_cap_balances, get_collection_balances, assert_method_never_negative, collect_money, deposit_bar_profit_to_reserve, deposit_owner_profit_to_reserve.
  Owner Profit must not count the money twice (its `available` already has the carry; check the reserve deposit, the collected share and the withdrawal limits).
- `get_bar_day_money` (one day's own flows): the carried money is not 1 December's income; leave it.

## App

- `BarTillFlows` gets `carriedIn`, read as 0 when the reply has no such key (before the migration); `barTillRunningSum`, `barTillShortfall`, `barTillBreakdown` include it.
- Reports' "Bar money now" dialog: the since-1-December list starts with "Carried over from November" (month name from the locale's formatter, not hard-coded), left out when 0.
- The bridge from bar left to the till now (Reports dialog, Dashboard, bar money details): the carried money is a line of its own wherever the period contains
  1 December, not "Other"; for a later period it is inside "In the till before {date}". The bridge's arithmetic stays exact.
- "Bar left for {period}" keeps its meaning.
- Link the line to Owner Profit for a member who may open it, plain otherwise.
- Go through EVERY place that shows or uses bar money and state for each whether it follows or needs a change:
  Reports (card, dialog, With the admin and its total, day headers, close-day and reopen, Collect form, entry sheet, Exchange, Reserve deposit), Collected (bar card, Bar tile),
  Dashboard, bar money details, Stock Purchase, Register Expense's "what the bar holds", Owner Profit (pools, month card), Financial Analysis,
  Telegram daily report and day-closed notice, owner money bot, AI assistant prompt and datasets, exports.
  Two places must never show different tills under the same name. Fix wording that says the till counts only from 1 December
  ("Everything since {date}", the dialog's description, the assistant prompt): it now also has what was carried over from November. en, ru and uz together.

## Module requirements (same commit)

COL-R58 and its relatives, REP-R78, R88, R95, R96, MD and DASH bar lines, OWN (undoing a carryover), docs/agents/domain-finance.md, architecture.md, database.md.
Add new IDs where the behaviour is new.

## Tests

Pure (running sum, breakdown, shortfall, bridge: period from 1 December, later period, period before December, carry 0); a migration test for the new flow and key
in the style of the 230 one; agreement test across surfaces; e2e's fake Supabase gets the key and one case with carried money.

## Slices

1. All of it, one commit.

## Risks

- The next closed day in Square collects the whole till, the carried cash included. The owner was told this before he said yes.
- If the cash is not really in the drawer, the figure is too high until the difference is recorded. Also told.
