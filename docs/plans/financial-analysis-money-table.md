# Financial Analysis: money at a glance table

Asked 14 Dec 2026: "add here in table format like we did for Zar Kebab, so at
one look everything is visible: how much withdrawn, how much invested, etc."
Reference: Zar Kebab's "Where we stand today" and "Plan and actual" tables
(icon + label + sub-line per row, amounts right-aligned, a total/result row).

## Goal and user flow

The owner opens Financial Analysis and, without scrolling through cards,
reads one table that says where the month's (or all-time) money went, per
side: money in, spent (of which invested), profit, then the owner money
(earned, withdrawn, put in the reserve, carried, left to take), then what
stands today (in the reserve, owed to the club). Every figure with a page
behind it is tappable.

## Placement

- Area Overview, page `/financial-analysis`. It is an analysis summary of
  figures other pages own, so it joins this page (system-design §2: Financial
  Analysis explains what made the month; owner money already has a section
  here, FA-R20). No new route.
- Monthly view: a new section "Money at a glance" right after the two side
  scorecards, before "Worth a look".
- Overall view: the same table, all-time, as the first block of the Overview
  section (above the two `SideSummaryCard`s).
- The table links out to pages that own each figure; nothing links into it.

## Rules

- **No new formula.** Every cell comes from an existing calculation or use
  case; the table only lays them out. Two columns: Game Club and Bar. The two
  sides are never added together (FA purpose), so there is no Total column.
- Rows that would mix two different figures under one name must not: the
  analysis "Profit" (accrual: new debts count) and the owner "Earned" (cash
  basis: debt payments count, reserve purchases added back) are different
  figures; both rows are shown, each with its own name and a sub-line that
  says what it counts.

## Rows and sources

Group A "The month" / "Since opening" (everyone with `dashboard`):

| Row | Game Club | Bar | Source |
|---|---|---|---|
| Money in | daily cash + new debts | bar sales | `buildFinancialAnalysis` (monthly, same as scorecards); overall: the same totals the `SideSummaryCard`s show |
| Spent | game-club-paid expenses | goods cost + bar-paid expenses | same |
| ↳ of which invested | `investments` category | same | `investedBySourceForMonth` (or an all-time sum over the same rows through one shared helper beside it in `ownerProfitSnapshot.ts`), over the analysis' own expense rows, so it is a part of Spent above |
| Profit | in − spent | in − spent | same as scorecard |

Group B "Owner money" (only with `owner_profit`, from `loadOwnerProfit`;
monthly via `buildOwnerProfitMonth(data, { month, collected: null })`'s
`sides` and `reserve`; overall via `buildOwnerProfitHistory(...).totals` and
the reserve's all-time flows):

| Row | Meaning |
|---|---|
| Earned for the owner | `sides[side].earned` (sub-line: money received after costs; debt payments count when paid) |
| Withdrawn by the owner | `sides[side].withdrawn` (red/negative tone) |
| Put in the reserve | net `reservedNet(reserve.bySource[side])` for the month; all-time: deposited − returned per side |
| Carried | `sides[side].carried`, only when non-zero |
| Left to take | `sides[side].available` (result row, bold; negative = overdrawn, danger tone) |

The rows must close: earned − withdrawn − put in reserve ± carried = left
(within the existing `withReserve` rule: reserve purchases already added to
earned). A unit test pins this on a fixture; if it does not close, show what
the existing figures say and report the gap instead of inventing a formula.

Group C "Today" (as of the business today, both views):

| Row | Source |
|---|---|
| In the reserve | `buildReserveView` over the owner data's reserve ledgers (`balances[side].held`, plus USD held in a sub-line when non-zero); owners with `owner_profit` only |
| Owed to the club (open debts) | Game Club column only (Bar "—"); the open debts total through the debts use case (`src/lib/usecases/debts.ts`) and `debtsView.ts`, the same figure the Debts page shows as outstanding. Add a small `loadOpenDebtsTotal` use case only if none exists, reusing the existing calc |

## Architecture

- Pure builder `buildMoneyAtAGlance(input)` in
  `src/lib/calculations/moneyAtAGlance.ts`: takes the already-computed
  figures (analysis side totals, invested by side, the owner month/totals or
  null, reserve view or null, open debts or null) and returns rows
  `{ key, group, label key, gameClub: number|null, bar: number|null, tone, href? }`.
  It adds nothing but the layout and the "closes" check; unit-tested.
- Component `src/components/financial-analysis/MoneyAtAGlanceTable.tsx` built
  from `PresentationFoundation` (`Card`, `SectionHeading`, `DataTable` or the
  same table pattern used by `PlanPaymentHistoryCard`, `CategoryIcon`/`IconChip`
  for row icons, `Money`/`formatCurrency`), plus `MoneyAtAGlanceTableSkeleton`.
  Mobile: two amount columns stay; labels wrap.
- Monthly page reuses its existing ledgers/analysis; it starts a
  `loadOwnerProfit` read (with `useClubQuery`, as `OverallAnalysis` does) only
  when the member has `owner_profit`, and the open-debts read. Each read has
  its own failure: the owner group shows an inline load error with Retry, the
  other groups still render.
- Links (`detailLinks.ts`): Money in / Spent as the scorecards (FA-R27/R28);
  invested → Reports expenses `category: 'expense:investments'` for the side;
  Withdrawn / Left / Earned → `/money-taken?month=`; reserve → `/reserve`;
  debts → `/debts`. Each only when `canAccessPath` allows; otherwise plain.

## Design

Zar Kebab look adapted to PixelGaming's system: one `Card`, a header row
(Item | Game Club | Bar), group sub-headings, each row an `IconChip` +
label + muted sub-line, amounts right-aligned with thousands separators and
"UZS". Tones from `tone.ts` (withdrawn and negatives danger, left success
when ≥ 0). Result rows (Profit, Left to take) slightly emphasised. Copy in
en/ru/uz.

## Tests

- `src/lib/calculations/moneyAtAGlance.test.ts`: rows from fixtures; owner
  group absent without owner data; debts only in Game Club; the owner rows
  close; nothing summed across sides.
- Component render test (labels, links present/absent by access).
- `loadingSkeletons.test.tsx` if it lists skeleton shapes; update
  `FinancialAnalysisSkeleton`/`OverallSkeleton` with the table's footprint.

## Module requirements (docs/modules/financial-analysis.md)

- FA-R02 and FA-R04 changed: add the table to the order of both views.
- New FA-R40 table rows and sources; FA-R41 its links; FA-R42 its states
  (owner group only with `owner_profit`; own error with Retry; skeleton).

## Slices

1. Calculation + table + monthly view + overall view + copy + skeletons +
   module file (one slice; UI over existing figures, no migration).

## Risks

- Other threads have uncommitted edits in `src/messages/*.json` and
  `docs/modules/README.md`; this slice's commit stages only its own hunks.
- If "Earned" vs "Profit" still confuses, the sub-lines say why; the owner
  can drop either later.
