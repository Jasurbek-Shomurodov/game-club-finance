# Salary balance clarity and one "where the money is" use case

Asked by the owner on 14 December 2026 with two screenshots ("incorrect balance shown").

## What was found (production, read-only)

Neither figure is a wrong calculation; both screens hide part of the picture.

1. **Employee card** (Salaries, Employees). Мухаммад ибн Абдуллох: earned in December
   1 923 193, paid in December 1 100 000, balance 2 433 651. He joined on 21 November and was
   paid nothing in November, so about 1 610 458 carried into December
   (`own.month.carriedIn`). The card lists the month's earned and paid and then the closing
   balance, but not the carried-in amount; that row exists only in the balance modal. The
   three numbers on the card do not add up for the reader.
2. **Record form** (Salaries, Operations). "Klub puli · Terminal · 0" and "Mavjud: 0".
   `get_collection_balances` for the day: every Game Club method has `till: 0` and the money
   under `collected` (terminal 14 514 000, cash 4 538 000, PlayStation 1 755 000), because
   closing a day collects all of it. The form opens on Game Club money, which rightly holds 0,
   and says nothing about the money sitting in Collected money. The expense form reads the
   same holdings and has the same blind spot.

## Goal

- The card's figures add up on the card itself.
- A pay-out form opens on a source that holds money and says where the money is when the
  chosen source holds nothing.
- One use case answers "what does each source hold on this date and which source should a
  form start on", used by the salary record form, the expense form and Owner Profit, so the
  three cannot disagree.

## Placement

No new page or card. Salaries (Employees view card, Operations record form) and the shared
expense form (`src/components/expenses/ExpenseRegistrationForm.tsx`).

## Architecture

- `src/lib/usecases/moneySources.ts` (new): `loadMoneySourceHoldings(db, clubId, date,
  { isOwner })` runs the three reads `useMoneySourceHoldings` runs today
  (`fetchExpenseMethodBalances`, `fetchCollectionBalances`, `fetchReserveHoldings`), unchanged.
  The hook keeps its three `useClubQuery` reads (separate loading and error states, the
  reserve not tied to the date) but takes its loaders from the use case, so there is one
  place that names the reads.
- `src/lib/calculations/moneySourceHeld.ts`: add the pure
  `suggestedMoneySource({ offered, current, method, methods, holdings, heldOf })` (name free):
  given the sources a form offers in order and what each holds, return the first source (and
  method, when the current method holds nothing there but another does) that holds more than
  0; return the current choice when it holds something, when nothing is known yet, or when
  nothing holds anything. Never suggests the reserve or bar money on its own initiative: only
  `game_club` to `collected` (and `bar` to `collected_bar` for the bar side), because those
  are the same money before and after collecting. Whole sums, same rounding as
  `moneySourceHeld`.
- Forms:
  - Salary record form: while the user has not chosen "Paid from" or the method themselves
    in this form session (track "touched"), once holdings are known apply the suggestion
    (through `withSalaryPaymentSource`, so the request id rule of 212 holds). After a save,
    a new kind, employee or date, the suggestion applies again unless touched.
  - When the chosen source and method hold 0 and another offered source holds money, show
    one `InlineAlert` (info tone) under the amount: "Collected money holds {amount}" with a
    button that switches to it. Shown also after the user touched the selects.
  - Expense form: the same suggestion and the same alert, through the same functions.
  - A member who may not pay from collected money (no `collection` feature) gets no
    suggestion and no switch button; the alert then says the money has been collected and
    names no amount they are not allowed to see (check what `get_collection_balances`
    returns for them; if it refuses, show nothing).
- Employee card: when `own.month.carriedIn` is not 0, add a row between the paid row and the
  progress bar: "Carried from earlier months" with the signed amount (a carried advance is
  negative), using the same value and sign as the modal's row. No formula change.

## Data model

None. No migration.

## Design rules

`InlineAlert` and `Button` from PresentationFoundation; no new colours or motion. Card row
uses the card's existing `dl` row markup. Skeletons: the card gains at most one row, check
`SalariesSkeleton.tsx` still matches. Copy in en, ru and uz together.

## Tests

- `moneySourceHeld.test.ts`: the suggestion (till empty and collected holds; method switch;
  nothing known; nothing anywhere; not allowed to collect; reserve never suggested).
