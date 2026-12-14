# Bar till now and the period's bar money: two figures, two names

Owner's report, 14 Dec 2026: Reports' "Bar cash left" card shows 3 653 353 and
the bar money details page shows 1 589 862 for the same days, so the screens
look like they disagree.

They do not: 3 653 353 is the bar till now (one running balance from 1 July
2026, REP-R78, the owner's choice of 3 Dec) and 1 589 862 is the picked
period's bar money left (REP-R14), which Reports already prints as the card's
second line. Both are right; both are called "bar money left". The fix is to
give each figure its own name everywhere and to show both on both screens,
read through one use case each. No formula changes.

## Goal and user flow

- Reports: the card is titled "In the bar till now" (figure: the till), its
  second line reads "Bar left for {period}: X". When the till is unknown the
  card is titled "Bar left" and shows the period figure alone, as today.
- Bar money details: the headline stays the period's "Bar left" with its date
  range; under the range a line "In the bar till now: Y" shows the same till
  figure as Reports, and opens Reports (where the till's breakdown lives)
  when the member may open it; plain otherwise. Hidden when the till is
  unknown. Game Club money details is unchanged.

## Placement

No new page or card. Reports owns the bar till (REP-R78, REP-R88); the bar
money details page only links to it.

## Architecture

- `src/lib/usecases/moneyWhereabouts.ts`: export
  `loadBarTillNow(db, clubId, businessToday): Promise<number | null>` (the body
  of today's private `loadBarTill` read: `fetchCollectionBalances`,
  `barCollectable`, null on failure). `loadBarTill` calls it. This is the one
  use case for "the bar till now"; Reports (through `readMoneyWhereabouts`)
  and the bar details page both get the figure from it.
- `src/components/money-details/MoneyDetailsPage.tsx`: optional prop
  `tillNow?: { label: string; load: (clubId: string, today: string) => Promise<number | null>; href: string }`.
  Read with `useClubQuery` beside the rows (a failed or null read hides the
  line, never the page). Rendered under the date-range line of the result
  card: label, `Money`, and a link (existing link/tappable pattern of the
  page, `canAccessPath` as MD-R15) to `href`.
- `src/app/(dashboard)/bar-money-details/BarMoneyDetailsPage.tsx`: pass
  `tillNow` with `loadBarTillNow(createClient(), clubId, today)` and
  `href` = Reports' closeout (`reportsHref` / the route constant used
  elsewhere for a plain Reports link; no new query parameter).
- `ReportsPage.tsx`: label `t('barTillNow')` when `barTillNow !== null`, else
  `t('barLeft')`; helper `t('barLeftForPeriod', { period: barPeriodLabel })`
  followed by the amount. `BarTillBreakdownModal.tsx`: title `t('barTillNow')`.
  Remove the `reports.barCashLeft` key if nothing else in that namespace uses
  it (the daily and monthly report namespaces keep theirs: those are period
  figures).

## Data model

None. No migration.

## Copy (en / ru / uz, all three together)

- `reports.barTillNow`: "In the bar till now" / "В кассе бара сейчас" / "Hozir bar kassasida"
- `reports.barLeftForPeriod`: "Bar left for {period}" / "Остаток бара за {period}" / "{period} uchun bar qoldig‘i"
- `dashboard.barTillNow` (details page line): same three strings as `reports.barTillNow`
- `reports.barTill.periodTitle` stays.

## Design rules

`Money` for amounts, existing muted text styles of the result card, no new
colours or motion. `MoneyDetailsSkeleton`: add the extra line's placeholder to
the result card (bar and game club share the skeleton; a one-line shimmer is
fine for both, or pass the variant if the skeleton already takes one).

## Tests

- `src/lib/usecases/moneyWhereabouts.test.ts`: `loadBarTillNow` returns
  `bar.till` when the bar is collectable, null with no bar activity, null on a
  failed read; and an agreement case: for the same stubbed client,
  `readMoneyWhereabouts(...).barTill.now === await loadBarTillNow(...)`.
- If `src/lib/usecases/agreement.test.ts` has a natural place, add the same
  equality there too.
- Update any test or `e2e/` spec that asserts the old "Bar cash left" text on
  Reports or the modal title.

## Module requirements

- `docs/modules/reports.md`: REP-R14, REP-R78, REP-R88, REP-R56 keep their
  figures and taps; edit their wording to the new names ("In the bar till
  now", second line "Bar left for {period}").
- `docs/modules/money-details.md`: add MD-R23 (next free ID): the bar page
  shows "In the bar till now" from `loadBarTillNow` (the same figure as
  REP-R78) under the headline's range, linking to Reports when permitted,
  hidden when unknown; with its test.

## Slices

1. Everything above (one slice, UI and copy plus one extracted use case).

## Risks

- `useClubQuery` on the details page needs the business today
  (`useBusinessToday` is already imported there).
- Do not change `report.barLeft`, `summarizeMoneyDetailRows` or any RPC.
