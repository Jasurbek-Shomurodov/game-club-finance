# "Bar money now": one bar card that adds up (Reports)

## Goal

Owner, 25 Dec 2026: "what is the diff between bar left and in the bar till now, very confusing" and "why does it show 0?".
He approved replacing the "In the bar till now" card with one card that adds up:

    Bar money now: 2 037 762
    Collected: 3 117 348
    In the till: short by 1 079 586 (more was spent than the till had)

- Figure = bar till now + collected bar money held now, both since `BAR_BALANCE_START`, whatever period is picked.
- Two lines under it: "Collected: X", then "In the till: Y", or, when the till's own running sum is below zero, "In the till: short by Y" (danger tone) with its reason.
- A shortfall is shown, never a bare 0.
- "Bar left for {period}" leaves the card; it stays in the dialog that opens on tap.

## Placement

Reports, the fifth summary card, same place. Only this card and its dialog change. Unchanged: "With the admin"'s Bar till line and total,
the Dashboard, Collected, bar money details, the Collect form, the close dialog, Telegram.

## Architecture

- `src/lib/calculations/barTillBreakdown.ts`: a pure `barTillShortfall(flows)`: how far the flows' running sum is below zero,
  in whole sums, else 0 (under one sum is 0). A pure helper for the card's total: till above zero gives till + collected;
  a shortfall gives collected - shortfall. The total may be negative (danger tone).
- `src/lib/usecases/bar.ts`: `loadBarMoneyNow` also returns the shortfall. `shown_till` above zero means no shortfall, and no second read.
  Only when `shown_till` is 0 read `fetchBarTillBreakdown(db, clubId, businessToday)`. A failed or missing breakdown read gives
  shortfall `null` (unknown), and never hides the till or collected figures other callers use.
  `loadBarTillNow`'s callers must not start making the extra read.
- `src/lib/usecases/moneyWhereabouts.ts` passes the three on (known whatever period is picked, like `barTill.now`).
- Rounding: figure and lines are whole sums and add up exactly as shown.
- Unknown shortfall: keep the till at 0 as today without claiming a shortfall, and do not show a total that may be wrong:
  fall back to the existing "In the bar till now" title and figure, with "Collected: X" under it.
  Till unknown or no bar activity: the existing fallback ("Bar left for {period}") stays.
- Dialog (`BarTillBreakdownModal`): titled "Bar money now". It opens with the same three figures as the card (collected, in the till or
  short by, total), then the existing parts. Its till list must be consistent with the card: with a shortfall the list ends
  "In the till: short by X", without an `other` line that lifts the sum to 0. The bridge from bar left to the till now must not
  contradict it either (it ends in the till, 0, with an `other` line): make it end in the shortfall too, or leave it out then.
  Prefer the first if it stays small and pure. Other surfaces' bridge stays as it is.
- Permissions: the card shows collected bar money to whoever already sees "Collected"'s Bar line on Reports; check that gate and follow it.

## Data model

None. No migration.

## Copy (en, ru, uz together)

"Bar money now", "Collected", "In the till", "short by {amount}", and the reason "more was spent than the till had".
Help text in plain words: cash still at the club plus what the collector has taken, counted from 1 December 2026.

## Skeletons

The card has two lines under its figure: `ReportsSkeleton` and the in-page loader follow.

## Module requirements (docs/modules/reports.md, same commit)

Change REP-R14, REP-R78, REP-R88, REP-R94, REP-R95, REP-R56 where the card or dialog behaviour changes, add a new REP id for the shortfall
and total, and update docs/agents/domain-finance.md's "Bar: three figures" and docs/agents/architecture.md if they describe the card.
REP-R79 and REP-R81 stay.

## Tests

- Pure: shortfall and total (positive till, zero, short, short more than collected, fractions).
- Use case: no breakdown read when the till is above zero; read at 0; failed read gives unknown; `loadBarTillNow` never reads it.
- Dialog: shortfall, no shortfall, unknown.
- Agreement test: the card's collected part equals the Collected page's Bar tile.
- e2e: update the specs that name the card, REP-010 to REP-019 and any other match.

## Slices

1. All of the above, one commit.

## Risks

- `shown_till` is also capped by later-dated entries: it can be 0 while the running sum through today is above zero. That is not a shortfall.
