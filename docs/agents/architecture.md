# Architecture guide

Read this for runtime boundaries and data flow. Domain and database rules live
in their focused guides.

## Runtime shape

The application uses Next.js App Router, React, TypeScript, Supabase, Tailwind,
next-intl, and Recharts.

```text
request
  -> src/proxy.ts (cookie-aware auth routing)
  -> dashboard server layout/bootstrap
  -> client page and selected-club context
  -> Supabase query/RPC
  -> pure src/lib/calculations functions
  -> translated UI
```

`src/proxy.ts` avoids a duplicate remote `getUser()` when an auth cookie exists;
the protected dashboard layout performs the authoritative validation. Do not
move authorization entirely into cookie presence.

## Public pages

The site root (`/`) is the public landing page for every visitor: the brand
page named by `PUBLIC_SITE_BRAND_SLUG` (default `pixel-gaming`), or a redirect
to `/login` while that brand is unpublished. Its header Login button opens
`/login`; sign-in and every "back to the app" link go to `DASHBOARD_PATH`
(`/dashboard`, `src/lib/routes.ts`). `/club/<slug>` and `/brand/<slug>` are
public too. The proxy lets these through without Auth; they read only the
anonymous showcase RPCs.

## Supabase clients

| Module | Use |
|---|---|
| `src/lib/supabase/client.ts` | Browser components. Singleton client with a safe read cache. |
| `src/lib/supabase/server.ts` | Server components and authenticated server reads. Uses cookies and `auth.getUser()`. |
| `src/lib/supabase/service.ts` | Trusted server-only jobs such as Telegram delivery. Bypasses RLS. |

Never import the service client into a client component. Its key is privileged.

## Authentication and club context

`getDashboardBootstrap()` authenticates the user and loads profile,
memberships, clubs, per-club feature access, business-day start, and enabled
payment methods through `get_dashboard_bootstrap`. React `cache()` shares that
work inside one server request. A direct-query compatibility fallback remains
for deployments where migration 048 has not reached the database yet.
Remote user validation and the independently authorized bootstrap RPC run in
parallel; account data is returned only after `auth.getUser()` validates the user.
The protected layout streams a data-free placeholder during bootstrap, then
the authenticated shell. A separate dashboard snapshot Suspense boundary keeps
financial reads from blocking that shell. Do not render protected content in
the outer fallback or cache authentication across requests. Anonymous protected
requests redirect in the proxy without a remote auth call.

`DashboardShell` owns the selected-club client context and refreshes membership
data. The selected club is remembered in the
`game-club-finance-selected-club-id` cookie. Treat that selection as UI state,
not authorization: queries still require `club_id`, and RLS must authorize it.

Navigation visibility and redirects use `src/lib/permissions.ts`. Database RLS
in migration 033 mirrors those feature gates. A new feature or route may require
changes in both places.

Screens that belong together share one sidebar item and are joined by tabs
beside the page title (`src/lib/navigation.ts`, `SectionTabs`): **Bar**
(closing stock, write-offs, stock purchase, products, promotions) and **Team**
(team, edit history). **Owner Profit** is a section of one screen, and the
owner reserve has a sidebar item of its own right after it (owners only,
lit by `isSidebarItemActive` on `/reserve` alone). Every tab is still its own
route with its own page title and feature gate; the sidebar item opens the
first tab the member can open and is hidden when there is none, and a member
with a single tab sees no tabs. Add a screen to a section in
`SECTION_TABS`, pass `useSectionTabs(section)` to its `PageHeader`, and cover
it in `e2e` (NAV-001). A page with views of its own (the reserve's
overview/history) switches them in the page body, not in the header.

On phones (below `lg`) the shell also shows a bottom bar
(`components/layout/BottomNav.tsx`): the first four screens of
`primaryNavItems` the member can open, plus **More**, which opens the menu
drawer. The bar is not rendered while a field has focus (the keyboard is up)
or while the drawer is open. The shell publishes its height as the CSS
variable `--bottom-nav` (0 when the bar is absent or on wider screens); a
page's own sticky bottom bar must sit at `bottom-[var(--bottom-nav,0px)]`, as
the Closing Stock Save bar does, never at `bottom-0` (NAV-002).

Two surfaces reach any screen or frequent task without the menu, both fed by
`src/lib/commands.ts` (`quickActions`, `commandPages`, access-filtered):
the command palette (`components/layout/CommandPalette.tsx`; ⌘K / Ctrl+K or
the top bar's search button) and, on phones, the quick-add sheet behind the
bottom bar's "+". An action that should open a form on arrival (add expense,
add debt) calls `requestQuickAction` before navigating and the page picks it
up with `useQuickAction` (`src/lib/quickActions.ts`): in memory, consumed
once, expiring after ten seconds, never in the URL. To add an action, add it
to `quickActions`, give it an icon and `commands.*` copy, and, if it opens a
form, call `useQuickAction` in the page (CMD-001, NAV-003).
From two typed letters the palette also lists products and people with an
open debt by name (`fetchCommandSearchData`, read once per opening and only
for lists the member can open). Picking one opens the list narrowed to it
through `requestPageSearch` / `usePageSearch`, the same in-memory handoff.

