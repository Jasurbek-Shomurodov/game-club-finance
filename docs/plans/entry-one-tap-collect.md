# One-tap collect from an income entry (replaces one-tap move to reserve)

## Goal

The owner asked (1 December 2026): on the Reports income entry sheet ("Entry
details", a Daily club income entry split by method), the per-method piggy
button, the bottom "Move to reserve" button and the "In the reserve from this
day" card must not put money into the reserve. The reserve is only money kept
aside to buy things. The one-tap action must **collect** the money: take it
out of the admin's till into collected money (migration 169, the Collected
money page), with the collect icon (`HandCoins`, as the Collect money button)
and collect wording.

User flow: open Reports → tap a Game Club income entry → each method row with
money has a HandCoins icon button "Collect {method}"; tapping it collects that
method's whole sum, dated the entry's business day. The footer button
"Collect money" collects every method not yet collected in one go. A collected
method shows a green "Collected" badge in place of its button. Below the rows a
"Collected on this day" card shows the day's collections and opens the
Collected page for that day.

## Placement

Reports → closeout → entry sheet (`EntryDetailsSheet.tsx`), wired in
`ReportsPage.tsx`. Collected money's home stays `/collected`; the sheet only
links to it (`collectedHref({ from: date, to: date })`). Reserve deposits stay
on Owner Profit / the reserve page / "Put in" (REP-R45), unchanged.

## Architecture

- **Who:** members who may collect: `canCollect || isOwner` (the same gate as
  the Collect money button; `collect_money` checks `collection` or owner).
  `canMoveEntryToReserve` no longer gates anything on the sheet.
- **Request id:** new `entryCollectRequestId(entryId, method)` in
  `src/lib/entryCollectRequestId.ts` (or generalise `entryReserveRequestId.ts`
  with a namespace argument; keep `entryReserveRequestId`'s output unchanged
  because stored reserve marks depend on it). Namespace
  `entry-collect:<entryId>:<method>`. One `money_collections` request per
  method, so a repeat tap is stored once (`collect_money` returns false for a
  used request id).
- **API:** extend `POST /api/money-collections` to also accept
  `{ clubId, date, parts: [{ requestId, method, amount }], comment? }`
  (validate each part as today: UUID, collected method, positive whole
  amount, distinct methods, at most 4). It calls `collect_money` per part in
  order with `p_amounts = { [method]: amount }`, stops at the first refusal,
  and returns `{ saved: method[], alreadyStored: method[], failure?: { method,
  code } }` (codes as today: FORBIDDEN, INSUFFICIENT_BALANCE, INVALID_REQUEST,
  SERVER_ERROR). One Telegram `buildMoneyCollectedNotice` for the parts newly
  saved (not for repeats). The existing single-request body keeps working
  unchanged (the Collect money form and its tests).
- **Done marks (survive reload):** new `fetchEntryCollectMarks(supabase,
  clubId, requestIds)` in `src/lib/supabase/entryCollectMarks.ts`: select
  `request_id` from `money_collections` where `club_id = clubId` and
  `request_id in (...)` (RLS already lets reports/expenses/collection members
  read it), chunked under the URL limit; returns a Set; `[]`/empty on a
  missing table. No migration.
- **Pure logic** (`src/lib/calculations/entryCollect.ts`, reuse
  `entryMethodRows`, `isGameClubIncomeEntry`, the parts logic of
  `entryReserve.ts`; move shared helpers rather than copy them):
  - `entryCollectActions({ canCollect, activity, collected, reserved })` →
    `none` | `open { methods, collected, reserved, all }`; a method already in
    the reserve (see below) gets neither a button nor a collect, only its
    existing "In the reserve" badge; `all` = methods neither collected nor
    reserved.
  - `collectCoveredMethods(activities, collectedMoves, date)`: a method is
    collected when that day's `kind: 'collect'` moves of the method reach what
    that day's income entries brought in by it (collections from the Collected
    page or the owner bot count).
  - `entryCollectDoneByEntry({ days, collectedMoves, marks, moved })` like
    `entryReserveDoneByEntry`.
  - `entryCollectStatus` → `none | partial | all` for the closeout row badge.
  - `collectedOn(collectedMoves, date)`: sum of `collect` moves dated that day.
