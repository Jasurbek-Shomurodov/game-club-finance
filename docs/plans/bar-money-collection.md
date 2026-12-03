# Collect bar money (a "Bar" line in collected money)

Status: approved by the owner 3 December 2026.

## Goal and decisions

The owner collects Game Club money every day (migration 169, `/collected`).
He wants the same for the bar. His answers (3 Dec 2026):

- Bar customers pay **only in cash**. Bar sales stay one figure per day.
- Collect **all bar cash**: the Collect form offers everything the bar till
  holds (no margin suggestion).
- Collected money gets **one more line, "Bar"**, next to cash, terminal, card
  and PlayStation.
- When needed, bar expenses and stock purchases are **paid from collected bar
  money**.

User flow: Collected page → Collect money → the form shows Game Club methods
and a Bar row prefilled with what the bar till holds on the date → save. The
held card shows the Bar line on its own. "Pay an expense" from collected can
pay a Bar expense from collected bar money; the owner can move collected bar
money to the reserve. Later: the stock purchase form can pay from collected bar
money; the owner bot and the daily report show the bar collection.

## Money model

```text
bar till (month running balance, from 0 on the 1st, like 169)
  = bar sales (daily_stock_counts.bar_income, by date)
  − stock purchases (quantity × cost_price, date ≥ 2026-07-02, not paid from collected)
  − bar expenses (payment_source = 'bar', not paid_from_reserve, not paid_from_collected)
  − bar reserve deposits + bar reserve returns (not from_collected, by entry_date, period_month = month)
  − bar collections
bar collected = bar collections − bar expenses paid from collected
                − stock purchases paid from collected − bar deposits from collected
bar till + bar collected = bar money left (calculateBarMoneyLeft), unchanged
```

This is the same flow set `calculateBarMoneyLeft` uses, as a running balance
per month. Collecting is only where the cash sits: bar sales, bar cost,
accounting profit, bar money left, owner-profit earned/available, withdrawals,
carryovers and salary KPI (26 rates use `overall_profit` with the bar pool) do
not change. The monthly reset follows 169: money still in the till at month
end is collected by dating the collection inside that month.

Never-negative rule for the bar, deliberately narrower than Game Club's 146:

- A bar **collection** may not make the bar till negative on its date or any
  later day of the month (`assert_method_never_negative(club, 'bar', date)`).
  The form's offer is `method_spendable_from(club, 'bar', date, 'till')`.
- Spending **from collected bar money** (expense, purchase, reserve deposit) may
  not make bar collected negative (`assert_collected_never_negative`).
- Ordinary bar expenses, stock purchases and stock counts are **not** limited by
  the bar till (they are not today). Real data: the bar till dips below zero 2
  or 3 days a month (stock bought before it sells), so limiting them would
  block normal work. A later purchase can therefore leave the till below zero
  after a collection; it is shown as it is.

The Game Club rule "never add Game Club and Bar money together" holds: Bar is
never inside a Game Club total, a "total" tile, a per-method table footer or a
Telegram total. It is shown as its own figure.

## Placement

- Collected money's home stays `/collected` (Reports section). Bar is a line
  there, not a new page.
- Collect money form (`reports/CollectMoneyForm.tsx`) used from `/collected`
  and Reports.
- Bar expense from collected: the same `ExpenseModal` "Pay an expense" on
  `/collected`, side Bar.
- Stock purchase from collected (slice 2): the purchase form on its page.
- Owner bot and daily report line (slice 3).
- Not touched: the Reports income entry one-tap collect (Game Club entries
  only); the closing stock page (another change is in progress there).

## Data model (migration 201, additive, slice 1)

Base every function on its latest definition (169, 186, 198 and anything
later); keep signatures and grants.

- `money_collections_method` check: add `'bar'`.
- `method_daily_balances(club, 'bar', from, holder)`: new branch with the flows
  above. Game Club branches: make the collected expense filter also require
  `coalesce(payment_source,'game_club') = 'game_club'` and the reserve filter
  `source = 'game_club'`, so bar rows never leak into Game Club cash.
- `expenses_collected_guard`: allow `payment_source = 'bar'` with a UZS method
  (cash), not reserve, payroll or shortage, same access rule.
- `expenses_never_negative`: a bar expense paid from collected checks
  `assert_collected_never_negative(club, 'bar', date)`; other bar expenses stay
  unchecked.
