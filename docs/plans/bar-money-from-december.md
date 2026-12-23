# Bar money counts from 1 December 2026

Owner, 23 Dec 2026, asked whether a close should also take the bar cash left
from before December: "from the december 1 let's do the calculation for all bar
money". Ships together with `close-day-collects-bar.md`.

## Goal

The bar till and collected bar money are one running balance from **2026-12-01**
(was 2026-07-01), still never reset monthly. Every place that shows or uses the
bar till reads the new start: Reports, Collected, Collect money, the close
dialog and the close itself, bar money details, Dashboard, Owner Profit, the
reserve, Telegram, the assistant.

Expected on 23 Dec 2026, from the ledgers: Square 3 447 348 (was 12 633 836),
Algoritm 1 988 286 (was 1 988 287). Both clubs use the same start.

## Not changed

- No ledger row is changed or removed. The start date (230) inserts none either;
  the second part (231) only inserts bar collections.
- Period figures (bar sales, purchases, expenses, bar profit, bar left for a
  period) of any month, July to November included, and
  `STOCK_PURCHASE_DEDUCTION_START_DATE`.
- The owner's bar withdrawals cutoff (2026-12-04).

## Database: migration 230 (next free number)

- Replace, same signature, security definer, search_path, revokes and grants,
  from their LATEST definitions: `method_daily_balances` (bar lower bound) and
  `get_bar_till_breakdown` (`v_start`; purchases from the same day). Grep for
  every other function that carries a bar start date or reads the bar's flows
  directly, and list in the header why each is changed or left alone. (Found
  while building: `bar_till_cap_balances` (205) also changes. It adds back stock
  bought after the last count, and must not add back a purchase from before the
  start, which the till no longer takes off.)
- A bar collection, or bar money spent, deposited or withdrawn from collected,
  dated before 2026-12-01 would fall outside the balance and so escape the
  never-negative check. Refuse it in the database: ADD new check constraints
  beside the 2026-07-02 ones (do not drop those). There are no bar collections
  in production, so nothing should violate them.
- No DROP, UPDATE or DELETE. Re-runnable. Regenerate the manifest.

## App

- `BAR_BALANCE_START` and `BAR_COLLECTED_START` in
  `src/lib/calculations/collectedMoney.ts` become 2026-12-01; everything derives
  from them. Remove any copy of the old date in code or in translated text
  ("From 1 July 2026 through ...").
- Trace each reader of the constants: the moves fetch start (COL-R17), the Bar
  row's date gate, `ownerWithdrawalPools` months, `BarTillBridge`, the till
  breakdown, `barDayMoney`.
- `BarTillBridge` and the breakdown must still add up exactly for: December;
  a month wholly before the start; a range crossing 1 December. A period before
  the start must not claim money is in the till; use the bridge's existing
  "before the till started" line, or hide it where nothing can be bridged.
- Owner Profit: earlier months' bar profit keeps its figures. Report what a
  month before December offers as takeable from bar money, before and after.

## Tests

The existing suites at the new start, plus PGlite on the full migration chain:
money from November is not in the till on 1 December; the till, breakdown and
bridge agree; a close takes only money from 1 December on; bar rows from
collected dated before the start are refused; Game Club and USD balances are
identical before and after the migration; re-running it changes nothing.
Update fixtures by moving dates, never by weakening an assertion.

## Module requirements

COL-R08, R17, R47, R49, R50, R57, R58, R59, R60, R62, REP-R78, R88, R95, R46,
R77, DASH-R52, MD-R25, OWN-R59, PUR-R44, AI-R23 as they apply, with the owner's
words and date on COL-R58, and `docs/agents/domain-finance.md`, `database.md`,
`architecture.md`. Correct the Risks section of `close-day-collects-bar.md`.

## Second part: December's bar money on closed days is marked collected

Owner, 23 Dec 2026, right after the start date: "collected mark them". This
replaces "closed days are not touched retroactively" in
`close-day-collects-bar.md`.

- Migration 231, separate from 230 and after it: for every club, each day in
  `daily_cash_collections` from 2026-12-01, earliest first, gets the bar
  collection a close of that day would have made under this slice's rules: the
  whole sum `floor(min(collect cap, shown till))` from that day on, read after
  the earlier days' inserts. Nothing above zero inserts nothing.
- Open days are skipped; their bar money is collected when they are closed.
- Insert-only into `money_collections`: method `bar`, dated that day,
  `collected_by` the member who closed the day, `created_at` now, no comment, a
  deterministic `request_id` per club and day so a re-run inserts nothing twice.
  Reopening such a day must give its bar money back like any other.
- Computed by the database's own functions, not hard-coded sums, since entries
  may still change before the push.
- The never-negative trigger stays on. It checks only a signed-in user's write
  (`assert_method_never_negative` returns when `auth.uid()` is null), so 231 makes
  the same check itself and stops if it fails. No Telegram message may result.
- A club with no bar flows, and an empty database, must pass.

Expected on 23 Dec 2026 (read-only dry run on production):

| Club | Collected in total | By day |
|---|---|---|
| Square `7a9c8427` | 3 117 348 | 13: 182 886, 14: 432 000, 15: 365 500, 17: 615 000, 18: 339 962, 20: 327 000, 21: 855 000 |
| Algoritm `8390a015` | 1 438 285 | 10: 949 785, 21: 488 500 |

Left in the till: Square 330 000 (22 and 23 Dec, open), Algoritm about 550 000
(22 Dec, open). Days before a later shortfall take nothing because that cash
went to stock bought later.

Tests (PGlite, full chain): closed days with a later big purchase, an open day
between closed ones, a re-run, reopening a backfilled day, a normal close after
the backfill collecting only what is new, a club without a bar. Module rows:
COL-R57 and COL-R58 mention it.
