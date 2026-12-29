# Game Club Finance agent guide

This file is the short operating guide for coding agents. Read only the linked
guide relevant to the task; do not load every document or migration by default.

## Project map

- `src/app`: Next.js App Router pages and API routes.
- `src/components/PresentationFoundation`: every reusable presentational
  component (buttons, fields, cards, modals, tables, pickers, skeletons). Pages
  compose these instead of writing bespoke Tailwind markup. See its `README.md`.
- `src/components`: layout shell, charts, i18n, and feature components shared
  by more than one route (`stock-adjustments`, `money-details`,
  `cash-shortages`, `financial-analysis`). A component used by one page stays
  beside that page.
- `src/lib/calculations`: pure financial and inventory calculations. Reuse these
  functions instead of recreating formulas in components.
- `src/lib/supabase`: browser, server, and service clients plus query helpers.
- `src/lib/telegram`: daily report assembly, rendering, transport, and delivery.
- `src/messages/{en,ru,uz}.json`: all user-facing translations.
- `migrations`: the ordered production schema and database behavior.
- `scripts`: explicitly invoked maintenance and preview scripts.

## Read by task

| Task | Read |
|---|---|
| Adding a feature, page, card or chart; where things go; tappability; motion | `docs/agents/system-design.md` |
| Any change to a page's UI or behaviour (what the page must keep doing) | that page's file in `docs/modules/` (index: `docs/modules/README.md`) |
| Colours, type, components and layout rules in one page | `DESIGN.md` |
| Runtime structure or data flow | `docs/agents/architecture.md` |
| Totals, reports, owner money, or financial definitions | `docs/agents/domain-finance.md` |
| Products, purchases, or closing stock | `docs/agents/inventory.md` |
| Tables, RLS, RPCs, auth, or migrations | `docs/agents/database.md` |
| Verification strategy | `docs/agents/testing.md` |
| Telegram reports, cron, retries, or deployment | `docs/runbooks/telegram-report.md` |
| The owner money bot (private Telegram bot, webhook, linking) | `docs/runbooks/owner-money-bot.md` |
| The payments bot (Click, Payme, Beepul groups, `/payments`, linking a group) | `docs/runbooks/payments-bot.md` |
| The MCP server for outside AI agents: reads, and records bar purchases (`/api/mcp`, consent page, agent tokens) | `docs/runbooks/mcp-server.md` |
| Database backups or restore | `docs/runbooks/database-backup.md` |
| Public site domain and admin subdomain | `docs/runbooks/public-domain.md` |
| Google Maps (Business Profile) posting | `docs/runbooks/google-business-profile.md` |
| Yandex Maps price list, review replies and the Yandex AI-bot image; the 2GIS price feed | `docs/runbooks/yandex-maps-sync.md` |

## Local URLs

The local dev server (`npm run dev`, launch config `web`) runs on port 3000.
There is no admin subdomain locally:

- Admin app: `http://localhost:3000/dashboard` (other admin pages are paths on
  the same origin, for example `http://localhost:3000/reserve?view=history`).
  Open this, not `http://localhost:3000/`, which is the public site.
- Fetching: send local page and API requests (curl, fetch, browser checks) to
  `http://localhost:3000/...`, not `admin.pixelgaming.uz`, which is production.
- Browser: always use Google Chrome (Claude in Chrome, `mcp__claude-in-chrome__*`)
  for every browser check, local or live. Never use the Claude app's built-in
  side browser (`mcp__Claude_Browser__*` / preview pane).

## Non-negotiable invariants

1. Scope every club-owned read and write to the selected `club_id`. UI state is
   not an authorization boundary; Supabase RLS and database constraints are.
2. A club's current date is its business date. Use `todayIso`,
   `currentYearMonth`, and related helpers from `src/lib/utils.ts`; do not add an
   ad hoc UTC or calendar-date implementation.
3. Use functions from `src/lib/calculations` as the canonical application
   formulas. Keep accounting profit separate from cash-left calculations.
