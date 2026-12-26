# Closing a day collects only that day's money

Owner, 26 Dec 2026: "only the closed day should be collected not till this.
Improve the logic". Replaces the rule that a close sweeps the whole till
(COL-R57, REP-R46, REP-R77; docs/plans/close-day-collects-bar.md rule 1).

What happened: in Algoritm 18 and 19 December were still open when 20 December
was closed, so that close took Terminal 5 555 000 (three days). A correction
of 19 December was then refused, and the message said the money had been spent.

## Rule

Closing day D collects, per line (cash, terminal, card, playstation, bar):

    floor(min(D's own money not collected yet, what the till can still give from D on)), never below 0

- **Own money (`net`)**: everything that moved that line's till on D except
  collections: income (Terminal holds QR), debt payments, exchanges in and out,
  expenses the till paid, till deposits to and returns from the reserve. Bar:
  sales - till-paid stock - till-paid bar expenses, reserve moves and pre-4-December
  withdrawals. November's carried bar profit (234) is NO day's own money.
- **Not collected yet**: net less the collections attributed to D. Two kinds
  of collection, told apart by `money_collections.own_day` (below):
  - *A day's own* (made by closing a day, by its recollect, or by the one-tap collect of an
    income entry, and every collection created before 2026-12-26 12:52:00 UTC, when the marks began,
    old sweeps included): pays off the day it is dated first; anything over, earlier days, oldest first.
    (Until migration 250 the old ones counted as by hand. In Algoritm, with 18 and 19 December open and
    the 20th reopened, the 21st's own old collection was then charged to the 18th, whose close took too little.
    In production every December collection from before the marks is dated a closed day: a close made it.)
  - *By hand* (the Collect money form and the owner bot): it usually takes older money and is dated the day it is
    taken. It pays off money that is no day's own first (November's bar carryover), then the
    oldest days up to its date, its own day last. While there is carried money, a bar sum taken by hand that is
    exactly the day's own is that day's (the Collect money form offers that sum). (Before the review of 26 Dec every
    collection paid its own day first, so taking older money by hand made the next close collect 0.)
  Attribution of all days' own collections goes before the ones by hand, each in date order.
- **What the till can give from D on**: the lowest running balance from D on
  (the balance standing on D included, also when D has no row), as
  `method_spendable_from`; the bar by its SHOWN till (225), which is never above the
  collect cap.

So: earlier open days keep their money in the till and collect it when they
are closed, in any order; money an old close swept is not taken twice; a day whose
expenses exceed its income collects 0; an earlier shortfall D's money covered
only lowers the sum; a close never fails for these reasons.

The Collect money form, the one-tap collect and the owner bot are unchanged.
No existing collection is rewritten.

## Data (migration, next free number, additive: one column, two new functions)

`money_collections.own_day boolean not null default <false unless the transaction-local
setting app.collection_own_day is 'on'>` (a default expression, so `collect_money` itself is not
replaced and no existing row is updated). `collect_day_money(...)`: same arguments, result, errors and rights
as `collect_money`; it sets that setting for the call only (reset right after, also on failure), calls `collect_money`,
nothing else. Browser roles cannot insert into the table, so the mark cannot be forged beyond what
collecting already allows. The ledger also returns each day's own-day sum (`collected_own`, part of `collected`) and `carried`.

Migration 250 (additive: the read-only ledger function is replaced with the same signature, no row is updated):
`collected_own` = the sum where `own_day` or `created_at < timestamptz '2026-12-26 12:52:00+00'`. The Telegram
report's reader uses the same moment, `COLLECTIONS_MARKED_FROM`; a test keeps the two equal.

`public.get_day_close_ledger(p_club_id uuid, p_date date) returns jsonb`,
STABLE SECURITY DEFINER, `search_path` as its neighbours, the same authorization
and errors as `get_collection_balances` (member of the club; 42501; 22007),
execute revoked from public and anon, granted to authenticated. One snapshot:

