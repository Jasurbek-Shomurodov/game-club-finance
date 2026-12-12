# Owner withdrawals from collected money or the reserve

## Goal and user flow

On Owner Profit (`/money-taken`) the owner can only take "month profit"
(Game Club by method, Bar). That figure is till + collected money together,
and taking it lowers neither place: collected money the owner already took
home keeps reading as held on the Collected page, and reserve money can only
leave through "return to a month, then withdraw".

The owner picks where the money physically comes from, as on the salary
form (`docs/plans/salary-paid-from-reserve-collected.md`):

- **Month profit** (today's behaviour, unchanged): All / Game Club / Bar, method.
- **Collected money**: one collected line (cash, terminal, card, PlayStation,
  or the bar's cash). It is still that month's owner profit, so it is an
  ordinary withdrawal of that month and method AND it lowers collected held.
- **Reserve** (UZS account, one pot as in 155): lowers what the reserve
  holds. It is not month profit: no month's left-to-take, earned or
  withdrawn figure changes.

The three pools are shown apart (never one total), and every withdrawal in
the history says where it came from.

## Placement

Owner area, Owner Profit page, the existing withdrawal form and history
(`system-design.md` §2: a new fact joins the page that owns the thing).
Collected (`/collected`) and Reserve (`/reserve`) only list the new move in
their own ledgers and link back with `ownerProfitHref()`.

## Data model: migration `216_owner_withdrawals_from_collected_reserve.sql`

Additive, re-runnable. Confirm 216 is the next free number.

`owner_withdrawals`:

- `paid_from_collected boolean not null default false`
- `taken_on date` (the business day the money left collected or the reserve;
  null on every older row and on month-profit withdrawals)
- source check widened to `('game_club', 'bar', 'reserve')` (find the
  constraint's real definition first; if `source` is an enum, add the value).
- checks: `source = 'reserve'` ⇒ `payment_method is null`, not
  `paid_from_collected`, `taken_on is not null`, `period_month =
  date_trunc('month', taken_on)`, whole sums; `paid_from_collected` ⇒
  `taken_on is not null`, and for `game_club` a method in
  cash/terminal/card/playstation and `taken_on` inside `period_month`.
- index for the reserve reads if useful (`club_id, source`).

A **reserve** row uses the new source so that every existing month formula,
which filters `source = 'game_club' | 'bar'`, never sees it (verify each SQL
reader listed below; do not rely on this sentence).

Triggers (do NOT replace `enforce_owner_withdrawal_month_balance` (051) or
`enforce_owner_withdrawal_payment_method_balance` (066); recreate only their
`create trigger` statements with `when (NEW.source <> 'reserve')`, reading the
current trigger names/timing from 051/066):

- New BEFORE INSERT trigger function `guard_owner_withdrawal_pool`:
  - reserve row: owner only (`auth.uid()` null is allowed as in the other
    guards), `lock_owner_reserve`, `period_month` not in the future,
    `taken_on <= club_business_date`, `amount <= owner_reserve_sums_held`
    else `23514` hint `reserve_insufficient`.
  - collected row: `taken_on <= club_business_date`.
- New AFTER INSERT trigger: a `paid_from_collected` row runs
  `assert_collected_never_negative(club, method or 'bar', taken_on)` (the
  existing P0001 / `COLLECTED_INSUFFICIENT`).
- No UPDATE path exists for users (RLS has read/insert/delete only); add a
  BEFORE UPDATE guard that refuses changing `source`, `paid_from_collected`,
  `taken_on`, `amount`, `payment_method`, `period_month` on a reserve or
  collected row. DELETE needs no check: it only gives money back.

Functions replaced with the same signature (start from the latest
definition, change only what is named):

- `method_daily_balances` (204): the `collected` CTE also subtracts
  `owner_withdrawals` with `paid_from_collected` on `taken_on` (Game Club:
  `source = 'game_club'`, `payment_method = p_method`, `period_month =
  month_start`; bar: `source = 'bar'`, `taken_on` in `[lo, hi)`). The `till`
  CTE is untouched.
- `get_collected_money_moves` (203): a `'withdrawal'` kind (id, `taken_on`,
  method or `'bar'`, `-amount`, comment, created_by, created_at).
- `owner_reserve_balance` (143) and `owner_reserve_balance_on` (195):
  subtract reserve withdrawals in the bucket reserve purchases use
  (`game_club` / `cash`, i.e. counted when `p_source = 'game_club'` and
  `p_payment_method` is null or `'cash'`), dated `taken_on` for `_on`.
  `owner_reserve_sums_held` then follows without change. Check every other
  reader of the reserve's held sums (`owner_reserve_never_negative`,
  `delete_owner_reserve_entry`, `return_owner_reserve`, exchange functions,
  `fetchReserveHoldings`' RPC) still agrees.
- `get_reserve_moves` (162): reserve withdrawals as (`taken_on`,
  `game_club`, `cash`, `-amount`).
- `get_owner_profit_snapshot_with_methods` (124): `withdrawalRows` also
  selects `paid_from_collected, taken_on` and keeps only
  `source in ('game_club', 'bar')`.
- `get_owner_money_bundle` (170): new key `reserveWithdrawals` (the
  `source = 'reserve'` rows: id, amount, comment, taken_on, period_month,
  created_by, created_at).
- Check and leave alone unless they would count a reserve row:
  `get_owner_profit_snapshot` (050; its `withdrawals` list has no source
  filter: add `source in ('game_club','bar')` only there if it is still
  read), `owner_profit_bucket_available`, `withdraw_owner_money_for_month`,
  `withdraw_owner_money_all_by_method`, `get_bar_day_money`, audit triggers
  (111, 183: make sure a reserve row logs and announces without error).

New RPCs (security definer, `search_path = public, pg_temp`, owner only,
granted to `authenticated` like 066's):

- `withdraw_owner_money_from_collected(p_club_id, p_period_month,
  p_payment_method /* cash|terminal|card|playstation|bar */, p_amount,
  p_comment, p_date)`: inserts one ordinary withdrawal of that month (Game
  Club with the method, or Bar with none) with `paid_from_collected` and
  `taken_on = p_date`. The existing month/method triggers limit it by the
  month's profit; the new trigger by collected held. Whole sums.
- `withdraw_owner_money_from_reserve(p_club_id, p_amount, p_comment)`:
  inserts `source = 'reserve'`, `taken_on = club_business_date`,
  `period_month` = its month.

Required notes (108): the new RPCs must go through whatever enforces the
3-word note on withdrawals today.

Run `npm run migrations:manifest`. Add a migration test beside the other
`src/lib/supabase/*Migration.test.ts` files (file content assertions as they
do), and extend `e2e` (PGlite runs the real migrations).

## Architecture (app)

- `src/types/index.ts`: `OwnerWithdrawal` gains `paid_from_collected?: boolean`
  and `taken_on?: string | null`; `OwnerWithdrawalSource` stays
  `game_club | bar`. New `OwnerReserveWithdrawal` type.
- `src/lib/supabase/ownerMoney.ts`: read the new columns and
  `reserveWithdrawals` (bundle key; in the fallback path a separate read
  with `.eq('source', 'reserve')`, and every direct `owner_withdrawals` read
  for month math gets `.in('source', ['game_club', 'bar'])`). Before 216
  (missing column / key) everything behaves as today:
  `poolWithdrawalsSupported = false` hides the new options. Reserve rows
  never reach `calculateAvailableMoneyByMonth` (it indexes by source).
- `src/lib/calculations/ownerReserve.ts`: what the reserve holds (and its
  history/chart series) subtracts reserve withdrawals, in the UZS account,
  with NO month effect (`applyOwnerReserve` does not add them back anywhere).
  Pure functions + tests.
- `src/lib/calculations/collectedMoney.ts`: `CollectedMoneyMove.kind` gains
  `'withdrawal'`; held, ledger, "where it went" breakdown (a new "Taken by
  the owner" key beside `COLLECTED_TO_RESERVE_KEY`) and parsing handle it.
  Tests.
- Every other reader of `owner_withdrawals` in `src` is audited and either
  filters to `game_club`/`bar` or handles the reserve row on purpose:
  `entryHistory.ts`, `assistant/{loaders,datasets,tools}.ts`,
  `telegram/{sendDailyFinanceReport,dailyFinanceReport,activityNotification}.ts`,
  `availableMoney.ts`, `ownerProfitSnapshot.ts`. The daily Telegram report's
  "👤 Выведено владельцами" stays month profit only and gains, only when
  non-zero, a line for the month's reserve withdrawals
  ("🏦 Из резерва владельцем: X", Russian, emoji first, space thousands).
  The activity notice names the pool for a collected or reserve withdrawal.
- Withdrawal form (`MoneyTakenPage.tsx`; move the form into its own
  `WithdrawalForm.tsx` beside the page if that keeps the page readable):
  a "Taken from" `SegmentedControl` first: Month profit | Collected money |
  Reserve (labels from `expenses.paymentSources.*` where they fit; new keys
  in en/ru/uz otherwise). Reserve is owner-only (the whole form already is).
  - Month profit: exactly today's fields and RPCs (OWN-R24 to R27).
  - Collected: a line picker like the method picker (each line with what
    collected holds, lines with nothing disabled, bar listed apart), amount
    limited to `min(collected held for the line on the date, the month's
    withdrawable for that method / the bar)` in whole sums through the same
    `wholeSumLimit` / `clampWithdrawalInput` path; date = business today for
    the current month, the month's last day for a past month. Holdings come
    from `useMoneySourceHoldings` (already used by the salary and expense
    forms) for that date. "Take all" fills the limit. Carry and "Put into
    reserve" buttons are hidden for this pool (Collected has its own move).
  - Reserve: no method, limit = reserve sums held (`reserveSums`), a hint
    that it does not change any month's profit; the month picker does not
    apply (say so in the hint). Carry / reserve buttons hidden.
  - Errors: `COLLECTED_INSUFFICIENT`, `reserve_insufficient`, 23514, missing
    function ⇒ the existing messages / migration-required pattern.
  - Inputs keep `autoCorrect="off" autoCapitalize="off" spellCheck={false}`
    (use `textEntry.ts` helpers as elsewhere).
- History (`WithdrawalHistory.tsx`): each withdrawal row and its details
  modal show a "From" badge: Month profit / Collected money / Reserve.
  Reserve withdrawals are listed in the month they were taken, deletable by
  the owner like any withdrawal, and are NOT in the month card's withdrawn
  total; the month card shows "From reserve X" as its own figure when
  non-zero. Side filter: reserve rows show under All only.
- Delete: same direct delete as OWN-R32 (works for all three; giving money
  back is always allowed).
- Collected page: the ledger lists the withdrawal ("Taken by the owner",
  opens `ownerProfitHref()`); held and the glance figures drop by it.
- Reserve page: history lists it ("Taken by the owner"), held drops, charts
  follow.
- After a save: reload owner money and the holdings silently;
  `announceActivity(clubId)`.

## Slices

1. **Money and form** (everything above). The page keeps its current
   layout; only the form, history, Collected and Reserve ledgers change.
2. **Page redesign** (layout only, no formula change; all OWN requirements
   kept, OWN-R01 rewritten):
   1. Header + month picker (unchanged).
   2. "Where the money is" row of three pool cards, same height, never
      summed: **Month profit** (left to take; Earned, Withdrawn tiles; the
      split bar: the existing headline content), **Collected money**
      (Game Club held and Bar held as two separate figures, "taken from
      here this month"; opens `/collected`), **Reserve** (UZS held, USD
      held, "taken from here this month"; opens `/reserve`; owners only).
      Collected card shows for whoever may read collected balances.
      One column on phones (month profit first), three from `lg`.
   3. Game Club and Bar side cards (unchanged content, OWN-R05/R06).
   4. Form (phones: right after the pool row; `xl`: sticky right column as
      today) beside: breakdown table, reserve card (`ReserveSection`, its
      account tiles now only in the pool card if duplicated: keep the
      "Put all in" actions and links), shortages, write-offs, history.
   5. Trend card moves below the breakdown (it is context, not an action).
   - Tones from `tone.ts` per admin colour direction B (club blue, bar
     orange, reserve keeps its existing tone); components from
     `PresentationFoundation` (`MetricCard`/`AmountCard`/`StatTile` with
     `href` from `detailLinks.ts`); `.stagger` on the pool row; no new
     keyframes or palettes.
   - `OwnerProfitSkeleton.tsx` and the in-page loading states take the new
     shape (three pool cards, two side cards, form, table blocks, trend).
   - Read `DESIGN.md`, `docs/agents/system-design.md` and
     `docs/plans/admin-color-direction-b.md` first.

## Tests

- Unit: `ownerReserve` (held with reserve withdrawals, no month effect),
  `collectedMoney` (withdrawal kind), `ownerMoney` fetch (bundle +
  fallback, pre-216), `WithdrawalHistory` (badges, reserve not in the month
  total), form limit helper (collected = min of the two), Telegram report
  line, activity notice.
- Migration test file for 216.
- e2e (`e2e/`, catalog IDs as the repo does): `OWN-009` owner withdraws
  from collected money: collected held and the month's left both drop by
  it, the history row says Collected; `OWN-010` owner withdraws from the
  reserve: reserve held drops, the month's left and withdrawn do not change;
  deleting each gives the money back.

## Module requirements

- `docs/modules/owner-profit.md`: edit OWN-R24, R25, R27, R28 (the pool
  choice, limits, RPCs, errors), OWN-R23/R44/R57 (history badge, reserve
  rows, month card figure), OWN-R01 and R51 in slice 2; add OWN-R59
  (collected withdrawal), OWN-R60 (reserve withdrawal), OWN-R61 (pool row,
  slice 2). Update "Verified against".
- `docs/modules/collected.md` and `reserve.md`: the new ledger row and that
  it lowers held (next free IDs). `telegram-report.md`: the new line.
- `docs/agents/domain-finance.md`: Owner available money, Owner reserve
  (`reserve held = deposits - returns - purchases - owner withdrawals`) and
  Collected money (`collected held = ... - owner withdrawals from collected`).
  `docs/agents/database.md` if it lists the ledgers/RPCs.

## Risks and open questions

- A month-profit withdrawal still lowers neither the till nor collected
  money (unchanged on purpose; changing it would rewrite every old month).
- Salary KPI or any figure built on "owner withdrawn" does not count
  reserve withdrawals (the money was earned and counted in its own month).
- Game Club collected money starts at zero each month, so last month's
  collected money can be taken only with last month picked.
