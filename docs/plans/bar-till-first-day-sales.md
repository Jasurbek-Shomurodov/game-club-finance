# Bar till counts the bar's first day (1 July 2026)

## Goal

Owner's report (12 Dec 2026): Reports "Bar cash left" (the bar till, 6 241 114)
and Owner Profit's Bar "left to take" (7 198 113) differ by 956 999 for Pixel
Gaming, while the Game Club figures agree. They must agree.

## Root cause (checked read-only against production)

- Owner profit's bar bucket (`availableMoney.ts`, migrations 027/029/071) counts
  **every** bar sale of the month and stock purchases dated from
  `STOCK_PURCHASE_DEDUCTION_START_DATE` (2026-07-02). Pixel Gaming sold
  957 000 on 2026-07-01 (85 stock-count rows); it is in July's bar profit and
  was carried month to month (carryovers 923 132 → 2 654 888 → … → 9 186 487
  into December).
- The bar till (204, 205, 217, 218) is a running balance whose **every** flow,
  sales included, starts at 2026-07-02 (`BAR_BALANCE_START`, set equal to the
  purchase cutoff). So the till never saw the 957 000 of 1 July.
- Everything else matches to the sum: till = 82 480 000 − 66 527 438.79 −
  5 182 900 − 4 528 547 = 6 241 114; with 1 July's 957 000 it is 7 198 114
  (owner profit shows 7 198 113; the 1 so'm is whole-sum flooring of fractional
  stock costs). Algoritm has no bar sales on 1 July and is unaffected.
- Owner profit is the long-standing ledger (carryovers and the September
  withdrawal were made against it), and the 1 July sales are real cash. The
  till is the figure to correct.

## Change

The bar's running balance starts on **2026-07-01** (the bar's first day);
stock purchases still count from 2026-07-02 (opening stock of 1 July and
earlier was not bought from the till), exactly as owner profit does.

### Database: migration `219_bar_till_from_first_day.sql` (+ manifest)

Replace, same signature and grants, copying the latest body and changing only
the bar's lower bound from `date '2026-07-02'` to `date '2026-07-01'`:

- `method_daily_balances` (latest body: 218): the `bounds.lo` for `'bar'`.
  The stock purchase clause keeps `greatest(b.lo, date '2026-07-02')`.
- `get_bar_till_breakdown` (217): `v_start` → 2026-07-01 for sales, expenses,
  reserve, withdrawals, collected; both purchase sums keep `>= 2026-07-02`.
- `get_bar_day_money` (205) and `bar_till_cap_balances` (205): read them; change
  only if they bound sales by 2026-07-02 (purchase bounds stay).
- Check every other function that hardcodes the bar's `2026-07-02` start
  (grep the migrations; latest definition wins) and decide the same way:
  purchase cutoffs and the collected-money check constraints (204, 218) stay.

No table, row, constraint or policy changes. Header comment in the style of
217/218 (what is replaced, "No row is inserted, changed or removed").

### Client

- `src/lib/calculations/collectedMoney.ts`: `BAR_BALANCE_START = '2026-07-01'`
  (its own constant, no longer an alias of the purchase cutoff); fix the
  comments here and in `barTillBreakdown.ts`, `barDayMoney.ts`.
- Anything that used `BAR_BALANCE_START` as the purchase cutoff must use
  `STOCK_PURCHASE_DEDUCTION_START_DATE` instead (check each usage).
- The breakdown modal's "From 2 July 2026" text is formatted from the
  constant, so it follows. Check the three locale files for a hardcoded
  "2 July" and update them together if present.
- Do **not** edit `MoneyTakenPage.tsx` or other Owner Profit files: another
  thread is changing them. Importing the constant there needs no edit.

### Tests

- Update `collectedMoney.test.ts` (constant), `barTillBreakdownMigration.test.ts`
  style test for 219 (bar lo is 2026-07-01, purchases stay 2026-07-02 in
  `method_daily_balances` and `get_bar_till_breakdown`).
- A unit test stating the invariant: with the same rows (sales on 1 July,
  purchases on 1 and 2 July, expenses, a pre-4-Dec withdrawal, everything
  carried forward), the bar flows the till counts equal the sum of owner
  profit's bar month buckets less withdrawals.

### Docs / module requirements

- `docs/agents/domain-finance.md` (the 204 section), `docs/modules/collected.md`
  COL-R58 and `docs/modules/reports.md` REP-R88: the start is 1 July 2026,
  purchases from 2 July; note the reason (equals owner profit's bar money when
  everything is carried and nothing collected). Changed requirements keep
  their IDs with "Changed 12 Dec 2026".

## Slices

1. The whole change above (one commit; migration + client constant + tests + docs).

## Risks

- Production effect: Pixel Gaming's bar till rises by 957 000 (6 241 114 →
  7 198 114), so Collect offers that much more bar cash. Reversible by a
  migration.
- The two figures still differ by design after a bar collection or when the
  owner leaves profit uncarried: the till is cash in the bar, "left to take" is
  the month's profit.
