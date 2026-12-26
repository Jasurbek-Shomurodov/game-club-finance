> Rule 1 (a close takes the whole till) was replaced on 26 Dec 2026 by [close-collects-own-day.md](close-collects-own-day.md): a close takes only that day's money.

# Closing a day collects the bar cash too

Owner, 23 Dec 2026: "yes closing day should collect the bar amount too". This
replaces the earlier rule that a close never takes the bar's cash (COL-R57,
REP-R77) and that reopening leaves it collected (COL-R46, REP-R76).

## Goal and flow

A member closes a day on Reports. The confirm dialog names what will be
collected: the Game Club money and, on a line of its own, the bar's cash.
After confirming, both are collected, dated that day. Reopening the day gives
both back, except money already spent.

## Rules

1. **Amount.** The close takes the bar till as it stands on that day, like the
   Game Club methods: everything still in it, earlier days included. The sum is
   `floor(min(bar.till, bar.shownTill))` from `get_collection_balances(club,
   day)`. `bar.till` alone (the collect cap, COL-R63) adds back stock bought
   after the last count, cash that has already left the till; `shownTill` does
   not. If `shownTill` is not in the reply (before 225), take no bar cash.
   Nothing for a day before `BAR_COLLECTED_START`, or when the sum is not
   above zero.
2. **Two collections.** The bar is its own `collect_money` call with its own
   request id, after the Game Club one. A refused or failed bar collect never
   undoes or fails the Game Club one, and the other way round. Each keeps
   today's single retry on `INSUFFICIENT_BALANCE`. The reply says which side
   failed, so the page's alert names it.

   The Game Club id is random; the never-negative check already refuses a
   second collect of the same money. It does not for the bar, whose cap adds
   back uncounted stock, so the bar's id is derived from the state the close
   read (`closeBarRequestId`): club, day, a `close-bar` tag, the bar money
   already collected and dated that day (`get_bar_day_money`'s `collected`,
   read before the balances) and the sum. Two closes of the day at the same
   moment send the same id and `collect_money` stores it once. An id already
   stored (`false`, or a unique violation) is not a failure and not in `taken`;
   the state is read again, and the same id a second time (a collection undone
   on its own on Collected brought an earlier state back) is a failure, not
   silence. When the day's flows cannot be read and the bar till holds cash,
   nothing is taken and the bar is reported as failed; never a random id.
   Not covered: closes of two different days, or a close and the Collect money
   form, at the same moment. They need a database change.
3. **Only a close takes the bar.** `recollectClosedDays` (COL-R61) stays Game
   Club only: a corrected Game Club expense must not collect bar cash. The bar
   till never resets, so the next close picks up bar money that came back, or
   sales from a stock count saved after its day was closed.
4. **Closing an already closed day** (the POST answers "already ticked") collects
   what is left on both sides, as today for Game Club.
5. **Reopening** gives back every collection dated that day, the bar's
   included, and a request holding both sides goes back whole. Bar money
   already spent, or moved to the reserve, is `kept` and named; one side's
   refusal does not stop the other request.
6. **COL-R48 stands**: bar money is never added into a Game Club total, in the
   dialog, toast, alerts or Telegram. It is a line of its own.
7. **Telegram.** The day-closed notice keeps its lines and adds the collected
   bar sum on its own line after "Собрано" when above zero (Russian, emoji
   first, spaces as separators). It must read differently from the existing
   "🍺 Бар" line, which is what the bar took in that day. Still one message per
   close. The already-closed notice uses the existing "🍺 Бар" line of
   `buildMoneyCollectedNotice`.

## Page

- Close confirm dialog (REP-R46): read the balances for the day when it opens;
  show "Game Club" and "Bar (cash)" with their sums. If the read fails, the
  dialog says the amounts are unknown and still lets the member close. When the
  day has no saved stock count (`get_bar_day_money(...).counted` false), say
  that day's bar sales are not in the sum, with a link to Closing Stock
  (COL-R65's wording).
- Close toast: Game Club sums, then the bar's.
- Reopen confirm and its results: the bar goes back too.
- Collected's bar card (COL-R69): the "Closing a day does not take bar cash"
  note is now wrong. Replace it with one saying closing a day takes it.
- Search all copy (`src/messages/*`, the assistant's prompt and tools, the test
  checklist, docs, runbooks) for statements that closing leaves bar cash, and
  correct them in en, ru and uz together.

## Architecture

No migration, table, RPC or permission change for the close itself (230 and 231
are `bar-money-from-december.md`'s): `collect_money` and
`delete_money_collection` already take the bar. Amount rules are pure functions
in `src/lib/calculations/dayReopen.ts`; `src/lib/closedDayCollect.ts` does the
calls; the dialog reads through the existing readers in
`src/lib/supabase/moneyCollections.ts` and uses the same pure function, so the
dialog and the close cannot disagree on the rule.

## Tests

- Amount: min of the two tills, whole sums, missing `shownTill`, before
  1 December 2026, zero, negative.
- Bar request id: two closes from the same state collect once; close, reopen
  and close again collects again; so does a close after the collected money was
  spent and the same sum was sold again; unreadable flows take nothing.
- Close route: two calls with different ids, bar only, Game Club only, each side
  failing alone, retry per side, already closed day.
- Recollect never takes the bar.
- Reopen: bar given back, bar kept because spent while Game Club returns, a
  mixed request returned whole.
- Against the migration chain (PGlite, as the existing migration tests): close
  a day with bar cash and an uncounted later purchase, then buy and count, and
  check the till never pays the same cash twice; reopen restores it.
- Telegram notice: bar line present, absent at zero, totals unchanged.
- e2e: closing a day shows and collects the bar; reopening returns it. Update
  every existing spec that closes a day.

## Module requirements

Edit COL-R46, COL-R57, COL-R69, REP-R46, REP-R76, REP-R77, REP-R90 to the new
behaviour, and COL-R61 to say the bar is left out. Correct any other line in
`docs/modules/` and `docs/agents/` the change makes false.

## Slices

1. All of the above, one slice.

## Risks

- The first close would have taken the whole old bar balance (Square about 12.6
  million on 23 Dec 2026). The owner answered with "from the december 1 let's do
  the calculation for all bar money": bar money counts from 1 December 2026
  (`bar-money-from-december.md`, migration 230), so a close can take only
  December's. The dialog still shows the sum before confirming.
- December days closed before this change are marked collected (owner, 23 Dec
  2026: "collected mark them"; migration 231, `bar-money-from-december.md`,
  second part), so the first close after it takes only what is new.
- The working tree holds someone else's edits (`src/proxy.ts`,
  `src/lib/publicSite*`, deleted `.githooks/*` and `scripts/db-migrate.sh`):
  leave them alone and out of the commit.
