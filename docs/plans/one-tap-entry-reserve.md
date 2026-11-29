# One-tap move to reserve from Entry details

## Goal and user flow

In Reports, the Entry details sheet of a Daily club (Game Club) income entry lists
its payment methods (Cash, Terminal, Card, PlayStation), each with a piggy-bank
button, and a "Move to reserve" footer button. Today both close the sheet and open
the reserve deposit form (`ReserveDepositModal`), and only an owner sees them.

New flow:

1. A member with the new **Move to reserve** permission taps a row's piggy bank.
2. The money moves **right away**: no confirm dialog and no form. The app sends one
   deposit through `/api/reserve` (the existing route) for that method and amount,
   dated the entry's business date, month = that date's month, source `game_club`,
   comment empty. The route already posts the Russian Telegram notice
   (`buildReserveMoveNotice`, "🏦 В резерв: …") to the club's group.
3. While it is sent, the tapped button shows a spinner and every reserve action in
   the sheet is disabled; a double tap is ignored.
4. Success: a toast naming what moved ("PlayStation 135 000 UZS moved to reserve"),
   sheet stays open, report reloads silently so "In the reserve from this day"
   updates. Refusal: the sheet shows the translated `ownerReserve.errors.<code>` in
   its error alert.
5. The footer "Move to reserve" does the same for all methods at once (no confirm),
   sent with `requestReserveDepositByMethod` (one request per method, stops at the
   first refusal; stored parts are named with `ownerReserve.depositAllPartial`).

There is no confirm and no undo (deleting a reserve entry stays owner-only on the
reserve page); the database still refuses money the day or the month does not hold.