Lists that an accountant may want elsewhere have an **Export** button
(Reports closeout, Collected, Monthly Report, Debts, Products). The button is
`ExportButton` (`src/components/ExportButton.tsx`); `src/lib/sheetExport.ts`
writes a formatted `.xlsx` in the browser from the rows already on screen, as
filtered: no request, no server route, and `exceljs` is loaded only when the
button is pressed. Every sheet has the same shape: a title block (title, club
and period, export time and row count), a frozen coloured header with filters,
amounts as real numbers and dates as real dates, a totals row that follows the
filter, and a print setup that fits the page width. A page describes its
columns (`type`, `total`, `signed`, `group`) and rows; it never styles cells.
Use `ExportButton` for any further export rather than a new file writer
(e2e DEBT-008).

The admin app installs on a phone's home screen: `public/admin.webmanifest`,
the icons in `public/icons` (drawn by `scripts/generate-app-icons.mjs`) and
the tags in `src/lib/appInstall.ts`, exported as metadata by the signed-in and
sign-in layouts only, so the public club pages stay a website. The manifest
and icons are excluded from `src/proxy.ts`: browsers fetch them without
cookies. There is no service worker and nothing is cached for offline use, so
an installed app always shows live figures.
While the browser reports no connection the shell shows a notice above the
page (`useOnline` in `DashboardShell`): saving will fail and the figures may
be stale, and the page says so instead of failing silently (NET-001).

Reports, Salaries and the Public page keep their own sidebar item and use the
same tab mechanism: their rows are the `reports`, `salaries` and `showcase`
entries of `SECTION_TABS`, rendered by `SectionTabs` (labels and the row's
accessible name stay in each area's own messages; `ownerOnly` hides a tab from
everyone else). The closeout and write-off tabs are views of `/reports` (a
tab href may carry a query) and switch in place through `SectionTabs`'
`onSelect`, as the salary views do; the Collected, Day and Month tabs open
`/collected`, `/daily-report` and `/monthly-report`, which show the same row
(`/reports?view=collected` redirects to `/collected`).
`reports/ReportsTabs.tsx` and `showcase/ShowcaseTabs.tsx` only translate a
page's own view name into the tab href.

An in-app link (`IntentLink`, used instead of `next/link`) prefetches its route in full only on
hover, focus or touch, never because it is on screen.
Never prefetch routes in bulk, not even when idle: each prefetch is a server
render billed as Vercel Active CPU, and the Hobby plan pauses
the site when its monthly allowance runs out. During an uncached navigation the current page remains
visible with a slim progress indicator instead of a full-page loading skeleton.
The bottom bar never prefetches the dashboard (`/dashboard`), and every other link to it does so only on
intent, because its server response embeds live financial totals that can change while the user
edits another screen.
The month picker in the dashboard header loads an earlier month
(`getDashboardSnapshotRanges(businessToday, month)`): the whole month compared
with the whole month before it, its inventory valued at the month's last
closing count.
Below the headline cards the dashboard shows one glance card per business
(margin, a calendar of the month, weekday averages, where the money went) and
the money-flow diagrams; every figure links to the records behind it.
The dashboard keeps only headline totals and the income trend; its chart
starts only when the intersection observer enables it. Detailed breakdowns
(sankey money flow, categories, daily and 12-month trends, payment methods,
largest payments) live on `/financial-analysis`, which uses the `dashboard`
feature gate and `src/lib/calculations/financialAnalysis.ts`.

## Page and calculation boundaries

- Pages fetch rows and coordinate interactions.
- Pure calculations belong under `src/lib/calculations` and have colocated
  Vitest coverage.
- Cross-page data shapes live in `src/types/index.ts`.
- Data sets that may exceed 1,000 rows use `fetchAllRows` from
  `src/lib/supabase/pagination.ts`.
- The dashboard prefers `get_dashboard_snapshot`; closing stock prefers
  `get_stock_opening_balances` (latest closing plus intervening receipts). Both retain temporary direct-query fallbacks for
  deployments where the application arrives before the database migration.
- Daily/monthly reports and dashboard money-detail routes prefer the selective
  `get_finance_report_snapshot`. Pass only the ledger sections the screen needs;
  direct table queries remain only as the migration-049 compatibility path.

Do not copy a financial formula into a page to avoid importing a calculation.
That creates divergent dashboard, report, and Telegram totals.

## Repositories and use cases

The owner's rule (13 December 2026): each figure is read from the database in
one place and computed in one place, and every page, API route, the Telegram
report and the assistant use that one result, so no two screens show
different numbers for the same thing. The migration plan, its slices and the
open decisions are in `docs/plans/unified-repositories-use-cases.md`.

```text
src/lib/supabase/        clients, pagination, errors, read cache, auth retry
src/lib/repositories/    the only code that names a table or RPC to read figure inputs
src/lib/calculations/    pure formulas
src/lib/usecases/        load through repositories, compute through calculations: one typed result per figure family
src/lib/use<Family>.ts   thin useClubQuery wrappers for client pages
```

The existing readers in `src/lib/supabase/<area>.ts` count as repositories;
a reader moves to `src/lib/repositories/` only in the slice that changes its
signature or merges it with another. New readers go to
`src/lib/repositories/` (or beside their area's reader in
`src/lib/supabase/`).

**Repository** `fetchX(db: SupabaseClient, clubId, params)`:

- Takes the client as an argument and never imports `client.ts`, `server.ts`
  or `service.ts`, so one function serves the browser, the cookie server
  client and the service-role client of the cron routes.
