# Entry reserve "done" marks that survive a reload

## Goal and user flow

In Reports, the entry details sheet ("Yozuv tafsilotlari") of a Daily club income
entry lists each payment method (cash, terminal, card, PlayStation) with a
piggy-bank button that moves that method's money into the reserve (REP-R52).
Today the "done" check only appears for methods moved in the current page
session (`entryMoved` state in `ReportsPage.tsx`); after a reload or on another
phone the piggy button is active again, so someone can tap it twice (the
database then refuses with `request_reused` / `day_balance`, but the UI looks
undone).

After this change:

1. A method whose one-tap deposit is stored shows a clear done state in the
   sheet: a success check badge with "In the reserve" text in place of the
   piggy button, on every load, for everyone with Move to reserve.
2. The footer "Move to reserve" (all) moves only the methods not yet done and is
   hidden or disabled when all are done (already the logic of `entryReserveActions`).
3. The closeout list row of such an entry shows the same state: a small reserve
   badge, "In the reserve" when every positive method is done, "Partly in the
   reserve" when some are.

## Amendment: moves made another way (1 Dec 2026)

One-tap moves exist only since 29 Nov; an older entry (for example 21 Nov)
whose cash and PlayStation went into the reserve by the reserve page "Put in"
or the owner bot has deposits under other ids. So besides the id-based marks,
a second signal comes from data already loaded: `reportRows.reserveMoves`
(`get_reserve_moves`: dated by `entry_date`, Game Club side per method,
including deposits from collected money; returns negative).

- `reserveCoveredMethods(activities, moves, date)` in `entryReserve.ts`: a
  method is covered when the day's net Game Club reserve moves of that method
  (`reservedNetBy` over that day's moves) reach the sum of that day's Game Club
  income entries' positive whole amounts for it (and that sum is above 0).
  Every such entry of the day counts the method as done. Dollars never count.
  Reviewer fix: collected money moved into the reserve on day D may have been
  collected earlier, so per method the covered amount is the day's net moves
  less max(0, collected→reserve moves of D − money collected on D), from
  `reportRows.collectedMoves` (amounts taken with `Math.abs`). The owner bot's
  same-day collect-then-reserve still counts in full.
- `entryReserveDoneByEntry({ days, moves, marks, moved })` unions the covered
  methods, the stored id marks and the session marks per entry; both the sheet
  (`movedMethods`) and the closeout badge (`entryReserveStatus`) use it.
- Tests: covered, partly covered (not done), returns cancel out, another day,
  the Bar side and dollars ignored, an earlier day's collection moved on D (not
  done), the same day's collection moved on D (done).

## Placement

Reports page only (`src/app/(dashboard)/reports/`): `EntryDetailsSheet.tsx`
(rows), `ReportsPage.tsx` (load + closeout row). No new page or link.

## Architecture

- The one-tap deposit's id is deterministic: `entryReserveRequestId(entryId, method)`
  (`src/lib/entryReserveRequestId.ts`) and is the `owner_reserve_entries.id`.
  So "already moved" = that id exists as a deposit row.
- New read RPC (migration 196) `get_entry_reserve_marks(p_club_id uuid, p_ids uuid[]) returns uuid[]`:
  `stable security definer`, `search_path public, pg_temp`; refuses (42501) when
  `auth.uid()` is null or `current_user_club_role(p_club_id)` is null (same guard
  as `get_reserve_moves`); refuses (22023) more than 2000 ids; returns the ids
  from `p_ids` present in `owner_reserve_entries` for that club with
  `kind = 'deposit'`. Revoke from public/anon, grant to authenticated, service_role.
  It only answers ids the caller already knows; no amounts.
- `src/lib/supabase/entryReserveMarks.ts`: `fetchEntryReserveMarks(supabase, clubId, ids)`
  → `Set<string>`; empty set when ids is empty or when the function is missing
  (`isMissingDatabaseFunction`, migration compatibility). Throws on other errors?
  No: a failure here must not break the report; log-free empty set plus return.
  (Decide: return empty set on any error, the sheet then behaves as today.)