- `owner_reserve_entries_from_collected` check: allow `source = 'bar'` too.
  `owner_reserve_never_negative`: a bar deposit from collected checks bar
  collected. `move_collected_to_reserve` accepts `p_payment_method = 'bar'`
  (stores `source = 'bar'`, payment method as bar deposits store it today, and
  checks `owner_profit_bucket_available(club, 'bar', …)` with the bar's own
  advisory lock key). If `deposit_owner_profit_to_reserve` (198) has a
  from-collected path, it accepts bar the same way.
- `money_collections_never_negative`: works for `'bar'` through the generic
  asserts.
- `get_collection_balances`: add a `bar` key `{ till, collected }`.
- `collect_money`: accept `'bar'`.
- `get_collected_money_moves`: bar collections, bar expenses paid from
  collected and bar deposits from collected report `method = 'bar'`.
- Rerun-safe, no existing row changed.

Slice 2 adds `stock_purchases.paid_from_collected boolean not null default
false` (fixed once saved), excluded from the bar till and subtracted from bar
collected, checked by `assert_collected_never_negative(club,'bar',date)`, set
through a new request-id overload parameter of `record_stock_purchase` (keep
the 119 signature working), shown in `get_collected_money_moves` as
`kind = 'purchase'` (or `expense`) with method `bar`.

## Architecture (slice 1)

- `src/lib/calculations/collectedMoney.ts`: methods include `bar`; every total
  (`total`, held total, summaries, ledger running totals, footers) is Game
  Club only; a separate `bar` figure next to it. Tests cover that a bar move
  never changes a Game Club total.
- `src/lib/supabase/moneyCollections.ts`: parse the `bar` balance.
- `/api/money-collections`: accept `bar` in `amounts`; validation as today.
  Telegram "money collected" notice: a `🍺 Бар: X` line, kept out of the Game
  Club sum.
- `CollectMoneyForm`: a Bar row (cash only, prefilled with the bar till, capped
  by it), shown when the till or collected holds bar money or the club has bar
  sales that month; Game Club total line excludes it, Bar shown separately.
- `/collected`: held card gets a Bar tile beside the Game Club "In total" and
  methods (its own total, never summed in); metric cards and split bar stay
  Game Club, with Bar as its own row/line where shown; tables show a Bar
  column excluded from the Game Club totals footer and with its own footer
  figure; collectors card counts per side. Move to reserve offers Bar. Pay an
  expense from collected offers the Bar side.
- `CollectedSkeleton` updated for the new tile/column.
- Copy en/ru/uz together: "Bar" / "Бар" / "Bar", "Bar cash" hints.
- Reports "Where the money is": the bar card stays bar money left; add
  "collected X" under it if cheap, otherwise slice 3.

## Tests

- Unit: `collectedMoney.test.ts`, `collectedMoneyLedger.test.ts` (bar kept out
  of Game Club totals), money-collections route test (bar amount, notice line),
  `moneyCollections.test.ts` (bar balance), `CollectedTab`/`CollectedNowCard`
  tests, `migrationReplay`/migration tests per the repo's pattern.
- e2e: extend `REP-010` (or a new id) to collect bar money from `/collected`.

## Module requirements

`docs/modules/collected.md`: new COL-R46… for the Bar line (held tile, form
row, never in Game Club totals, pay from collected bar, move bar to reserve).
`docs/modules/reports.md` if the Collect form copy changes there.

## Slices

1. Migration 201 + calculations + API + Collect form Bar row + `/collected`
   Bar line, bar expense from collected, move bar to reserve. Ships alone.
2. Stock purchases paid from collected bar money (migration 202, purchase form).
3. Owner bot bar line "✅ Забрал" (collect_money bar) and the daily report /
   Reports bar card showing collected bar money.

## Risks

- Bar till below zero on some days: collections are capped by the lowest
  later day of the month, so on such a month only what survives the dip can be
  collected early in the month.