- `lines`: per line an array ordered by day of `{day, net, collected, balance}`,
  from `method_daily_balances(club, line, p_date, 'till')`, the canonical flows:
  `net = balance - previous balance + collected`, `collected` = that day's
  `money_collections` of the line. Game Club lines cover p_date's whole month,
  later days included. The bar covers 2026-12-01 on; take the carryover
  (`owner_profit_carryovers`, bar, to_month 2026-12-01) out of 1 December's
  `net` and leave it in `balance`.
- `closed`: ticked dates from the earlier of the month's 1st and 2026-12-01 to the
  month's end.
- `requests`: `{game_club: [...], bar: [...]}` ids of collections dated p_date with a
  line of that side, sorted.

Regenerate the manifest. Do not edit applied migrations.

## Code

- `src/lib/calculations/dayCloseMoney.ts` (pure): parse the reply; dues with the
  attribution above; `planDayClose(ledger, date)` returning the Game Club sums by
  method, the bar sum (only from `BAR_COLLECTED_START`), and what is NOT included:
  - `openDays`: earlier days, not ticked, that would still collect something once D
    is closed: per day Game Club total and bar, oldest first. Never more in all
    than the till holds: work them out one after another, each sum lowering the
    balances from its day on.
  - `rest`: Game Club and bar money the till can give on D that is neither D's
    nor an open day's (November's bar money, a closed day's leftover).
  The attribution helper is shared with `listUncollectedDays`, whose loop now pays the
  collection's own day first, then the oldest: otherwise closing D with an
  earlier day open would make the Telegram report (TG-R57) call that day collected.
- `src/lib/supabase/moneyCollections.ts`: the reader. A missing function throws:
  the side is `failed` / the dialog says unknown; never fall back to the sweep.
- `closedDayCollect.ts` `collectSide`: amounts from `planDayClose`. **Both** sides now
  need a request id derived from the state read, since the till no longer
  empties and would let a second close at the same moment take other days'
  money: rename/replace `closeBarRequestId` with one id of side, club, date, the
  side's existing request ids of that date and the amounts by line in fixed order.
  Keep the loop: stored id -> read again; balance refusal -> one retry. Undoing one
  of two equal collections no longer collides (the ids differ): update that test.
- `recollectClosedDays` (COL-R61): stays Game Club only. A closed day collects only its own
  money, so money that comes back to an open day stays in the till. It must
  now look at every closed day of the month, later ones too: a shortfall on an earlier
  day may have capped a later closed day, and no later close picks that up any more.
  Read the ledger once per month and call the collect only for closed days
  whose plan is above zero (each still re-checked as closed).
- `dayClosePreview`, `dayCloseCollectAmounts`, `dayCloseBarAmounts`: remove when unused.
- `CloseDayDialog`: the same reader and `planDayClose`, so it names what the close
  takes. Bar line shown as today (`barCollectable`; keep the reads it needs in
  parallel). Replace the "earlier days included" note: when there is money not
  included, a block "Not included, stays in the kassa" with one row per open
  day (date; Game Club and bar apart, never added, COL-R48), and for `rest` rows
  "Other Game Club money" / "Other bar money, from before" with a short hint that open days are collected
  when closed and the rest with Collect money. Nothing when there is none.
  PresentationFoundation components, long lists stay readable on a phone, skeletons still match.
- Copy en/ru/uz: `collectionMarkConfirm` (that day's money is collected), `collectionMarkUnknown`,
  the new strings; remove `collectionMarkIncludesEarlier`. Correct every other string or
  comment that says a close takes the whole till (search messages, assistant prompt, CollectedBarCard note).

## The refused correction on Daily Cash (and deleting income in Reports)

When `PATCH`/`DELETE /api/daily-cash` is refused with INSUFFICIENT_BALANCE, find whether a
collection explains it and answer `{code: 'INSUFFICIENT_BALANCE', collectedOn: 'YYYY-MM-DD'}`.
Pure function over the ledger: apply the change to the line's balances (less at the old date on, more
at the new date on; Terminal with QR), take the first day below zero and the
largest shortfall; the answer is the latest day from the entry's date through that first
day whose collection of the line is at least the shortfall. None: no `collectedOn`.
A failed read: no `collectedOn`, same refusal, logged.
Copy (3 locales): "This money was already collected on {date}. An owner can reopen that day in Reports (or undo the collection on
Collected), then make the change and close the day again." Without a date the current message also says
"or collected". Used by DailyCashPage (save and delete) and ReportsPage (delete).