4. Use the established atomic RPCs for inventory, closing stock, club creation,
   and owner withdrawals. Do not replace them with multiple browser writes.
5. Debts and debt payments are append-only accounting ledgers. A payment insert
   updates its parent through database logic; application users must not rewrite
   or erase that history.
6. Saved historical stock counts are accounting snapshots. Do not silently
   recompute them from later edits to purchase metadata.
7. The retired `income_transactions`, `expense_transactions`, and
   `cash_movements` tables are historical/read-only. New finance writes use the
   current ledgers listed in `docs/agents/database.md`.
8. Preserve migration compatibility fallbacks unless the task explicitly proves
   every deployed database has the required migration and removes the fallback
   as a coordinated change.
9. Add a new uniquely numbered migration for database changes. Never rewrite an
   already-applied migration to alter production state. Apply all migrations in
   order; `001_initial_schema.sql` is not a complete schema by itself.
10. When visible copy changes, update `en.json`, `ru.json`, and `uz.json`
    together and preserve matching message shapes.
11. Never expose `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, Telegram tokens,
    Google OAuth secrets or refresh tokens, or private environment values to
    client code, logs, fixtures, or documentation.
12. Every page is a module with a requirements file in `docs/modules/`. A UI
    or UX change keeps every requirement of that module (figures, formulas,
    filters, links, permissions, states) unless the user asked to change that
    behaviour. A change of behaviour updates the module file in the same
    commit (new or edited requirement with its test, or a requirement marked
    removed); IDs are never reused. See `docs/modules/README.md`.

## Implementation conventions

- Prefer `@/` imports for `src` modules.
- Format every user-facing date and monetary amount, including form inputs.
  Use the shared `DatePicker`/`MonthPicker` from
  `src/components/PresentationFoundation` and date formatters from
  `src/lib/formatters.ts` so dates follow the selected app language; keep stored
  dates in ISO format. Do not use raw native date inputs for visible forms.
  Show prices and money with thousands separators (for example, `1 000 000`).
  For whole-UZS inputs, use `formatCurrencyInput` while editing and
  `parseCurrencyInput` when saving; use `formatCurrency` for totals and
  `formatUnitCurrency` where fractional unit prices must be preserved. Do not
  pass formatted money strings directly to `Number()` or silently discard
  required precision.
- Loading shimmers follow the layout. Whenever a page's UI changes, update its
  loading skeletons in the same change so the placeholder has the new shape
  (same sections, card counts, columns and chart footprints): the route's
  `loading.tsx` and Suspense fallback (a page-specific `<Page>Skeleton.tsx`
  beside the page, wrapped in `SkeletonStatus`), the in-page `loading` states,
  and a `<Component>Skeleton` exported beside any new card or chart. Never fall
  back to the generic `PageSkeleton` or a lone `ChartSkeleton` for a page with
  its own layout.
- Place a feature where `docs/agents/system-design.md` says before writing it:
  a new fact joins the page that already owns the thing, a ledger is a tab of
  its area, and each concept (reserve, write-offs, shortages, expenses) has one
  home that other pages only link to. Do not add a card to whichever page is
  open.
- Everything that shows a figure or a record is tappable and opens what is
  behind it: pass `href` (built with `src/lib/detailLinks.ts`) or `onClick` to
  `MetricCard`/`AmountCard`/`StatTile`/`Card`. Never wrap a card in a
  hand-written `<button>` or put `onClick` on a `div`. A figure with nothing
  behind it stays plain.
- Colour and motion come from the system, not the page: tones from
  `PresentationFoundation/tone.ts` (through `IconChip`, `MetricCard accent`),
  movement from the motion system in `globals.css` (`.page-enter` is automatic;
  `.stagger`, `.grow-x`, `.tappable`, `Skeleton` shimmer). Do not add a
  keyframe, a palette or a one-off hover effect to a page.
- Keep business logic pure and tested under `src/lib`; components should mainly
  coordinate queries, state, and rendering.
- Figures are read through repositories and use cases: a read goes through a
  repository (`src/lib/repositories`, or a reader in `src/lib/supabase`; it
  takes the client as an argument) and a figure through a use case
  (`src/lib/usecases`), shared by every page, API route, the Telegram report
  and the assistant. Pages, components and Telegram modules never call
  `.from()`/`.rpc()` reads or figure formulas such as `buildMoneyReport`
  themselves; an API route reads the finance ledgers only through a repository
  (its own sign-in, membership and name lookups stay in the route); writes
  stay where they are, listed in
  `src/lib/architecture.guard.test.ts`, and ESLint flags a stray read or
  figure import. See "Repositories and use cases" in
  `docs/agents/architecture.md`.
- Build UI from `@/components/PresentationFoundation`: `Button`/`IconButton`
  for actions, `Field` + `Input`/`CurrencyInput`/`Select`/`Textarea` for forms,
  `Card`/`SectionHeading`/`PageHeader` for structure, `InlineAlert`/`useToast`
  for feedback, `Modal`/`useConfirm` for dialogs (never `window.confirm`),
  `DataTable`/`MetricCard`/`StatTile` for data. Do not reintroduce global
  `.btn-*`/`.input-field`/`.card` CSS classes.
- Use `src/lib/supabase/client.ts` only in browser code,
  `src/lib/supabase/server.ts` in authenticated server code, and
  `src/lib/supabase/service.ts` only in trusted server-only operations.
- Server authentication must validate with `auth.getUser()` rather than trusting
  a cookie session payload.
- Use `fetchAllRows` when a query can exceed Supabase's 1,000-row response cap.
- Keep payment methods within the club-configured subset of `cash`, `terminal`,
  and `card`; normalize through `src/lib/paymentMethods.ts`.
- Preserve unrelated user changes in a dirty working tree.

## Git push destination

When the user requests a commit and push, they authorize pushing the requested
project changes to `git@github.com:Jasurbek-Shomurodov/game-club-finance.git`
(`origin`, cloned locally through the `github-dangerhoggish` SSH host alias),
including `main`. Do not ask again solely to confirm this destination.
Verify the remote still matches before pushing. This authorization does not
include force pushes, unrelated changes, or secrets.

Always push finished work to `main`. If a session assigns a feature branch, you
may also push that branch, but land the same commits on `main` with a
fast-forward or merge commit, never a force push. Run the verification checks
below before pushing to `main`.

## Verification

Run the narrowest relevant test first, then broaden according to risk:

```bash
npx vitest run path/to/relevant.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

