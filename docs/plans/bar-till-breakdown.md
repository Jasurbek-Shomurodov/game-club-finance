# Bar till breakdown on Reports

Owner's ask, 12 Dec 2026: on Reports the "Bar cash left" card shows the bar till
now (6 241 114 for Square) but tapping it opens December's bar money details,
which end at the month's −1 988 374 and never explain the card's figure. A tap
must show what the tapped figure is made of.

## Goal and user flow

Reports → tap "Bar cash left" → a dialog lists how the bar till is made, from
2 July 2026 through today, line by line, ending in the card's figure. Under it,
the picked period's own bar money left with a link to the period's bar money
details (today's tap target). "Bar sales" keeps opening the period's bar money
details.

Checked on production (read-only) for Square, 12 Dec: sales 82 480 000 −
stock 66 527 439 − bar expenses 5 182 900 − owner took before 4 Dec 4 528 547 −
collected 0 = 6 241 114, the card's figure.

## Placement

Reports (the card already lives there, REP-R78). A dialog beside the page:
`src/app/(dashboard)/reports/BarTillBreakdownModal.tsx`, like `MethodDaysModal`.
No new page, no nav item. Nothing else links to it.

## Data model: migration 216 (additive, one new function)

`migrations/216_bar_till_breakdown.sql`: `get_bar_till_breakdown(p_club_id uuid, p_date date) returns jsonb`,
`stable security definer set search_path = public, pg_temp`, the same
authorization and date checks as `get_bar_day_money` (205), `revoke all ... from public, anon`,
`grant execute ... to authenticated`. No table, policy or existing function changes.

It sums the bar till's own flows exactly as the `'bar'` / `'till'` branch of
`method_daily_balances` (204) reads them, from `date '2026-07-02'` through
`p_date` inclusive. Amounts positive as taken:

- `sales`: `daily_stock_counts.bar_income`
- `purchases`: `stock_purchases` quantity × cost_price, `not paid_from_collected`
- `purchases_uncounted`: the part of `purchases` dated after `bar_counted_through(p_club_id)`
  (0 when that is null: 205's cap then leaves nothing out, see `bar_till_cap_balances`; copy its rule exactly)
- `expenses`: `payment_source = 'bar'`, `not paid_from_reserve`, `payment_method is distinct from 'usd'`, `not paid_from_collected`
- `reserve`: bar `owner_reserve_entries` by `entry_date`, deposits less returns, `not from_collected`
- `withdrawals`: `owner_withdrawals` with `source = 'bar'` whose `club_business_date(club_id, created_at)` is in range and before `date '2026-12-04'`
- `collected`: `money_collections` with `payment_method = 'bar'`
- `counted_through`: `bar_counted_through(p_club_id)` (date or null)

Read 204 and 205 before writing it; every filter must match them, since the
dialog must add up to `get_collection_balances(...).bar.till`.
Regenerate the manifest (`npm run migrations:manifest`). Add a migration test in
the style of `src/lib/supabase/barTillCarriesMigration.test.ts`.

## Architecture

- `src/lib/calculations/barTillBreakdown.ts` (pure, tested):
  `barTillBreakdown(payload, till)` → ordered lines
  `sales` (+), `purchases` (−), `purchasesUncounted` (+, "bought after the last count, not taken off yet"),
  `expenses` (−), `reserve` (−), `withdrawals` (−), `collected` (−), and
  `other` = `till − sum of the lines` when it is not within 1 UZS (the till is
  floored, never below zero and capped by later days), so the lines always add up
  to the card's figure. Zero lines other than `sales` are left out. Parse the
  payload defensively (numbers from strings, missing keys as 0).
- `src/lib/supabase/barTillBreakdown.ts`: `fetchBarTillBreakdown(supabase, clubId, date)`;
  a missing function (`isMissingDatabaseFunction`) returns null.
- `ReportsPage.tsx`: when `barTillNow !== null` the "Bar cash left" card takes
  `onClick` (opens the dialog) instead of `href`; when the till is unknown it
  keeps `href={moneyDetailsHref('bar', range)}` as today. The dialog loads
  lazily on open for `(selectedClubId, businessToday)`; if the breakdown is null
  or fails, show `LoadErrorAlert`/fallback and still the link below.
- `BarTillBreakdownModal.tsx`: `Modal` from PresentationFoundation. Title "Bar
  cash left", description "From 2 July 2026 through {today}". Rows: label and
  signed `Money` (success for +, danger for −), then a total row with the card's
  figure. Below: "{period}: X" (`report.barLeft`, the card's helper text) as a
  `ButtonLink` to `moneyDetailsHref('bar', range)`, and a second link "Collected"
  page only if a `collected` line shows (use the existing collected href helper in
  `ReportsPage.tsx`). Skeleton rows while loading (`Skeleton`, inside the modal).

## Design rules

PresentationFoundation only (`Modal`, `Money`, `ButtonLink`, `Skeleton`,
`InlineAlert`/`LoadErrorAlert`); tones from the system; no new CSS. Copy in
`en.json`, `ru.json`, `uz.json` together under `reports.barTill.*`. Dates
through `formatDateOnly`. The page skeleton does not change (same cards).

## Tests

- `barTillBreakdown.test.ts`: the Square figures above add up to 6 241 114; an
  uncounted purchase is added back; `other` appears only when the till differs;
  zero lines are dropped.
- Migration test for 216 (grants, filters named above present).
- Component test for the modal (lines, total, the period link) in the style of
  `PaymentMethodSection.test.tsx`.
- e2e: check `e2e/` for a spec that taps "Bar cash left" on Reports and update it if one does.

## Module requirements (`docs/modules/reports.md`)

- REP-R56 changes: "Bar cash left" opens the bar till breakdown when the till is
  known, else `moneyDetailsHref('bar', range)`.
- REP-R78 kept (figure unchanged); REP-R14 kept (second line unchanged).
- REP-R88 new: the breakdown dialog as above.

## Slices

1. Everything above (one slice; `main` works before and after: before 216 the
   fetch returns null and the dialog shows the fallback with the period link).

## Risks

- The lines must match 204/205 exactly; the `other` line keeps the dialog
  honest if they ever drift, and the Square figures are the regression check.
- Another thread has an untracked plan (`owner-withdraw-from-collected-reserve.md`)
  and may also take migration number 216: check `ls migrations` right before
  handing back and renumber if needed. Do not touch that plan file.
