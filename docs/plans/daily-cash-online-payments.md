# Daily Cash: see a day's online payments without counting them

## Goal

The owner asked (26 Dec 2026) to see the stored Click, Payme and Beepul payments
of any day in the app. Today they show only after a tap on Посчитать, which
records a count and tells the club's group. Looking must change nothing.

## Placement

Daily Cash (`/daily-cash`), a card "Online payments" between the day summary and
the month glance, about the date picked in the form. No new page, tab or nav
item. No other page shows it. For checking only: no other figure uses it.

## What the card shows

- The picked day: each source with its total and number of payments, and
  the sum; the moments counted from and up to. For the open day the total so far
  since the last close, marked as still open. A day that ended at the start hour because
  nothing tells when it was closed says so (`DayClose.kind`).
- **No data is not 0.** A day before a source's first payment (`firstDate`), a
  day with no source, or a club without a linked group says "no data" with
  the reason. A day partly before the first payment ever says from when there is data.
- When the day has a saved entry: its saved Terminal amount (not what is being
  typed) and the difference, Terminal minus online, worded neutrally ("Terminal is
  X more than / X less than the online payments", "equal"), with a line that Terminal
  can also hold card payments taken in the club. No danger colour.
- What is not counted: messages to check and services waiting for approval, as
  under the button (reuse its texts).
- "Payments" (owner only): a dialog with the day's payments: time, source, amount
  and payment id, newest first, total at the top equal to the card's. Nothing else.
- "By day" (who sees the month glance): a dialog with the days of the picked month up
  to today: online total and number, saved Terminal, difference; no data stays
  "no data"; the month's online total on top. Tapping a day opens it in the
  form, with the same "discard changes" question as the calendar (CASH-R34).

It loads by itself on opening the page, on a change of date or club, after a save
or delete, when the page becomes visible again, and with a refresh button.
Its loading, empty and error states are its own: a failed read never blocks the form.
An answer for another date or club than the picked one is dropped.

## Who

- Card: the members the count button is for: owner or admin with `daily_cash`.
  Viewers see nothing and get 403.
- By day: also `canSeeMonth`, checked on the server too.
- Payment list: owners only, read with the signed-in user's client, so RLS
  (`monitored_payments_owner_read`, 238) decides.

## Architecture

- `GET /api/daily-cash/online-payments?clubId&date` (the day) and
  `&view=month` (the month's days). Same checks as the POST in the same file
  (share them, no copy), except the lock: a collected or old day can be looked at.
  `cache-control: no-store`. It records no count, sends no message and writes nothing.
  Totals only, never a payment.
- Figures: `loadOnlinePaymentsUntil` (day) and `loadOnlinePaymentsPeriod` with
  `listDays` (month): the use cases of `/payments`, so the figures are the same.
  Add what is missing there, not in the route or the component.
- The list: a function in `src/lib/repositories/onlinePayments.ts` with the
  day's exact range from the server's answer, `fetchAllRows`, a stable order,
  and the columns shown only.
- Terminal and the difference: a pure tested function in
  `src/lib/calculations/onlinePayments.ts`. The saved amount comes from the page's own
  entry read (day) and the server (month).
- No migration.

## Design

PresentationFoundation only (`Card`, `SectionHeading`, `StatTile`, `DataTable`,
`Modal`, `InlineAlert`, `EmptyState`, `IconChip` tones), a skeleton beside the
card and in `DailyCashSkeleton`, works at 360 px and on desktop, dark mode, every figure
tappable only when something is behind it, `en`, `ru` and `uz` together, times in
the club's time zone, money through the shared formatters.

## Tests

- Route: 401, 400, 403 (viewer, other club, admin without the feature), a locked
  and a collected day still answers, future date refused, no count recorded and no
  message sent, no payment id or name in the answer, month only for who may see it.
- Use case and calculation: same totals as `/payments` for the same day and
  month, open day, unclosed day, first-payment day, no data, the difference.
- Component: each state, owner and admin, stale answers dropped, form unsaved input kept.
- Repository: more than 1 000 payments, the range's edges (start included, end excluded
  as in the totals).
- `e2e/payments.spec.mjs`: the card without tapping the button, the list as owner.

## Module requirements

`docs/modules/daily-cash.md`: new CASH-R61 onward, CASH-R02 (order of sections)
and the header table; keep every other requirement, above all CASH-R54 to R60.

## Only where the club has online payments (26 December 2026)

The owner: "if nothing is added to algorithm club do not show calculate button?"

- `loadOnlinePaymentsDay` says what the club has: `linked` (a payment group, its service known
  or not), `history` (no group any more, saved payments), `none`. One small read
  (`fetchOnlinePaymentsUse`), in the answer the card asks for anyway, behind the same checks.
- Button: `linked`. Card with its days and hints: `linked` and `history`. `none`: neither, and
  Terminal and Save are as before the feature.
- Until a club's first answer nothing shows, in the skeleton neither: of the two ways the calmer
  one, as no club ever sees a card or a button go away. The answer is then kept while the app is
  open, so the wait is once per club. A first read that fails shows the card's error with Retry.
- `POST` answers `no_group` without a linked group before it reads a payment; nothing is
  counted, kept or sent.
- The 08:00 report and the message about a closed day already had no line for such a club, but
  the report could still warn of payments in groups no club is linked to: now it does not there.
  Clubs with a group, `/payments` and the bot's private notices still do.
- Requirements: CASH-R70 new; CASH-R02, R47, R54, R57, R69 and TG-R68 changed. No migration.