- **Reserve history stays visible:** methods already moved into the reserve by
  the old one-tap (stored marks, 196) or covered by the day's reserve moves
  keep their read-only "In the reserve" badge (current `entryReserveDoneByEntry`,
  now loaded for collect-capable members too, not only `canMoveToReserve`). No
  reserve button is offered anywhere on the sheet any more.
- **Sheet:** per-row `IconButton` with `HandCoins` (tone success/collected,
  not reserve), label `entryCollect.collectMethod`; footer primary `Button`
  with `HandCoins`, `entryCollect.collectAll`; collected badge
  `entryCollect.methodCollectedShort` with aria `entryCollect.methodCollected`;
  card "Collected on this day" (`HandCoins` `IconChip`, `collectedOn`) linking
  to `collectedHref({from: date, to: date})`, shown to collect-capable members
  when above zero. Remove the "In the reserve from this day" card.
- **Page handler:** `handleEntryCollect(amounts, which)` replaces
  `handleEntryMoveToReserve`: same pending guard, club-switch guard, toasts
  (`entryCollect.collectedToast` / `alreadyCollectedToast`), partial failure
  message, error map (INSUFFICIENT_BALANCE → "the till holds less on that day"
  style copy), silent reload. Club switch clears `entryCollected` like
  `entryMoved` (REP-R62).
- **Closeout row badge (REP-R73):** "Collected" / "Partly collected" success
  badge from `entryCollectStatus`; keep the existing "In the reserve" badge
  when a method is in the reserve.

## Data model

None. `money_collections`, `collect_money` and RLS are reused as they are. No
migration; no existing row is touched.

## Copy (en/ru/uz together, new `reports.entryCollect` block)

- collectAll: Collect money / Забрать деньги / Pulni olish
- collectMethod: Collect {method} / Забрать: {method} / {method}ni olish
- collectedThatDay: Collected on this day / Забрано в этот день / Shu kuni yig‘ilgan
- collectedToast: Collected: {parts} / Забрано: {parts} / Yig‘ildi: {parts}
- alreadyCollectedToast: Already collected: {parts} / Уже забрано: {parts} / Allaqachon yig‘ilgan: {parts}
- methodCollected: {method} collected / {method}: забрано / {method} yig‘ildi
- methodCollectedShort: Collected / Забрано / Yig‘ilgan
- listAll: Collected / Забрано / Yig‘ilgan
- listPartial: Partly collected / Частично забрано / Qisman yig‘ilgan
- errors / partial: reuse existing collect form error copy where it exists.

Remove `entryReserve` keys that are no longer used (keep `methodsTitle`,
`methodMoved*`, `listAll/listPartial` if the reserve badge still uses them).

## Tests

- `entryCollect.test.ts` (actions, covered, done, status, collectedOn; a
  reserved method is not offered).
- `entryCollectRequestId` stable and distinct from `entryReserveRequestId`.
- `entryCollectMarks.test.ts`.
- `src/app/api/money-collections/route.test.ts`: `parts` body, stop at first
  refusal, repeat not re-notified, one notice, old body unchanged.
- `EntryDetailsSheet.test.tsx`: collect buttons/badges/card; no reserve button.
- e2e: update `RES-006` and `REP-009` (they test the one-tap reserve move) to
  the collect flow; keep their IDs only if their subject stays, otherwise
  add new IDs and mark the old ones removed.

## Module requirements (`docs/modules/reports.md`)

- REP-R52: rewritten for one-tap collect (who, request id, parts API, done =
  stored mark / moved since open / day's collections cover; reserved methods
  show "In the reserve" read-only, no button). Update the "Who" row.
- REP-R53: marked removed; new requirement for "Collected on this day" card.
- REP-R73: badge is Collected / Partly collected (reserve badge kept).
- REP-R62: clears the collected marks too.
- Check `docs/modules/collected.md` (or equivalent) and add that one-tap
  collections from an entry appear there as ordinary collections.

## Slices

1. Everything above in one slice (logic, API, sheet, page, copy, tests, e2e,
   module file). Leaves main working.

## Risks / open questions

- Entries already moved into the reserve by the old button (e.g. 30 Nov,
  7 590 000): left as they are, shown "In the reserve". Whether to return them
  from the reserve and collect them instead is the owner's call (a
  destructive change of existing rows); not part of this slice.
- `collect_money` refuses more than the till holds on that day (and later
  days); a day whose cash already left the till shows the refusal message.
