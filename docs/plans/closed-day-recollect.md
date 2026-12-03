# A closed day collects money that comes back to its till

## Goal

Owner's request (3 December 2026): "fix this issue so next time this won't happen".

Closing a day collects its Game Club money (631cd92, `collectClosedDay` in
`src/app/api/collections/route.ts`). That collect is capped by what the till
can still give from that day on (`get_collection_balances` → `method_spendable_from`,
the lowest later balance in the month). On 3 Dec a duplicate "Izzat 330 000"
cash salary dated 3 Dec was still there when 2 Dec was closed at 18:35, so only
188 000 of 2 Dec's 518 000 cash was collected. At 18:37 the duplicate was deleted;
its 330 000 went back to the till and stayed there uncollected, and 2 Dec shows
"Partly collected".

The rule the owner set: a closed day's Game Club money (cash, terminal, card,
PlayStation; never the bar) is collected right away. So whenever a change puts
money back into the till of a month that has closed days, the latest closed day
covering that money collects it again, the same way closing does.

## Placement

Server only. No UI change, no new page. Reports and Collected already show the
result (the day turns "Collected", the Collected page gains a collection).

## Architecture

- Move `collectClosedDay` (and its result type) out of
  `src/app/api/collections/route.ts` into a shared server module, e.g.
  `src/lib/closedDayCollect.ts` (server-only code; uses the request's
  authenticated supabase client, same RPCs: `get_collection_balances` via
  `fetchCollectionBalances`, `dayCloseCollectAmounts`, `collect_money`).
  The collections route imports it; its behaviour is unchanged.
- New `recollectClosedDays(supabase, clubId, dates: string[])`:
  - For each distinct date, find the latest closed day
    (`daily_cash_collections`, club-scoped) on or before that date and in the
    same calendar month (till balances are per month). Dedupe the resulting days.
  - Run `collectClosedDay` for each such day. Return what each day took.
  - Never throws: a lookup or collect failure is logged (no secrets) and
    skipped; the caller's own change has already succeeded.
  - A member without collect rights gets 42501 from `collect_money`: skip
    silently, as `collectClosedDay` already does.
- Send the existing "money collected" Telegram notice
  (`buildMoneyCollectedNotice(date, taken, actor, null)`, `sendClubNotice`, as
  the collections POST does) for each day that took money, inside `after()`.
  Put that in a small helper next to `recollectClosedDays` so every route
  calls one function.
- Call it, inside `after()` or right after the successful change (keep the
  response shape and status of every route unchanged), from every server
  route whose change can put Game Club money back into the till:
  - `DELETE /api/expenses` – the deleted expense's date (skip bar-paid,
    reserve-paid, collected-paid and USD expenses: they never took till money
    of these methods).
  - `PATCH /api/expenses` – the old and new date when the method or date
    changed.
  - `/api/salaries` deletion of a salary record that had a payment expense
    (`delete_salary_record`; and `delete_salary_employee` if it removes
    payments) – the removed payment dates. Read them before the delete.
  - `DELETE /api/exchanges` – the exchange's date.
  - `DELETE /api/reserve` – a Game Club deposit taken from the till
    (`source = 'game_club'`, not `from_collected`): its `entry_date`.
  - `/api/daily-cash` if it lets a closed day's income be raised (check; if
    closed days are locked, skip it and say so).
  - Any other server route found that deletes or lowers a Game Club till
    outflow (look; list what you hooked in your report).

## Data model

None. No migration.

## Tests

- Unit tests for `recollectClosedDays` with a mocked supabase client: picks
  the latest closed day on or before the date in the same month; ignores
  closed days of another month and later closed days; dedupes; a failure does
  not throw; nothing taken → no notice.
- Route tests: the expenses DELETE/PATCH, salaries delete, exchanges DELETE,
  reserve DELETE call it with the right dates (and not for bar/reserve/
  collected/USD expenses); the response is unchanged.
- Existing collections route tests keep passing.

## Module requirements

- `docs/modules/collected.md`: new COL-R61 "Money that comes back to the till
  of a closed day (a deleted or corrected expense, salary payment, exchange
  or reserve deposit) is collected into the latest closed day on or before
  it in that month, with the usual notice."
- `docs/modules/reports.md`: extend REP-R77 (closing collects) with the same
  sentence or a pointer to COL-R61.
- `docs/agents/domain-finance.md`: one line where closing a day collecting is
  described.

## Slices

1. Everything above.

## Risks

- A route's own change and the recollect run in separate statements: a
  concurrent collect is protected by `collect_money` (refuses more than the
  till holds, retried once).
- Only the current flow is fixed; the 330 000 left on 2 Dec is collected by
  the owner by hand (told already).