- Owns the table or RPC name, the select list, the `club_id` filter, date
  bounds, ordering, `fetchAllRows` and the migration fallback (one fallback
  per RPC; invariant 8 still applies).
- Returns one normalised row type per ledger (an expense always carries
  `paid_from_reserve`, `paid_from_collected`, `usd_amount` and
  `salary_entry_id`, read a second time when a snapshot RPC omits them).
- Throws on error unless its name says otherwise (`fetchXLenient`). A new
  read-only RPC goes into `READ_ONLY_RPCS` in `src/lib/supabase/readCache.ts`.

**Use case** `loadX(db, clubId, params, opts?: { isCurrent?, access? })` in
`src/lib/usecases/<family>.ts`:

- Repositories plus a pure `buildX(rows, params): XResult` in
  `src/lib/calculations/<family>View.ts`, so a page that changes rows
  optimistically re-derives the result without a refetch.
- `XResult` names every figure of the family once; Game Club and Bar are
  always separate fields.
- `access` says what the member may read, so a member without a feature gets
  a partial result instead of an error (precedent: `loadDailyCashSummary`).
- Never imports from `src/app`, `src/components`, React or a client factory.

**Hook** `src/lib/use<Family>.ts` wraps `loadX(createClient(), clubId, params,
{ isCurrent })` in `useClubQuery`. The server page, API routes, the Telegram
cron and the assistant call `loadX` with their own client.

**Guard.** `src/lib/architecture.guard.test.ts` scans `src/**` (tests and
test-only `__tests__` helpers excluded; it also fails when an application
file imports anything from a `__tests__` folder):