- Stock count edits after a collection change bar sales; the till may then
  read below zero. Not blocked (same as today's purchases).
- Uncommitted closing-stock edits from another task sit in this checkout;
  commit only this slice's files.

## Known gap after slice 1 (moves to slice 3)

The owner bot's bar "🏦 В резерв" still calls `move_owner_profit_to_reserve`
directly, so after bar cash was collected it takes the whole deposit from the
bar till. Slice 3 switches `owner_bot_confirm_any` to
`deposit_bar_profit_to_reserve` (check the lock order against
`owner_bot_mark_lock(…,'bar')`) and makes `owner_bot_undo_any` also delete the
derived `md5(request_id || ':collected')` entry. The bot has had no presses so
far.

## Slice 4: the bar till carries across months (owner OK 3 Dec 2026)

Problem: the bar till restarted at 0 each month (169's Game Club rule), so in
early December, when stock bought outweighed sales, the till read below zero and
Collect offered 0, although November's unspent bar cash was still in the bar.

Rule: the bar till (and collected bar money) is one running balance from
2026-07-02 (`STOCK_PURCHASE_DEDUCTION_START_DATE`), never reset monthly:

```text
bar till(day) = Σ from 2026-07-02 to day of
    bar sales − stock purchases (not from collected) − bar expenses (not reserve, not collected)
    − bar reserve deposits + returns (not from collected, by entry_date)
    − owner bar withdrawals with a business date before 2026-12-04 (club_business_date(club_id, created_at))
    − bar collections
bar collected(day) = Σ collections − bar expenses, purchases and deposits paid from collected
```

Owner bar withdrawals dated before 2026-12-04 count because the owner took that
cash out of the bar (before collecting existed, that was how bar money left).
From 2026-12-04 on a bar withdrawal is only an accounting record of profit, as
on the Game Club side: the cash leaves through a collection, and counting the
withdrawal too would take it out twice, leave the till negative and block bar
collections. The cutoff is `bar_withdrawals_from_till_before` in migration 204.
Carryovers between
months move no cash and are ignored. With real data on 3 Dec the bar till is
Pixel 8 092 106 and Algoritm 10 428 979 (Algoritm equals its unwithdrawn bar
profit; Pixel includes July, August and November profit never withdrawn).

Owner profit, KPI, Reports bar money left (monthly) and withdrawal limits are
unchanged. The till is no longer equal to one month's bar money left; that is
intended.

Changes: `method_daily_balances` bar branch bounds `[2026-07-02, ∞)` for both
holders, plus the withdrawals flow before the cutoff; `method_spendable_from` then caps by every
later day overall. Client: `collectedHeldNow` / summaries and the ledger's
running balance must not reset the bar line monthly (Game Club still does).
A withdrawal paid out of collected bar money (rather than the till) is a
follow-up (the owner bot's "Себе" gap); until then the owner withdraws bar
profit from the till.

## Slice 5: the picked day's bar money in Collect money (owner ask 3 Dec 2026)

The owner wants to take bar money day by day: when a date is picked in the
Collect money form, the Bar row shows that day's bar money and offers it.

- Day's bar money = that day's bar sales − that day's stock purchases (not paid
  from collected) − that day's bar expenses (not reserve, not collected) −
  that day's bar reserve deposits from the till, floor 0, whole sums. Same flows
  as the bar till (201/203/204), one day only. Pure function in
  `src/lib/calculations/` with tests; data read scoped by `club_id`.
- Bar row: hint "Sales that day: X · bar money that day: Y · in the bar till: Z";
  prefilled with min(Y − bar already collected dated that day, till spendable
  from that day), floor 0. A "Take all" (Hammasi) link fills the whole till
  spendable, so older leftovers can still be taken. Cap stays the till spendable.
- Changing the date refreshes both figures. Game Club rows unchanged.
- No migration if the day's figures can be read with existing RLS-scoped reads
  (daily_stock_counts, stock_purchases, expenses, owner_reserve_entries,
  money_collections); otherwise a read-only RPC.
- Copy in en/ru/uz; collected.md and reports.md (REP-R44) requirement updates;
  skeleton unchanged unless the layout changes.

## Slice 6: one bar figure everywhere (owner OK 3 Dec 2026)

Owner: "still bar is not correct, hozir adminda 0 always but bar was sold". Causes
found: the page was opened before 205 deployed; Pixel's 2 Dec closing stock was
never saved (no bar sales known); "Hozir adminda" is Game Club only; Reports'
"Barda qolgan pul" is the month (−137 382) while the bar till runs from July
(8 799 488). Owner approved:

- A. Collect form: when the picked date has no counted closing stock for the bar
  (`get_bar_day_money.counted = false`), the Bar row says so and links to
  Closing stock for that date (`detailLinks`).
- B. "Hozir adminda" in the Collect form shows Game Club and Bar as two lines and
  a total of both (the owner's choice overrides the earlier "never sum" rule for
  this one card only; Game Club totals elsewhere stay Game Club only). Same for
  the Reports "Pul qayerda → Adminda" tile if it is the same figure.
- C. Reports "Barda qolgan pul" shows the bar till now (get_collection_balances
  bar.till, the same figure as the Collect form), with the selected month's bar
  money left as a secondary line ("Dekabr: −137 382"). Formulas unchanged.

Copy en/ru/uz; module files (collected.md, reports.md) and skeletons updated;
no migration expected.
