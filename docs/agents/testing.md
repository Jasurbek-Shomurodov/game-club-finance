# Testing guide

Start narrow for fast feedback, then broaden according to the affected risk.

## Commands

```bash
# One relevant file
npx vitest run src/lib/calculations/stock.test.ts

# Standard full checks
npm run lint
npm run typecheck
npm test
npm run build

# What CI runs: the tests under coverage, checked against scripts/coverage-floor.json
npm run test:coverage
```

`npm test` runs Vitest in the Node environment. Tests are colocated as
`*.test.ts` or `*.test.tsx` near the behavior they protect.

The PGlite database tests under `src/lib/supabase` get their database from
`src/lib/supabase/__tests__/snapshotDatabase.ts`, never from `new PGlite()`:
`fullSchemaDatabase()` is the Supabase stand-ins plus every migration (or a
filtered subset), `snapshotDatabase(steps)` any other setup SQL, and
`emptyDatabase()` a blank one. Each distinct setup is built once per run and
every file loads a copy in about a tenth of a second, instead of each file
replaying the migration chain itself. The snapshots live in a directory that
`vitest.globalSetup.ts` creates for the run and deletes after it.

`npm install` sets `core.hooksPath` to `.githooks`. Both hooks check a copy of
exactly what is committed or pushed (`.githooks/snapshot.sh`), so other
uncommitted work in the tree neither fails nor passes them. The hooks check only
what the change touches; CI checks everything.

- `pre-commit` (about 10 seconds; 25 when every test runs): incremental `tsc`,
  ESLint with a content cache, and `vitest related` on the staged `src` files.
  A staged migration, `package.json`, the vitest or tsconfig setup, the PGlite
  test helpers or the coverage floor runs every unit test instead. A commit with
  no code (docs, Markdown) skips the checks. The pre-commit copy lives at a fixed
  path, `.git/hook-cache/tree`, so the TypeScript build info and the ESLint cache
  carry over between commits; sessions sharing the checkout take a lock, and a
  commit that finds it taken checks in a fresh temporary copy instead.
- `pre-push` (about 5 seconds): warns when the last "Project checks" run on
  `main` failed, runs `npm run audit:prod` (the dependency audit below) and
  applies pending migrations. `CHECK_E2E=1 git push` also runs
  `npm run test:e2e:full` on the pushed commit (about three minutes).

Coverage, the full unit suite, the build and the browser suite run in CI on
every push. `--no-verify` bypasses the hooks only in an emergency. After a push,
`npm run ci:watch` waits for that commit's "Project checks" run (about three
minutes; run it in the background) and prints the failed steps if it goes red;
fix a red run before anything else.

## CI and the coverage floor

`.github/workflows/checks.yml` runs on every push and pull request, as parallel
jobs: `static` (`npm run audit:prod`, typecheck, lint), `unit` (`npm run
test:coverage`), `build` (the production build with placeholder Supabase
values), and `e2e`, the browser P0 suite described below, split by test into
four parallel shards (`--shard=N/4`).
`test:coverage` runs the whole suite under v8 coverage (the PGlite tests need no
system package) and then `scripts/check-coverage-floor.mjs` compares
`coverage/lcov.info` with `scripts/coverage-floor.json`: the job fails when line,
branch or function coverage drops below the recorded floor, or when a
`src/lib` file that no test runs is missing from the `untested` list. The
percentages measure all of `src`; the per-file list covers only `src/lib`,
where business logic belongs, so new pages and view components need no entry. The floor only rises:
when the script reports that coverage is above the floor or that a listed file
is now tested, raise the numbers or shorten the list in the same change as the
new tests. A high or critical audit finding in a shipped dependency also fails
the job; fix it by updating the dependency, not by relaxing the audit.
`scripts/audit-prod.mjs` is `npm audit --omit=dev` at that level with one
difference: an advisory listed in its `ACCEPTED_ADVISORIES` does not fail it.
That list is for an advisory with no patched release that cannot reach
production, accepted by the owner, with the reason and the condition for
removing it written beside the id. Every other advisory still fails.

## Browser P0 suite (Playwright on a fake Supabase)

