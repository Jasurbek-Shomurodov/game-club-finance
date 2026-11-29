# Collected money page

## Goal and user flow

The owner wants one place that answers "how much money is with the collector right
now?" — money a collector took out of the admin's kassa (migration 169) that is not
yet spent or in the reserve — and lets them move that money on from there.

Flow: Reports → "Where the money is" → tap **Collected** (or the Reports section tab
"Collected") → `/collected`. The top card shows what the collector holds now, by
payment method, with the actions **Move to reserve** and **Pay an expense**. Below:
the period's totals, the split bar, the charts, the collectors, and the
collections / running ledger lists (today's Collected tab, unchanged).

## Placement

- Area: Money (Reports section). New route `/collected`, a page of its own in the
  `reports` section tabs, the way `/daily-report` and `/monthly-report` are.
- It **replaces** the Reports `?view=collected` view (one home per concept,
  `docs/agents/system-design.md` §2). `/reports?view=collected` redirects to
  `/collected` (old bookmarks, the command palette, links).
- Linked from: the "Collected" card in Reports' "Where the money is" (now a link
  to `/collected`), the section tab, `src/lib/commands.ts` if it points at the view.
- Update the system-design placement table: Collected money → `/collected`.

## Architecture

- `src/app/(dashboard)/collected/page.tsx` (Suspense + `CollectedSkeleton`),
  `loading.tsx`, `CollectedPage.tsx` (client; data + actions), `CollectedSkeleton.tsx`.
- Move `reports/CollectedTab.tsx`, `reports/CollectedGlance.tsx`,
  `reports/CollectedTab.test.tsx` into `collected/` (git mv). ReportsPage no
  longer renders the collected view; delete the code that only served it
  (`handleMoveCollectedToReserve`, `handleUndoCollection`, `collectedSummary` if
  unused, the `view === 'collected'` blocks). `ReportsView` loses `'collected'`;
  `ReportsTabs` maps the `collected` tab to the `/collected` page like day/month.
  `ReportsSkeleton` loses its collected variant (it moves to `CollectedSkeleton`).
- Data (all `club_id` scoped, `useClub().selectedClubId`):
  - Period (DateRangePicker, default this business month via `getDashboardRange('month', businessToday)`):
    `fetchCollectedMoneyMoves(club, firstOfPeriodsFirstMonth, range.to)` and
    `fetchProfileNames` — exactly what ReportsPage's `loadReport` does today, and
    `summarizeCollectedMoneyThrough` for the summary.
  - Now: the collected moves of `monthToDateRange(businessToday)` (reuse the period's
    rows when the period already covers it, `periodCoversMoneyNow`). The "With the
    collector now" figure **must** be computed with the same function the Reports
    card uses (`summarizeMoneyWhereabouts(...).collected` or the collected-money
    function it calls), so both always show the same number.
- Access: the `reports` feature; add `/collected` to its `paths` in
  `src/lib/permissions.ts` (and any route list/tests that enumerate paths).

## "With the collector now" card + moving money

Hero card at the top (`Card` + `SectionHeading` + money tiles per method, total),
tappable tiles open the ledger. Actions in its heading:

- **Move to reserve** (owner; `move_collected_to_reserve` is owner-only in the DB):
  the existing `MoveToReserveModal`, limited to what is held now per method.
- **Pay an expense** (owner, or the `collection` feature — same rule as
  `ExpenseRegistrationForm.canPayFromCollected`): opens `ExpenseModal` already set to
  the `collected` payment source. Add a `defaultSource` (or `defaultFromCollected`)
  prop to `ExpenseModal`/`ExpenseRegistrationForm` next to `defaultFromReserve`.
- **Collect money** (header action, `canCollect || isOwner`): the existing
  `CollectMoneyModal` from `reports/CollectMoneyForm.tsx` (import it; do not copy).
- Undo a collection (owner) stays in the lists, as today.

After any save: toast, `announceActivity(clubId)`, silent reload. Error mapping as
in ReportsPage today (`isCollectedInsufficientError`, `reserve_exceeds_available`).

No migration. Letting admins move collected money to the reserve would replace a
financial RPC's guard — out of scope; ask the owner first if wanted.

## Design rules

PresentationFoundation only; tones/accents as the Collected tab uses them
(`accent="reserve"`, warning for held). Every figure tappable or plain per
`detailLinks.ts` rules. Skeleton in the page's shape (hero card, 4 metrics, split
bar, glance, list). Copy in en/ru/uz together: page title, hero title/description,
"Pay an expense", tab label stays `reports.collectedTab`.

## Tests

- Move `CollectedTab.test.tsx` with the component, keep it green.
- Unit test for the hero figure equalling the Reports card's for the same moves.
- `navigation.test.ts`, `commands.test.ts`, permissions tests for the new href.
- `e2e/`: any spec visiting `/reports?view=collected` moves to `/collected`.
- `loadingSkeletons.test.tsx` if it enumerates routes.

## Slices

1. The page, the hero card with Move to reserve / Pay an expense / Collect money,
   routing (tabs, redirect, Reports card link, permissions, commands), the
   ReportsPage cleanup, skeletons, copy, tests. One slice: the page and the removal
   of the old view must land together so `main` never has two homes.

## Risks

- Another thread has uncommitted edits in `ReportsPage.tsx`, `ReportsSkeleton.tsx`
  and the messages JSON in the same checkout. Commit only this slice's hunks.