| Rule | Fails when |
|---|---|
| R1 | a file outside `src/lib/repositories`, `src/lib/supabase` and `src/app/api` calls `.from(...)` or `.rpc(...)` other than its listed writes (`R1_WRITES`) and kept reads (`R1_READS_KEPT`), matched call by call (`expenses.select`, `products.update`, `rpc collect_money`) |
| R2 | an API route reads a finance ledger table (`.from(<ledger>).select(`) itself (no allowance: the routes' lookups around their writes are in `src/lib/repositories/entryLookups.ts`) |
| R3 | a figure function (`calculateSalaries`, `calculateDashboardTotals`, `calculateFinancialReportTotals`, `buildClubMoney`, `buildMoneyReport`, `buildPeriodMoneyReport`, `buildDailyReport`, `buildMonthlyReport`, `reserveBalances`, `reserveHoldingsOn`, `collectedHeldNow`, `collectedOutOfTillOn`, `calculateAvailableMoneyByMonth`, `debtsOpenAsOf`, `debtsStillOwed`, `calculateOutstandingDebtsAsOf`, `buildInventoryValue`, `lowStockAlertCount`, `buildOwnerProfitBalances`, `buildMoneyWhereabouts`, `calculateInventoryValue*`) is imported outside `src/lib/usecases` and `src/lib/calculations` |
| R4 | a file in `src/lib/usecases` or `src/lib/repositories` imports a Supabase client factory (no allowance) |
| R5 | a bar primitive (`calculateBarMoney`, `calculateBarMoneyLeft`, `sumBarSales`, `sumStockPurchaseCost`) is imported anywhere but `src/lib/calculations/barSummary.ts` (no allowance) |
| R6 | a step of reading, building or saving a bar day (`loadClosingStockDay`, `buildEditableClosingStockRows`, `buildClosingDayRecipes`, `buildSavedBarDayRows`, `buildBarDay`, `savedCountFingerprints`, `calculatePurchaseCostsByProduct`, `applyClosingStockDraft`, `closingStockRowsToSave`, `validateClosingStockRows`, `fetchSavedCountValues`, `staleClosingStockProductIds`, `buildClosingStockUpserts`) is imported outside the files of the bar day, or any file but `src/lib/barDaySave.ts` calls `save_closing_stock_counts` (no allowance) |

Slice 9 closed the ratchet. Writes stay where they are: `R1_WRITES` lists
each page's or module's own saves (inserts, updates, upserts, deletes and
write RPCs, with the owner bot's state machine through its one `call`),
checked exactly, so a new read in any of those files fails. `R1_READS_KEPT`
holds the only reads left outside the repository layer, each with its reason:
the test checklist's direct cross-check (TCHK-R09), and the Google
integration's review-digest store and access checks (no figure; the
connection read uses a service client the module builds itself, which a
repository may not). R3's allowance keeps Daily Cash's day summary over the
form's unsaved total (CASH-R08) and the test checklist's direct cross-check.
Never add to the lists to make a read pass: move the read into a repository
or the computation into a use case instead.

The pure view builders a page re-derives from rows it already holds after an
optimistic change (section "Use case" above) are not in R3's list:
`buildDebtsView` (Debts), `buildReserveView` (Owner Profit, `useReserve`,
the assistant), `buildOwnerProfitMonth` (Owner Profit),
`buildOwnerProfitHistory` (Financial Analysis), `buildPeriodMoneyWhereabouts`
and `periodCollectedMoney` (Reports), `buildCollectedView` (Collected),
`buildSalaryOverview` (`useSalaryOverview`), `namedDebtors` (the command
palette's reader) and `salaryCashOutForMonth` (the salary overview's
`cashOut`).

**ESLint.** `eslint.config.mjs` flags the same things in the editor, with the
guard's exceptions: a `.from(...).select(...)` chain or a read RPC
(`get_*`, `count_*`, `list_*`, `current_*`) outside the repository layer
(`no-restricted-syntax`), an import of an R3 figure function from a
`calculations/` module outside the use cases and formulas, and an import of
an R5 bar primitive anywhere but `barSummary.ts` (`no-restricted-imports`); in pages and
components also an R6 step of the bar day, and its save anywhere but `barDaySave.ts`. The guard stays the full check (it also sees
reads the lint selectors cannot, such as a query built over several
statements).

**The bar.** `src/lib/calculations/barSummary.ts` (`buildBarSummary`) is the
one home of every bar figure of a period or a day: sales, cost of goods,
expenses, profit, purchases, what the bar paid, the reserve's part, money
left and the bridge from profit to money left (`docs/agents/domain-finance.md`,
"Bar: three figures"). `buildClubMoney`, `buildMoneyReport` (period and
days), the bar money details' days, Financial Analysis' days and flows, the
Telegram figures, the owner bot, the assistant and the owner profit fallback
take their bar figures from it. `src/lib/usecases/bar.ts` (`loadBarSummary`,
`loadBarTillNow`) loads a period's summary, the bar money taken in it and "In the bar till now"
(re-exported from `moneyWhereabouts.ts` for Reports' reads); `loadBarMoneyNow`
gives Reports' "Bar money now" the till, collected bar money and, only when the
till shows 0, how much it is short by. The till opens with the bar profit
carried over from November 2026 (migration 234, `BarTillFlows.carriedIn`), a
line of its own in the breakdown and in the bridge to the till now.

**Money details.** `src/lib/repositories/moneyDetails.ts` reads the rows
behind Game Club money and Bar money details (`get_finance_report_snapshot`
with the page's sections, and the period's reserve moves, with the table
fallback before 049), and `src/lib/usecases/moneyDetails.ts`
(`loadGameClubMoneyDetails`, `loadBarMoneyDetails`) builds their day rows.

**Money sources.** `src/lib/usecases/moneySources.ts`
(`loadMoneySourceHoldings`, and one loader per read for
`useMoneySourceHoldings`) names the three reads behind "Paid from" (month
balances, collected money, the reserve for owners) for the expense form, the
salary record form and Owner Profit; `moneySourceHeld` says what a source and
method hold, `suggestedMoneySource` where a form should look when they hold
nothing, and `autoMoneySourceMove` when a form may move there on its own
(SAL-R79, REP-R91).

**Agreement test.** `src/lib/calculations/agreement.test.ts` feeds one
in-memory month (July 2026, so the 1 and 2 July boundary days of the period
rule are in it; its bar collected moves are in December, where the bar's
balances start) to
every formula that claims the same figure and asserts they return the same
number. The owner's decisions D1 to D9 (14 Dec 2026) are all closed and
asserted as agreements under "closed decisions"; a new real disagreement gets
a decision id and is pinned beside them, asserted as different, until it is
settled and moves into the agreements.

Level 2, `src/lib/usecases/agreement.test.ts`, seeds one club's November 2026
(`src/lib/usecases/__tests__/agreementClub.ts`) in PGlite with every migration
behind the browser suite's Supabase stand-in (`e2e/fake-supabase.mjs`), then
calls through supabase-js the functions each surface calls itself (no page
is rendered): Reports' `loadReport` (`loadMoneyReport`, then
`withMoneyReportAuthors`), the assistant's datasets (`createDatasetLoader`;
its money dataset is `loadMoneyReport` alone, with Reports' options), the Dashboard snapshot,
`loadSalaryOverview`, the KPI profit base, Owner Profit's `loadOwnerProfit`
(its month through `buildOwnerProfitMonth`, its History tab's
`withdrawnBySourceForMonth`, Financial Analysis' `buildOwnerProfitHistory`),
the Monthly
Report's `loadMonthlyReport` (and the Daily Report's `loadDailyReport` for each
of its days, held to the month's rows), the reserve's `loadReserve` (as the
Dashboard and the Reserve page read it), Owner Profit's
Reserve card (`buildReserveView` over `loadOwnerProfit`), the assistant's
outlook, Reports' `loadReserveSumsOn`, collected money and the till (Reports'
"Where the money is" through `readMoneyWhereabouts` and
`buildPeriodMoneyWhereabouts` for the month and for a span from mid-month, the
Collected page's `loadCollectedMoney` and `buildCollectedView`, the balances
RPC as the Collect, expense and salary forms read it (`moneySourceHeld`),
Owner Profit's `collectedHeldForMonth` with `loadBarShareReads`, the bar till
breakdown and the owner money bot's /today), debts (the Debts page's
`loadDebts` with `buildDebtsView` and its dated card, the Dashboard for the
month and for November seen from December, the command palette's
`fetchCommandSearchData`, the assistant's debts table and the Telegram
report's `loadDebtsAsOf`), the bar stock (the stock value at November's end on
the Dashboard, seen from December and as December's comparison, and in
Telegram; units sold, sales and cost of goods through `loadProductSales` and
the assistant's product_sales table; stock purchases on Stock Purchase through
`loadPurchaseSpendingRows` for the month and a day, against Reports, the
Dashboard, the Monthly and Daily Report and Telegram's day; low stock on the
Dashboard, in Telegram and in the assistant's stock table) and the Telegram
report builder
(its image renderer mocked to capture the figures). Each figure is held to one
value on every surface and to its pinned number, to the tiyin: one product
costs a fraction of a sum, and every money family rounds its figures to the
tiyin at their end (D6), so bar money left is held to one number to the last
bit whether a surface adds the month in one pass or in SQL (the Monthly
Report's totals are one pass over the month, not its rounded days added up). The closed
decisions are agreements there: D4 (the assistant's period figures, dollars
and the money of each day with an entry are Reports'; the debts written are
Reports' day rows alone), D5 (a second owner client whose reserve-purchase read fails: the
Reserve page's read rejects as the Dashboard's does), D7 (the Telegram
report's debt rows read twice count each debt once), D1 (Telegram's
"Зарплаты за месяц" is the Salaries page's paid and its loans line the
month's loans), D2 (Telegram's and the owner bot's day per method is Reports'
day, the exchange day included) and D3 (the stock value is live in the
running month and counted in a past month, on the Dashboard and in Telegram;
Telegram is live only for its last closed day) and D8 (on the day the debt
was written and the day part of it was paid, the Dashboard's day sheet and
Reports' day show the same income and the same money received, both from
`dayIncomeAndReceived`). No owner decision is pinned any more;
`BY_DESIGN_DIFFERENCES` pins B1: on an earlier day Reports shows the till and
collected money at the end of that day, while `get_collection_balances` (and
the owner bot) gives what they can still give from that day on. It takes
about a second and replays whatever is in `migrations/`.

**One totals formula.** `buildClubMoney` (`src/lib/calculations/clubMoney.ts`)
computes a period's Game Club and Bar money from its rows once: income,
expenses, profit and money left per side, bar sales, cost, stock purchases and
bar money left (`calculateBarMoneyLeft`), each rounded to the tiyin at its end
by `roundMoney` (`src/lib/calculations/roundMoney.ts`, decision D6, 14 Dec
2026). `buildMoneyReport` (totals, method breakdowns and days),
`calculateDashboardTotals` and the Telegram month money
(`summarizeMonthMoney`) round theirs with the same helper, so a figure added
in a different order or in SQL is the same number; a period's total is one
pass over its rows, never rounded days added up (`buildMonthlyReport`'s
totals too, MR-R06); the salary and
shortage formulas use it too. Whole-sum rules of forms and limits
(`wholeSums`) are a different rule and stay. `calculateDashboardTotals` (the
Dashboard, Financial Analysis, the assistant's summary and Telegram) and
`calculateFinancialReportTotals` (the daily and monthly reports, Daily Cash and
the Dashboard's day sheet) are thin shapes over it, and `buildMoneyReport`'s
bar money left is the same `calculateBarMoneyLeft`. The method cards share
`gameClubMethodSums` (`dashboardMetrics.ts`): the money left per method and the
Reports method breakdown read the same per-method income, debt payments and
expenses. A formula fix goes there, not into one of the shapes.

**Period-ledger repository.** `src/lib/repositories/periodLedgers.ts`
(`fetchMoneyReportRows`) is the one reader of `get_money_report_snapshot` and
its table fallback (databases before 047), with the period's exchanges and
reserve moves, and optionally the dollar amounts of dollar expenses and the
collected-money marks; with `tablesFallback: false` a database without the
snapshot gives null instead of reading the tables. `src/lib/usecases/moneyReport.ts`
turns the rows into the period's `MoneyReport` with `buildPeriodMoneyReport`
(`src/lib/calculations/moneyReportView.ts`): `loadMoneyReport` (the report),
`withMoneyReportAuthors` (the same report with every row's author named, as
Reports lists them) and `loadTillBalance` (the till's methods on the
whereabouts day, null before 047). The Reports page gets its whole-period
report and till balance only from these; it builds the category- and
method-filtered reports from the same rows. Reports and the assistant read
both options, so the assistant's money is Reports' (decision D4, 14 Dec 2026).
The assistant follows Reports' period figures only (its `moneyTable`) and
reads no day row, so it passes `debtsWritten: false`: the debts written are a
day's income and "On debt" (D8), which only Reports' days show, and that
extra `new_debts` read would only add cost and a way to fail.

**Day and month reports.** `src/lib/usecases/clubMoney.ts` reads a period's
report rows (`loadFinanceReportRows`, the snapshot RPC or its table fallback)
and its reserve moves (`fetchReserveMoves`) together, then builds the Daily
Report with `buildDailyReport` (`calculations/dailyReportView.ts`: the day's
records, manual and debt income, one `calculateFinancialReportTotals`, the
empty-day rule) or the Monthly Report with `buildMonthlyReport`
(`calculations/monthlyReport.ts`: one row per active day, newest first, and
totals that are the sum of the rows): `loadDailyReport` and
`loadMonthlyReport`. The pages read them through `useDailyReport` and
`useMonthlyReport` (`src/lib/useClubMoney.ts`); the test checklist's report
side calls `loadDailyReport` with the server client. Two pages keep a figure
call of their own on purpose: Daily Cash computes its day summary from the
form's unsaved total (it reads the saved entry and the month glance through
`src/lib/repositories/dailyCash.ts`), and the test checklist reads today's
tables itself to cross-check the report path.

**Owner reserve.** `src/lib/repositories/reserve.ts` is the one reader of the
reserve's ledgers (deposits and returns, the expenses it paid, exchanges and
dollar expenses, the owner's reserve withdrawals): `fetchReserveLedgers`
rejects any failed read, so a reserve figure is right or absent on every
surface, never a partial sum (decision D5, 14 Dec 2026; a database without a
part, before 124, 136 or 218, reads that part as empty); the owner profit
repository shapes the same ledgers from its bundle or its separate reads with
`reserveLedgersFromRows`, which rejects the same failed reads. `buildReserveView`
(`calculations/reserveView.ts`) computes every reserve figure once: per-side
`balances`, the UZS account over every row read (`sumsHeld`) and the USD
account (`dollarsHeld`) as the Reserve page, Owner Profit's card and the
assistant show them, and `on` / `monthMoves` at a day (`reserveHoldingsOn`,
`reserveMonthMoves`) as the Dashboard and Telegram show them; the ledgers are
read through the business today, so on it the two sums agree (the golden and
agreement tests hold that). `src/lib/usecases/reserve.ts`: `loadReserve` (the
Dashboard and the Reserve page through `useReserve`, which re-derives another
day from the loaded ledgers; the assistant; Telegram with the service client;
one failure rule for all) and `loadReserveSumsOn` (Reports' "In the
reserve" from the database's balance RPCs). Writes (`/api/reserve`, the
deposit, return, exchange and withdrawal RPCs) are unchanged.

**Collected money and the till.** Every read of collected money already has one
reader: `fetchCollectedMoneyMoves` (`get_collected_money_moves`, 169),
`fetchCollectionBalances` (`get_collection_balances`: what the till and
collected money can give per line from a day on, 169, 201), `fetchBarTillBreakdown`
and `loadTillBalance`. `src/lib/calculations/moneyWhereaboutsView.ts` computes
every figure of where the money is once: `buildMoneyWhereabouts` (the till per
method, "With the admin" with the bar till beside it, collected money held per line and,
with the reserve, the four places and their total, as Telegram's caption shows
them), `buildPeriodMoneyWhereabouts` (Reports' "Where the money is": the
whereabouts day, the till balance's own cards and moves when the period is not
that span), `periodCollectedMoney` (Reports' method breakdown) and
`buildCollectedView` (the Collected page's summary and held card). Each counts
only moves through its day (`collectedMovesHeldOn`), so a Game Club figure does
not depend on how far back a surface read the moves; the bar held line is right
only when the moves reach back to `BAR_BALANCE_START` (the Collected page, not
Reports or Telegram: Telegram does not show it, and Reports takes the bar's
collected money from the balance read instead). `src/lib/usecases/moneyWhereabouts.ts`:
`readMoneyWhereabouts` (Reports' reserve sums, till balance and the bar's till and collected money, in
parallel), `loadCollectedMoney` (the Collected page: moves, then names and
categories) and `loadBarShareReads` (Owner Profit's bar share: one balance per
earlier month's withdrawal day and today). The expense, salary, purchase and
Collect forms read `fetchCollectionBalances` directly (through
`useMoneySourceHoldings` for the first two) and limit with `moneySourceHeld`;
the owner money bot reads the same balances inside `owner_bot_today`. Writes
(collect, move to reserve, owner withdrawals and their request ids, the limits
of migrations 203, 218, 219 and 222) are unchanged.

**Owner profit.** `src/lib/repositories/ownerProfit.ts` is the one reader of
what Owner Profit's figures come from: `fetchOwnerProfitLedgers` reads the
bundle (`get_owner_money_bundle`, 150), falling back to the snapshot RPCs
(076, 050 with its withdrawal-methods read) and on a database before 050 to
the raw ledgers, with the carryovers, investments and the reserve's ledgers
(`reserveLedgersFromRows`); `fetchStockWriteOffRows` reads the month's bar
write-offs the page lists. `src/lib/calculations/ownerProfitView.ts` computes
every owner profit figure once: `buildOwnerProfitBalances` (each month's
balances with carryovers then the reserve applied, the method balances with
exchanges, month-profit withdrawals with their methods), `buildOwnerProfitMonth`
(one month as Owner Profit shows it: left to take, the side cards, the
breakdown, what Month profit offers outside collected money, "Put all in", what
was taken from collected money and the reserve), `profitWithdrawable` and `collectedLineLimits` (the
form's limits), `ownerProfitCollected` (what collected money holds for the
month's lines), `buildOwnerProfitHistory` (Financial Analysis' all-time totals,
month series and withdrawals) and `ownerProfitMonthBalance` (the assistant's
outlook month). `src/lib/usecases/ownerProfit.ts`: `loadOwnerProfit` (Owner
Profit through `useOwnerProfit`, Financial Analysis' owner money, the
assistant's outlook). The Dashboard and the owner money bot show no month
owner profit; the Salary KPI base stays `get_salary_profit_snapshot` (SQL,
`fetchSalaryLedger`), held to Owner Profit by the agreement test; the
Telegram report reads the month's withdrawals through
`fetchMonthOwnerWithdrawals` (logged and left out when the read fails).
Writes (owner withdrawals and their request ids, carryovers, the limits of
migrations 218 and 222) are unchanged.

**Debts.** `src/lib/repositories/debts.ts` is the one reader of the debt ledgers for figures about debts still owed (the period snapshots, the test checklist's cross-check and the creator-name lookups read on their own): the Debts page's ledger, payments after a
day, payment dates and one debt's payments (`fetchDebts`,
`fetchDebtPaymentsAfter`, `fetchDebtPaymentDates`, `fetchDebtPayments`), the
Dashboard's past-month extras and table fallback (`fetchPaidDebtsByIds`, 100
ids a read, and `fetchDebtBalanceRows`), the Telegram report's debts
(`fetchReportDebtRows`: the window's, the open and the later-paid ones, read
once each), Daily Cash's fallback (`fetchDebtAmountsOn`), the command palette's
debtors (`fetchOpenDebtorRows`) and the assistant's debts table
(`fetchDebtRecords`). `src/lib/calculations/debtsView.ts` computes what is
still owed once: `buildDebtsView` (the Debts page's lists, cards, person
totals, oldest open debt and the over-30-days count), `debtsStillOwed` (the
Dashboard's active debts: today's open rows, or `debtsOpenAsOf` at a past
month's end), `calculateOutstandingDebtsAsOf` (the Telegram figure; it and
`debtsOpenAsOf` count each debt once through the shared `oncePerDebt`, decision
D7) and `namedDebtors` (the palette);
`buildDebtsPeriodView` (`debtPeriod.ts`) gives the Debts page's dated card.
`src/lib/usecases/debts.ts`: `loadDebts` (through `useDebts`),
`loadDebtPaymentsAfter`, `loadDebtPaidDates`, `loadDebtPayments`,
`loadDebtsAsOf` (Telegram: later payments, then the debts they touch),
`loadDebtors` and `loadDebtRecords`. Debt income for a day or a period (new
principal) and debt payments received stay in the period-ledger reads (the
snapshots, `sumDebtIncome`). A day shows both as two named figures from one
day function, `dayIncomeAndReceived` (`src/lib/calculations/dayIncome.ts`,
decision D8, 14 Dec 2026): income (earned: the takings plus the debts written)
and received (money in: the takings plus the debt payments received). The
Dashboard's day sheet (`buildDashboardDaySummary`) and Reports' day
(`buildMoneyReport`, which takes the period's debts written read by
`fetchMoneyReportRows` with `debtsWritten`) both call it. The two inserts (a debt, a payment) stay on the
Debts page; the ledgers are append-only and no write changed.

**Inventory.** `src/lib/calculations/inventoryView.ts` computes the bar's
stock value once, on one of two bases that are never mixed, picked by one rule
(decision D3, 14 Dec 2026): `inventoryValueBasis(asOf, businessToday, liveDays)` is
`live` for a day in the club's running business month and `counted` for a day
in a past month (or when the business today is unknown), and `inventoryValueOn`
values the stock on it. `liveDays` says which days of the running month the
surface shows live: the Dashboard every one (`runningMonth`, the default), the
Telegram report only its last closed day, the day before business today
(`lastClosedDay`), so a catch-up or a resend for an earlier day is valued on
that day's saved counts. `buildInventoryValue({ basis: 'live' })` is the
catalog's current stock at its current cost, deactivated products with stock
too; `{ basis: 'counted' }` each product's latest saved closing count on or
before a day, however old, at the cost saved with it. The Dashboard (its
month, a past month) and the Telegram report (its report date) call
`inventoryValueOn`; the comparison months ("last month") are past months, on
the counts. The Telegram report reads the live catalog through
`loadLiveStockValueProducts` (`usecases/inventory.ts`: the active catalog and
the deactivated products still holding stock), best effort: without it, or
without the club's business today, its value stays on the counts. Saved
counts are read as saved, never recomputed. The same file holds the one `productsNeedingEarlierCounts` (the
products whose latest count is older than the window a surface read),
`latestCountPerProduct` and the Dashboard's `lowStockAlertCount`, the length
of the low-stock list (`listLowStockProducts`, `calculations/stock.ts`) that
Telegram, the assistant and the restock list show (decision D9, 14 Dec 2026).
`src/lib/repositories/inventory.ts` holds the stock reads that sat in a page,
a component or a report: the catalog behind the stock value and its older
counts (`fetchInventoryCatalog`, `fetchCountsBefore`, 100 ids a read), the
Dashboard fallback's counts and active catalog, the deactivated products still
holding stock, the low-stock rows and the assistant's stock list, a day's
giveaways and adjustments (Telegram), the write-off ledger
(`fetchStockAdjustmentRows`), one product's saved adjustment
(`fetchSavedAdjustment`: Write-offs and Closing Stock before a save, the
write-off notice route after it) and Stock Purchase's history page, spending
rows and filter catalog. `src/lib/usecases/inventory.ts`:
`loadEarlierInventoryCounts` (the Dashboard keeps each product's latest, the
Telegram report every one; each keeps its own failure rule),
`loadProductSales` (Products and Stock Purchase, over
`supabase/barProductSales.ts`), `loadStockAdjustments` (Write-offs and
Reports' Write-offs tab), `loadStockProducts` (the assistant) and Stock
Purchase's `loadPurchasePage`, `loadPurchaseSpendingRows`,
`loadPurchaseFilterProducts`. The closing sheet, the opening balances and the
catalog lists keep their readers in `src/lib/supabase`
(`closingStockQueries.ts`, `stockOpeningBalances.ts`, `products.ts`,
`commandSearch.ts`). No write moved here: `record_stock_write_off`,
`record_stock_purchase`, `delete_stock_purchase` and the product edits stay
where they are; `save_closing_stock_counts` is called by `barDaySave.ts` (below).

**The bar day.** `src/lib/usecases/barDay.ts` is the one way to one date's
stock sheet (`docs/plans/bar-day-use-case.md`): `loadBarDay` (Closing Stock)
gives the rows as saved and as the sheet shows them with the tech cards applied,
the cards, the saved counts' fingerprints, promotions, purchase costs, who was
charged and the day's totals; `loadWriteOffRows` (Write-offs) the saved rows a
count or a write-off may be recorded for. Both read through
`supabase/closingStockQueries.ts` and build with
`src/lib/calculations/barDayView.ts` (`buildBarDay`, `barDayTotals`,
`writeOffRowsOf`). What is typed in the browser is not the day's: the page puts
a draft on it with `applyBarDayDraft` and works the cards out again after an
edit with `deriveRecipeRows`. `src/lib/barDaySave.ts` saves it in two steps, so
the page can ask in between: `planBarDaySave` (which rows, validation, whether
nothing was sold) and `saveBarDay` (a fresh read of the saved counts, then
`save_closing_stock_counts`), each with a typed result and no words.
`useClosingSheet` beside the page holds the sheet's state and turns the results
into messages.

**Telegram report and owner money bot.** Nothing in `src/lib/telegram` reads a
table or calls a read RPC itself any more. The daily report's reads are
`loadDailyFinanceReportReads` in `src/lib/usecases/telegramReport.ts`, with
the report's best-effort getters (low stock, giveaways, write-offs, shortage
charges, the internet payment day, enabled payment methods, the month's
withdrawals, money whereabouts, collected days, the start hour, the older
stock counts), each with its log line and the part it leaves out on a
failure. The cron runs on the service client, which
`get_money_report_snapshot` refuses, so the report's window of five ledgers
is read from the tables by `fetchReportWindowLedgers` in
`repositories/periodLedgers.ts` (the service-role path), as before; the
window ledgers, the club, its debts, the reserve moves and the money
exchanges still fail the report. Two more best-effort reads follow the
owner's decisions: the month's salaries and loans (`loadSalaryMonthPayments`
of `usecases/salaries.ts`, D1, over employees and entries only, since
`get_salary_profit_snapshot` refuses the service role; a failure drops the
salary lines) and the live catalog for the stock value of the running
month's last closed day (`loadLiveStockValueProducts`, D3; a failure keeps
the value on the counts).
The day per method ("Оплаты за день") is Reports' day,
`calculateGameClubDayByPaymentMethod` with the day's exchanges (D2), and the
owner bot's day message reads that date's exchanges (`fetchMoneyExchanges`)
for the same function.
`sendDailyFinanceReport.ts` keeps the windows, the slicing for the day, the
month and the comparison month, the renderers and the transport
(`getClubBusinessDayStartHour` is `fetchClubBusinessDayStartHour` of
`repositories/clubs.ts`); the getters are imported from the use case. The
report's figures are `buildDailyFinanceReportInput` in
`src/lib/usecases/telegramReportFigures.ts` (slice 9), over the shared
formulas; `telegram/dailyFinanceReport.ts` keeps the wording, sections and
section helpers. `repositories/clubs.ts` holds the club row reads
(name, start hour, internet payment day, payment methods, the branch label's
two names), `repositories/telegram.ts` the delivery ledger's settled dates
and the activity notices' name lookups, `repositories/dailyCash.ts` the
closed days and the collected days. The owner bot's day message reads
through `loadOwnerBotDayRows` (`usecases/ownerBot.ts`: the report's payment
methods, then `fetchOwnerBotDayLedgers` of `repositories/periodLedgers.ts`),
its account reads (link, owned clubs, a club's owners) through
`repositories/ownerBot.ts`. Writes stay with their callers: the delivery
ledger (`reportDelivery.ts`), the notice queue (`activityDelivery.ts`), the
exchange's message id, linking, the morning message's claims and the bot's
day state machine (`ownerBot/actions.ts`, whose `owner_bot_today` and
`owner_bot_button` run through the same `call` as its writes). Telegram's
owner withdrawals are still read by `fetchMonthOwnerWithdrawals`, not
`loadOwnerProfit`. Golden tests (`usecases/telegramReport.golden.test.ts`,
`usecases/ownerBot.golden.test.ts`) hold the reads, their order, their log
lines and the report input to the code before the move.

## Localization

`next-intl` uses `src/messages/en.json`, `ru.json`, and `uz.json`. The application
time zone is `Asia/Tashkent`. Add the same key and compatible interpolation
arguments to all three locale files in one change.

## Telegram pipeline

The scheduled server route is separate from browser auth and uses the service
client:

```text
Supabase rows -> financial calculations -> localized report -> SVG/PNG
  -> Telegram sendPhoto (or pre-dispatch text fallback) -> delivery ledger
```

Read `docs/runbooks/telegram-report.md` before changing this pipeline.

Separately, finance API routes post short club-group messages as the signed-in
user, best-effort and after the response (`after()`), only to the group
`targetChatId` configures for the club: new expenses, exchanges and payroll
changes announce themselves; deleting an expense, exchange or daily income
entry (`/api/daily-cash`), changing an expense's payment method or date, and
ticking or unticking a Reports date as collected (`/api/collections`), also
post a notice (`src/lib/telegram/entryChangeNotification.ts`; closing a day
that collects its money also posts the "money collected" notice, REP-R77), because
editing or deleting the original message makes no sound in Telegram.