```bash
npm run test:e2e:full   # production build pointed at the fake, then the suite
npm run test:e2e        # the suite alone, when e2e/build.mjs already ran
```

`e2e/` holds a Playwright suite of the S0 core flows (`e2e/p0.spec.mjs`:
sign-in and redirect, dashboard totals, a cash entry edit, an expense, a stock
purchase and a closing count through the atomic RPCs, a debt and its payment,
club isolation, viewer refusals, a language switch, a phone-width smoke). It
runs against `e2e/fake-supabase.mjs`, a small HTTP server that loads the whole
`migrations/` chain into PGlite and answers the PostgREST and GoTrue calls the app
makes, setting the request role and JWT claims the way Supabase does so RLS,
triggers and RPCs run for real. `e2e/fixture.mjs` seeds two clubs, an owner, an
admin and a viewer and one business day of ledgers with the expected totals
worked out in the file; tests compare the screen with those numbers, never with
each other. `playwright.config.mjs` starts the fake and `next start` on their own
ports (5156 and 5157), with every key from the local env files and every Telegram
variable of the shell blanked, and the server may connect to this machine only
(`e2e/no-network.mjs`), so a run never reaches a real service.
`e2e/payments.spec.mjs` covers the button that counts a day's online payments and
`e2e/qr.spec.mjs` the QR code field, counted and typed; `e2e/terminal.spec.mjs` covers Terminal from
approved report photos. The `e2e` job in `.github/workflows/checks.yml`
runs it on every push and uploads the Playwright report when it fails.

A reproducible S0 finding from `/qa` gets a test here together with its fix, and
its catalog case is tagged `[e2e]` in `.claude/skills/qa/references/cases.md`.

## Change-to-test matrix

| Change | Minimum focused coverage | Full checks? |
|---|---|---|
| Pure calculation | Matching calculation test | Yes for financial formulas |
| Closing stock/import | `stock.test.ts`, `closingStock.test.ts`, `barDayView.test.ts`, `barDaySave.test.ts`, `ClosingStockPage.test.tsx`, `ClosingStockRedraw.test.tsx` | Yes |
| Product purchase/write | `productWrites.test.ts`, stock tests | Yes |
| Dashboard range/totals | dashboard calculation/snapshot tests | Yes |
| Debt validation | debt and validation tests | Yes |
| Permissions/feature access | `permissions.test.ts` plus affected route | Yes |
| Startup/auth routing | `dashboardBootstrap.test.ts`, `src/proxy.test.ts`, signed-in reload/navigation | Yes |
| Supabase fallback/pagination | matching `src/lib/supabase` tests | Usually |
| Migration/RLS/RPC | `migrationFiles.test.ts` plus domain tests | Yes |
| Ledger read policy performance | `ledgerReadPermissions.test.ts` (embedded PostgreSQL) | Yes |
| Telegram report formatting | daily report/image tests | Yes |
| Telegram transport/ledger/cron | delivery, send, route, migration tests | Yes |
| Locale-only copy | JSON shape review, typecheck/build | Build recommended |
| Styling isolated to one component | lint/typecheck and visual check | Risk-based |

Run the full four checks for financial, authorization, migration,
configuration, cron, cross-route, or shared-type changes.

## Manual checks

`TESTING_CHECKLIST.md` contains the 15-minute core workflow. The authenticated
`/test-checklist` page performs data sanity checks for the selected club's
current business day. It is owner only and opens from the command palette
("System sanity checks").

Choose manual checks that match the change:

- Confirm behavior in all three locales after copy/layout changes.
- Confirm owner, admin, and viewer behavior after permission changes.
- Confirm two different clubs cannot see or mutate each other's data.
- Test before and after the configured business-day boundary for date changes.
- Compare dashboard, detail page, daily/monthly report, and Telegram totals after
  formula changes.
- For inventory, test both tracked and made-to-order products and a historical
  date with a saved closing.

## Database and Telegram precautions

Unit tests inspect important migration guarantees but do not replace testing an
actual migrated Supabase environment for SQL behavior. Never point seed/reset
scripts at production without explicit review.

Use Telegram `dryRun` or the local preview generator before a live send. A live
forced resend is an external side effect and requires an intentional unique
request ID; follow `docs/runbooks/telegram-report.md`.