- `usecases/moneySources.test.ts`: the three reads with their arguments, owner and member.
- `OperationsForms.test.tsx`: opens on Collected money when the till is empty; keeps the
  user's own choice; the alert and its switch button; amount cap still follows SAL-R76.
- Expense form test: same two behaviours.
- Employee card: the carried row appears with the right sign and the three rows add up to
  the balance; absent when nothing was carried.
- `src/lib/usecases/agreement.test.ts`: the salary form's and the expense form's
  "available" for one source, method and date is one number, and equals Owner Profit's
  collected line where they overlap (keep B1 pinned).
- `e2e/`: only if a spec asserts the form's default source; update it then.

## Module requirements

- `docs/modules/salaries.md`: keep SAL-R74 to SAL-R76; add SAL-R79 (form starts on the
  source that holds the money; alert and switch) and SAL-R80 (card shows the carried-in row).
- The expense form's module file: add the matching requirement with the next free id.
- `docs/agents/architecture.md`: one line for `usecases/moneySources.ts`.

## Slices

1. Everything above in one slice (UI and one use case, no schema change).

## Risks

- Auto-switching a select can surprise: it only ever happens before the user touches the
  selects, and only between a till and its own collected money.
- Collected money is refused by the database for members without the feature; the form must
  never preselect it for them.

## Slice 2: a payment never goes above the balance (owner's rule, 14 December 2026)

"Do not allow to add more than account balance payment. If needed they will use avans not
the payment. Add guard." Today `SalaryManager.save` refuses a payment above
`maxSalaryPayment` with a message (SAL-R39), but the amount field still takes and keeps the
source's whole figure (screenshot: balance 2 433 651, field 14 514 000), and nothing on the
server checks it.

- **One rule, one function.** A pure `salaryPaymentCap({ kind, repaidFrom, maxPayment,
  loansOutstanding, sourceHeld })` beside `maxSalaryPayment` in `src/lib/calculations/salaries.ts`
  (or `salaryPaidFrom.ts` if it needs the source types): for `payment` it is
  `min(maxPayment, sourceHeld)` (source unknown or unlimited: `maxPayment`); for a
  `loan_repayment` from salary `min(outstanding, maxPayment)`, from the owner `outstanding`;
  for `advance` and `loan` the source's figure only (unchanged, SAL-R76); null for kinds
  without an amount limit. The form's cap, the form's validation and the server use it.
- **Form.** The amount field never holds more than the cap: typing more takes the cap
  (SAL-R76's behaviour, now with the balance in it). Under the field, when the balance is
  what limits a payment, one line: "At most the balance: {amount}. For more, record an
  advance." with a button that switches the kind to Advance and keeps the typed amount. A
  payment for an employee whose balance is 0 or an advance cannot be typed at all (cap 0)
  and shows the same line. The existing "Available" label keeps showing what the source
  holds. `save` keeps its check as a last line of defence, through the same function.
- **Server.** `/api/salaries` POST for kind `payment` (not advance, not loan), and a
  `loan_repayment` taken from salary, computes the employee's `maxPayment` with the same
  use case the page uses (`loadSalaryOverview` or its server-side equivalent, with the
  caller's own client so RLS and the snapshot RPC's access rules apply, as of the club's
  business today) and refuses a higher amount with 409 `PAYMENT_ABOVE_BALANCE` and the
  allowed figure, before the RPC. A retried request id that was already recorded is answered
  as today (idempotent), not refused: check for the existing entry first. If the caller
  cannot read what the balance needs (a role the snapshot refuses), find how the page shows
  that role its balance today and use the same path; if there is none, stop and report
  instead of skipping the guard silently. The form maps the code to the existing
  `paymentExceedsBalance` copy and reloads the overview.
- **Not in the database.** The balance formula (base pay, KPI on profit) lives in TypeScript,
  so two payments sent at the same moment could both pass the route's check. Say so in the
  module file; do not port the formula to SQL in this slice.
- **Tests.** The cap function (every kind, settled balance, advance balance, unknown source);
  the form (cap, the line and the switch to Advance); the route (above balance refused,
  exact balance accepted, advance and loan untouched, retried id still answered, repayment
  from salary); `agreement.test.ts`: the balance the route checks against equals the card's
  and the form's on the level-2 club. Update `e2e/` if a spec pays above the balance on
  purpose.
- **Module file.** SAL-R39 edited (cap in the field, server guard), SAL-R76 edited (the cap
  includes the balance for a payment), new id for the advance hint if it does not fit SAL-R39.
- No migration.