## Tests

- Pure: every case under Rule; attribution (own first, excess oldest first); openDays and rest never exceed
  the till; shortfall before and after D; D without a row; bar carryover; before 1 December; fractions; refusal date.
- On the full schema (as closeDayCollectsBar.test.ts): earlier day open, then closed; an old sweep
  then closing the swept days collects 0 without failure; three open days in several orders always total the
  same; reopen and close again; QR in Terminal; PlayStation; expenses above income; two closes at the same
  moment with other days' money in the till collect once (both sides); bar day without a count; carried
  November bar money stays and `collect_money` can take it by hand; permissions of the new function; plan equals
  what is stored; club scoping.
- Recollect: open day's money stays; later closed day picks up what a removed earlier shortfall frees.
- listUncollectedDays: closing D leaves an earlier open day listed; an old sweep still covers it.
- Route, dialog, messages; `e2e/p0.spec.mjs` REP-020 (the carried money now stays, named as
  not included; adapt the undo-carryover assertion to what is then true) and any other spec that changes.

- Collections from before the marks (migration 250), on the full schema with `created_at` set back: Algoritm's 18 to 21
  December (nothing for the swept days while the 20th stands; income raised on a swept day stays with the open days; the 20th
  reopened, then 20, 18, 19 and 18, 19, 20 closed: each exactly its own, and a recollect takes nothing into the 21st), an old bar close beside
  carried money, and a collection by hand from the cutoff on.
- From the review: A) the 10th open with 700 000, taken by hand dated the 11th, then the 11th earns 600 000: closing the
  11th collects 600 000, the 10th later 0, and `listUncollectedDays` names the 11th; B) close the 10th (500 000), take
  the carried 9 190 000 by hand dated the 10th, close the 9th: 800 000; B2) the carried sum taken by hand before that
  day's bar sales are counted. A hand collection and an own-day one on the same day; undo of either.

## Module requirements

Edit COL-R57, COL-R58, COL-R61, COL-R69, COL-R71, REP-R46, REP-R48, REP-R77, REP-R90, TG-R57, CASH-R29, CASH-R30, and
the matching text in docs/agents/domain-finance.md (about lines 640-660 and 740), with the owner's words and date.
In docs/plans/close-day-collects-bar.md add one line on top saying rule 1 is replaced by this plan.

## Slices

1. All of the above, one slice.

## Known limits

In a club with carried bar money, a day's bar sum taken by hand stops matching the day's own sum when that day is corrected
afterwards or more is taken by hand on the same date; the close then takes the day's bar money from the carried money. The dialog
names the sum before the close and an owner can undo it.
Income raised on an open day that an old sweep covered stays in the till for the open days the sweep covered; a sweep
pays off the oldest day first, so raising an older one shows as left of the latest of them (raise the 18th, and the
19th is named). It is never collected into a closed day.

Reopening a day whose old close swept other days gives all of it back, and closing it again takes only its own: the rest
stays in the till, named in the dialog, until those days are closed (Collect money, or a correction of that month, takes it for days already closed).

A sum taken by hand while an older day is still open counts as that older day's money, also when the person meant
a newer one: totals stay right, and the older day's close then takes less. When a closed day could not collect all its money
because of a later expense, and the money comes back through the FIRST save of a day (a browser insert, no recollect),
it stays named under "Other money" until the next correction of that month or Collect money.

A close and Collect money, or closes of different days, at the same moment are still not
serialised (as before). A stock count saved after its day was closed is not collected by later closes any
more: the dialog names it under "other bar money" and Collect money takes it.