Repeat taps: each part's id is derived from the entry (`entryReserveRequestId`,
SHA-256 of `entry-reserve:<entryId>:<method>` shaped as a UUID), so a second tap on
the same entry and method, in any session, is the same deposit: the database returns
`created = false`, `/api/reserve` replies `recorded: 0` and sends no Telegram notice,
and the sheet says "Already in the reserve: …". A different amount or day under the
same id is refused with hint `reserve_request_reused` (194), shown as
`ownerReserve.errors.request_reused` ("This entry's money is already in the reserve.
Use the reserve page to move more."), and that method is marked done. The owner bot
leaves this hint unmapped (logged as a failure, not answered). A method stored from the sheet is shown as done
(disabled check button) for the rest of the page's life, and the footer sends only
the methods not yet moved.

## Placement

Reports → Entry details sheet (existing). Nothing new elsewhere. The owner-only
`ReserveDepositModal` stays for the Payment method section and the reserve page.

## Permission

- New feature key `reserve_deposit` in `FEATURE_DEFINITIONS` (`src/lib/permissions.ts`),
  `paths: []`, label "Move to reserve", description "Admins: move a Daily club entry's
  money into the owner reserve from its details in Reports, with one tap, dated the
  entry's day. The club's Telegram group is told. Needs Reports access." Not in any
  role default: owners always have it, admins only when an owner ticks it on Team.
  A viewer with it gets nothing (`canMoveEntryToReserve(role, access)`: owner, or
  admin with the feature; the database checks the same).
- Team's access panel lists it automatically (it iterates `FEATURE_DEFINITIONS`);
  check `MemberAccessPanel` renders a `paths: []` feature like `collection`.
- `FEATURE_LABELS` in `src/lib/telegram/activityNotification.ts` gets a Russian label
  ("В резерв").
- ReportsPage: `canMoveToReserve = canMoveEntryToReserve(role, featureAccess)`
  instead of `isOwner` for the sheet. `reservedThatDay` stays owner-data (it is fine
  to show 0 to admins if their reserve moves aren't loaded; do not widen reads).

## Data model — migration `194_reserve_deposit_feature.sql`

Non-destructive in effect but replaces a financial RPC (ask the user before push):

1. Re-add `club_memberships_feature_access_valid` with `'reserve_deposit'` added
   (copy 103's list + the new key). `featureAccessConstraint.test.ts` must pass.
2. `create or replace function public.move_owner_profit_to_reserve(...)` — identical
   to 162's body except the guard: the owner passes as before; anyone else needs
   `current_user_club_role = 'admin'` AND the `reserve_deposit` feature AND
   `p_source = 'game_club'` AND `p_date is not null` (wrapped in `coalesce(..., false)`
   so a null never lets a call through), else 'Move to reserve access is required.'
   errcode 42501. The owner bot (193) acts as the owner, so it keeps working. Keep
   revoke/grant lines.
3. `return_owner_reserve`, `delete_reserve_entry`, exchanges: unchanged (owner only).
4. `npm run migrations:manifest`.

Migration tests: follow the pattern of `reserveEntryDateMigration.test.ts` /
`ownerReserveMigration.test.ts` (string checks on the SQL): the guard uses the
feature, the rest of the function matches 162.

## Code

- `src/lib/calculations/entryReserve.ts`: rename doc comments "owner" → "member with
  Move to reserve"; logic unchanged.
- `EntryDetailsSheet.tsx`: `onMoveToReserve(amounts, which)` is the callback; the
  page now handles it directly instead of opening the form. A `moving` prop
  (`method | 'all' | null`) puts a spinner on the tapped button and disables the
  piggy-bank buttons and footer while a move is in flight. `canOpenReserve` keeps
  "In the reserve from this day" linked to the reserve page for owners only (the
  page is owner-only); other members see it plain.
- `ReportsPage.tsx`: new `handleEntryMoveToReserve(amounts, which)`: no confirm;
  `requestReserveDepositByMethod(clubId, { month, date, comment: '', parts })` with
  fresh `crypto.randomUUID()` ids per part (kept in a ref per (entry, day, method,
  amount) until stored, so a retry after a network failure reuses the id). Guard
  double taps with a ref. On success `showToast(movedToast)` naming the parts,
  `reloadReport({ silent: true })`. On failure set the sheet's `actionError` to
  `tor('errors.<code>')`; if some parts were stored, name them with
  `ownerReserve.depositAllPartial` (the form's `storedParts` copy talks about fields
  below, which the sheet has none of) and reload.
- `/api/reserve/route.ts`: unchanged (the RPC is the boundary; its comment
  "Owner access" → "Move to reserve access").
- Translations en/ru/uz: `team.features.reserveDeposit` + `reserveDepositDescription`
  for `reserve_deposit`; `reports.entryReserve.movedToast` ("{parts} moved to
  reserve"), `alreadyMovedToast` ("Already in the reserve: {parts}"), `methodMoved`
  ("{method} moved to reserve"). `ownerReserve.errors.forbidden` becomes role-neutral
  ("You don't have access to this reserve action."); new `ownerReserve.errors.request_reused`
  (code `request_reused`, 409 in `/api/reserve` and `/api/reserve/exchange`). No confirm keys.
- `src/lib/ownerReserveRequests.ts`: `requestReserveDepositByMethod` also returns
  `alreadyStored` (saved methods whose reply said `recorded: 0`).

## Tests

- `permissions.test.ts`: `reserve_deposit` not in admin/viewer defaults, owner has it,
  admin with explicit access has it.
- `EntryDetailsSheet.test.tsx`: buttons render only with `canMoveToReserve`; disabled
  while `moving`, spinner on the tapped one; the reserved-that-day card is plain
  without `canOpenReserve`.
- Migration test for 194.
- `featureAccessConstraint.test.ts` passes.
- `activityNotification` tests if they enumerate labels.
- `entryReserveRequestId.test.ts`: stable, distinct per entry and method, SHA-256 based.
- `ownerReserveRequests.test.ts`: `alreadyStored` from `recorded: 0`.
- e2e: RES-006 rewritten for the one-tap flow (one POST per method dated the entry's
  day, toast, buttons disabled in flight, partial refusal message, repeat tap reuses
  the id). RES-008: a plain admin sees no actions; once granted, moves PlayStation.

## Slices

1. Everything above in one slice (permission + migration + UI + copy + tests).

## Risks

- One tap moves money with no confirm, so a mistaken tap needs the owner to delete
  the entry on the reserve page.
- Direct deposit skips the form's till cap; the database still refuses money the day
  doesn't hold (`day_balance`) or the month's profit lacks (`exceeds_available`);
  the error shows in the sheet.
- Replacing `move_owner_profit_to_reserve` is in the ask-first list.