- Pure helper in `src/lib/calculations/entryReserve.ts`:
  - `entryReserveCandidates(activities)` → `{ entryId, method }[]` for Game Club
    income entries (`isGameClubIncomeEntry`) and each method with a positive
    whole amount (the same parts `entryReserveActions` uses; reuse, do not
    duplicate the filter).
  - `entryReserveStatus(activity, moved)` → `'none' | 'partial' | 'all'` for the
    list badge (based on `entryReserveActions` with `canMoveToReserve: true`).
- `ReportsPage.tsx` `loadReport`: only when `canMoveToReserve`, after the
  snapshot (main path and 047 fallback), hash the candidates' ids
  (`entryReserveRequestId`), call `fetchEntryReserveMarks`, and return
  `entryReserveMarks: Record<entryId, OwnerWithdrawalPaymentMethod[]>` in the
  report rows (empty object in `emptyReportRows`). `movedMethods` passed to the
  sheet = union of `reportRows.entryReserveMarks[id]` and the session
  `entryMoved[id]` (memo or small helper; keep `NO_METHODS` for none).
  The silent reload after a move already runs, so the marks refresh.
- Closeout row: where the row's category/type cell renders, for an entry whose
  status is `partial` or `all` (and `canMoveToReserve`), add a small `Badge`
  (variant matching the reserve/success tone from PresentationFoundation; check
  `Badge` variants) with a check icon and the label. Do not wrap the row in a
  button; the row stays tappable as today.

## Sheet design

In `EntryDetailsSheet.tsx` replace the disabled ghost `IconButton` with a check
for a moved method by a visible pill: success tone check icon + short text
`entryReserve.methodMovedShort` ("In the reserve"), with `aria-label`/title
keeping `entryReserve.methodMoved` ("{method} is in the reserve" as today).
Use `Badge` from PresentationFoundation (success variant) with a `Check` icon,
not bespoke markup. Rows not moved keep the piggy button.

## Copy (en / ru / uz together)

- `reports.entryReserve.methodMovedShort`: "In the reserve" / "В резерве" / "Jamg‘armada"
- `reports.entryReserve.listAll`: "In the reserve" / "В резерве" / "Jamg‘armada"
- `reports.entryReserve.listPartial`: "Partly in the reserve" / "Частично в резерве" / "Qisman jamg‘armada"

(Check the existing uz wording for reserve, "jamg‘arma", and match it.)

## Data model

Migration `migrations/196_entry_reserve_marks.sql` (additive: new function
only, re-runnable `create or replace`), plus `npm run migrations:manifest`.
Document the function in `docs/agents/database.md` RPC table.

## Tests

- `entryReserve.test.ts`: candidates (only daily-cash income, positive methods,
  skips zero/negative), status none/partial/all.
- `src/lib/supabase/entryReserveMarks.test.ts`: empty ids → no call; missing
  function → empty set; returns a set of the ids.
- `EntryDetailsSheet.test.tsx`: a moved method renders the "In the reserve"
  pill and no piggy button for it; the others keep the button.
- e2e: check `e2e/` specs REP-009 / RES-006 still match (selector of the moved
  check may change); update if they look for the old disabled button.

## Module requirements

`docs/modules/reports.md`: edit REP-R52 ("moved methods show a done check" →
stored one-tap moves read back with `get_entry_reserve_marks` so the done
state survives a reload; the done state is an "In the reserve" badge) and add
REP-R7x (next free ID): closeout row badge "In the reserve" / "Partly in the
reserve" for members with Move to reserve. Edit REP-R62 if it mentions
moved-method marks (session marks still clear on club switch).

## Slices

1. Everything above in one slice (migration + reads + UI + copy + tests + docs).

## Risks

- Moves made another way (reserve page "Put in", owner bot) use other ids; they
  mark a method done only when the day's net reserve moves of that method cover
  every income entry of the day (see the amendment). A part of a day's money
  moved another way leaves the methods active; the database still refuses money
  the day's till no longer holds.
- An owner deleting the reserve entry makes the method active again (correct).