Financial, authorization, migration, configuration, or cross-route changes
normally require the full quality checks; `npm run build` is needed only when
the change touches `next.config`, `src/proxy.ts`, a layout, a route's
server/client boundary or a dependency (CI builds every push). See `docs/agents/testing.md` for
the change-to-test matrix and manual checks.

The git hooks check only what a commit touches, so shipping stays fast
(about 10 seconds to commit, 5 to push): `pre-commit` runs an incremental
typecheck, a cached lint and the unit tests related to the staged files (every
unit test when a migration or the test setup changes; nothing for a docs-only
commit); `pre-push` runs the dependency audit and applies pending migrations.
GitHub CI ("Project checks") runs everything on every push: audit, typecheck,
lint, every test under the coverage floor, the build and the browser suite.
Do not skip the hooks with `--no-verify` unless the user agrees.
`CHECK_E2E=1 git push` also runs the browser suite before the push (about
three minutes), worth it for a risky change to sign-in, routing or money
flows. Changing a route, redirect, sign-in flow or a page the browser suite
visits means updating `e2e/` in the same commit.

After every push, run `npm run ci:watch` (in the background; it takes about
three minutes) and check its result before the next push. A red
"Project checks" run on `main` is fixed before any other work, never left for
later pushes to pile onto; `pre-push` warns when the last run on `main` is red.
