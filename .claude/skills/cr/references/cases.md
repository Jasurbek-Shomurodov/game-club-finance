# Code regression catalog (Game Club Finance)

Severity if failed (`review-core` section 2): **S0** wrong money or data, a
club-isolation or security hole, a leak, a crash or a broken check; **S1** an
`AGENTS.md` invariant or a convention broken, or a real risk; **S2**
maintainability. Each case says how to check it. IDs are stable; append,
never renumber. `[cr YYYY-MM-DD]` marks a case added from a finding in that
run; `Fixed YYYY-MM-DD` plus the guarding test closes it.

## Run log (newest first; `retest` starts from the top row)

| Date | Commit | Scope | Findings (S0/S1/S2) | Checks run | Not run |
|---|---|---|---|---|---|
| 2026-11-02 | a2b6154 + fix | pages run below, every finding fixed, plus SEC-011 | 0/0/0 open (UI-007 and UI-008 regressions closed; migrations 117 to 119 added, not applied; open requests stay visible to every club owner until requests target a club, as `docs/agents/database.md` documents) | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e:full` | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); production data check for RPC-010 |
| 2026-11-02 | a2b6154 | pages (all dashboard, auth and public pages plus direct imports and callers), review only | 3/13/19 verified (S0: Closing Stock adjustment rewrites sold in sold-entry mode, any signed-in account can publish a brand page, `safeRedirectPath` dot-segment open redirect; S1: UI-007 regressed on Dashboard, Money Taken and Daily Cash, UI-008 regressed on expense presets, analysis methods ignore exchanges, USD exchange inputs drop decimals, Daily Cash bar tiles, forward chain rewrites untouched products, stale `current_stock`, purchase retry duplicates, Team pending list, pending deep link skeleton, Public page draft wipe, PlayStation preset images, stale salary form); none fixed | `npm run typecheck`, `npm run lint`, `npm test` (1160), `npm run build` | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); browser check; `test:e2e` |
| 2026-10-25 | 296cc57 | Telegram delete sync, expense payment-method change and money exchanges (0bccd22, 296cc57) + fix | 0/1/2 (S1: Reports Game Club left and day totals dropped when UZS went into dollars, unlike dashboard/money details/Telegram; S2: salary rate message linked to an unchanged rate and activate/deactivate unlinked, exchange methods repeated the payment-method literals); all fixed | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); browser check (090/092 not applied) |
| 2026-10-25 | 296cc57 | planned expenses flow (87b0b31) and its effect on other ledgers, scripts and the database | 0/1/5 (S1: preset side/category editable after expenses link to it; S2: vague error for an archived preset, stale preset list in the always-mounted form, Settings list empty for members without expense read, preset category list duplicated from the expenses check, insert policy does not pin `created_by`); all six fixed in the same run (migration 093, `PRESET_UNAVAILABLE` code, category-list drift test in `migrationReplay.test.ts`) | 7 related test files (60 tests, incl. migration replay, health RPC, probes) | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); browser check against production (091 not applied) |
| 2026-10-23 | 5e4164e | pages (all dashboard + auth pages) + fix | 0/9/~20 verified (S1: stale `useClubQuery` reload, dashboard income without PlayStation, Daily Cash bar profit, swallowed promotions error, drill link without source, duplicate dashboard ledger read, analysis hid disabled methods, Salaries and Analysis zeros on failed load); S1s fixed, S2s left in the report | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); browser check of the fixes |
| 2026-10-21 | bf05b6e | full app + dr full + fix | 0/14/40+ verified (S1: Money Taken game club + bar total, Reports filtered "left" cards, two average-daily-income rules, analysis "Left" = profit, direct daily_stock_counts writes, expenses author/future date, debt_payments author, profiles UPDATE, debt/payment double insert, expense API future dates, salary writes skip read cache, assistant labels missing, paid assistant uncapped, import script defaults to oldest club); S1s fixed except the assistant cap, migration 086 added | `npm run typecheck`, `npm run lint`, `npm test` (850), `npm run build`, `migrationReplay.test.ts` | `EXPLAIN`/`get_advisors` (Supabase MCP not authorised); live browser check of the fixes (not deployed); migration 086 not applied |
| 2026-10-17 | bb3f56b | full app + fix | 0/5/9 verified (S1: SEC-009, SCOPE-008 ×2, DATE-007, NET-008; S2: SEC-010, debt sanity check, raw DB error, settings zero-row, stale comment, Telegram category heuristic, future-dated expense POST, analysis future days, DRY/YAGNI plan); S1s and the local S2s fixed, migrations 083/084 added | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `migrationReplay.test.ts` | `EXPLAIN` and `get_advisors` (Supabase MCP not authorised); Playwright `test:e2e` |
| 2026-10-16 | 30d7b69 | MIG + DB: fix the first-run replay and drift findings (`retest`) | 0/0/0 (MIG-008 ×2 and DB-006 ×3 closed; 082 carries the 077 function and the 081 policy in guarded form; `Profile`, `DailyStockCount`, `Expense` carry every column) | `migrationReplay.test.ts` (82/82 apply, re-run of 073–082 minus the two listed one-shots, drift), `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` | `EXPLAIN` and `get_advisors` (Supabase MCP not authorised in this session) |
| 2026-10-16 | 87213d5 | MIG + DB: migration replay and schema drift in PGlite (pass 9 commands, first run) | 0/5/0 (MIG-008 ×2: 077 and 081 fail a re-run; DB-006 ×3: `Profile`, `DailyStockCount`, `Expense` lack live columns) | 81/81 migrations apply on empty PGlite, re-run of 072–081, drift against `src/types/index.ts`, `reviewCatalogs.test.ts` | lint, typecheck, full `npm test`, `EXPLAIN` and `get_advisors` (Supabase MCP added in this commit, not yet connected) |

## SEC — secrets, auth, request safety

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| SEC-001 | S0 | Server-only secrets never reach client code | `grep -rn "SUPABASE_SERVICE_ROLE_KEY\|CRON_SECRET\|TELEGRAM_BOT_TOKEN" src --include=*.tsx --include=*.ts \| grep -v "src/lib/supabase/service.ts\|src/app/api\|src/lib/telegram"` | No hit in a `'use client'` module, component, fixture or `NEXT_PUBLIC_` name |
| SEC-002 | S0 | Cron routes check `CRON_SECRET` before any read | Read `src/app/api/cron/*/route.ts` | Every handler compares the bearer secret first and returns 401 before touching Supabase |
| SEC-003 | S0 | Server auth validates with `auth.getUser()` | `grep -rn "getSession()" src/app src/lib/supabase/server.ts` | No handler or server component trusts `getSession()` for identity; `auth.getUser()` decides |
| SEC-004 | S0 | The service client is used only in trusted server code | `grep -rln "supabase/service" src` | Only `src/app/api/cron`, `src/lib/telegram` and scripts import it; never a page or client component |
| SEC-005 | S0 | No secrets in the tree or history | `git grep -nE "sb_secret_\|service_role\|bot[0-9]{8,}:"` and `git log -S service_role --oneline` | Nothing committed; `.env*` ignored except an example with blanks; report location only |
| SEC-006 | S1 | API routes validate input and hide internals | Read each `src/app/api/**/route.ts` | Body parsed with explicit checks or a schema, 4xx on bad input, no stack trace or Supabase `details` in the response |
| SEC-007 | S1 | Logs carry no personal or financial data | `grep -rnE "console\.(log\|error\|warn)" src/app src/lib` | No tokens, chat ids with names, amounts or request bodies logged; ids and stage names at most |
| SEC-008 | S1 | Telegram delivery reads its token server-side only | `grep -rn "TELEGRAM" src/lib/telegram` | Token read from `process.env` inside transport code, never passed through a response or a client prop |
| SEC-009 | S1 | The bot acts only on its club's configured chat | Read every `sendTelegramMessage`/`editTelegramMessage` caller (and every reply target) whose chat or message id comes from a database row | The chat id is checked against `targetChatId(clubId)` first (`clubMessageToReplyTo` for replies); user-writable coordinates never steer the bot. Found 2026-10-17: expense DELETE deleted the message at any stored `telegram_chat_id` [cr 2026-10-17]. Fixed 2026-10-17: `src/app/api/expenses/route.test.ts` ("never replies to a Telegram message outside the club's configured group"; deletes stopped removing messages 2026-11-25) |
| SEC-010 | S1 | Service-role scripts name their target explicitly | Read `scripts/*.cjs` that build a service client | No default club or project; `--club-id` is required and checked to exist before any write or delete. Found 2026-10-17: seed/reset scripts defaulted to the oldest club and `npm run` passes `--confirm` [cr 2026-10-17]. Fixed 2026-10-17 (manual check: `node --check`) |
| SEC-012 | S2 | A Telegram message is linked only to the record its action wrote | Read `rememberMessage` in `src/app/api/salaries/route.ts` | A rate announcement links to the newest rate only if the call changed it; a no-op (retry, deactivating an inactive employee) links nothing, and activate/deactivate link their rate. Found: linked to the newest rate unconditionally, stealing an older rate's message [cr 2026-10-25]. Fixed 2026-10-25: `salaries/route.test.ts` ("links nothing when the rate change wrote no rate") |
| SEC-011 | S1 | Paid AI routes have a per-user or per-club cap | Read `src/lib/assistant/handler.ts` quota options | A daily request cap exists for paid models. Found: none [cr 2026-10-21]. Fixed 2026-11-02: deployment-wide default of 300 requests per model per day, `ASSISTANT_DAILY_REQUEST_LIMIT` overrides it; `dailyCap.test.ts`, `api/assistant/usage/route.test.ts` |
| SEC-013 | S0 | Redirect targets are checked after normalisation | Read `safeRedirectPath` and pass `/.//evil.com`, `/a/..//evil.com`, `/%2e//evil.com` | The returned path never starts with `//`. Found: all three pass the raw-value check and return `//evil.com`, which the proxy redirects off-site [cr 2026-11-02]. Fixed 2026-11-02: `validation/index.test.ts` |
| SEC-014 | S0 | Public pages are writable only by club owners | Read the write policy of each table behind an anonymous RPC | The database requires club ownership, not just `auth.uid()`. Found: `own_showcase_brand` lets any signed-in account, even unapproved, publish a brand page [cr 2026-11-02]. Fixed 2026-11-02: migration 117, `brandOwnershipMigration.test.ts`, e2e AUTH-004 |

## SCOPE — club scoping and RLS

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| SCOPE-001 | S0 | Every club-owned read filters by the selected club | `grep -rn "\.from('" src --include=*.ts --include=*.tsx \| grep -v test` and read each query | Each query on a club-owned table carries `.eq('club_id', ...)` or calls an RPC that takes `p_club_id` |
| SCOPE-002 | S0 | Every club-owned write sets `club_id` from the selected club | Read each `.insert(`/`.upsert(`/`.rpc(` call on club tables | `club_id` comes from the selected club context, never from a form field or URL |
| SCOPE-003 | S0 | RLS is enabled on every club-owned table | `grep -niE "create table" migrations/*.sql` against `enable row level security` and `create policy` | Every table with `club_id` has RLS on and member-scoped policies; `docs/agents/database.md` lists them |
| SCOPE-004 | S0 | Policies mirror each other across sibling ledgers | Compare the policies of the current ledgers in `docs/agents/database.md` | Same membership check, same role gate for writes, no ledger with a looser policy |
| SCOPE-005 | S1 | UI hiding is not the only permission check | Read `src/lib/permissions.ts` and the RPC or policy behind each gated action | Viewer and admin limits are enforced by RLS or the RPC, not only by hiding a button |
| SCOPE-006 | S1 | Club switch invalidates in-flight data | Read the pages' effects that load on `clubId` change | A stale response from the previous club is ignored (abort or guard) so no cross-club flash |
| SCOPE-007 | S1 | Team and membership changes stay club scoped | Read `src/app/api/team/**` and `src/lib/supabase/clubScopedTeamAccess*` | Approve or reject only touches memberships of the caller's club; `clubScopedTeamAccess.test.ts` covers it |
| SCOPE-008 | S1 | Ledger facts users must not rewrite are locked in the database | For each ledger with an UPDATE policy, list the columns the app updates and the triggers or column grants that pin the rest | Recorded amount, date, author and `created_at` cannot change through PostgREST beyond what the app's own edit flow needs. Found 2026-10-17: any admin could PATCH `expenses.amount`/`date`; `daily_cash_entries.created_at` reopened the 15-minute window; `created_by` was browser-chosen [cr 2026-10-17]. Fixed 2026-10-17: migrations 083 and 084, `expenseUpdateGrantMigration.test.ts`, `dailyCashAuthorMigration.test.ts` |
| SCOPE-009 | S1 | Snapshot ledgers have no direct browser write path | `grep -n "policy" migrations/*.sql` for daily_stock_counts, profiles | Closing-stock counts only via `save_closing_stock_counts`; profiles not updatable by `authenticated`. Found: 054 write policies, 074 profiles UPDATE [cr 2026-10-21]. Fixed 2026-10-21: migration 086, `ledgerWriteHardeningMigration.test.ts` |
| SCOPE-010 | S1 | Access requests are judged on every readable membership | Read the `club_memberships` read in `useTeamMembers.ts` against `buildTeamMembers` | `hasAnyMembership` sees non-managed clubs, so a teammate from another club is never a pending request. Found: `.in('club_id', managedClubIds)` hides them and Approve adds them to the caller's club [cr 2026-11-02]. Fixed 2026-11-02: manual review; no DOM or hook harness |

## DATE — business dates

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| DATE-001 | S1 | No ad hoc today or month computation | `grep -rnE "new Date\(\)\.toISOString\(\)\.slice\|toISOString\(\)\.split\|getMonth\(\)" src --include=*.ts --include=*.tsx \| grep -v "src/lib/utils.ts\|test"` | No hit; callers use `todayIso`, `currentYearMonth`, `monthRange` from `src/lib/utils.ts` |
| DATE-002 | S1 | The business-day start hour is honoured | Read callers of `todayIso` and `businessDayDate` | The club's `businessDayStartHour` is passed where the club is known; `businessPeriod.test.ts` covers the boundary |
| DATE-003 | S1 | Server code uses the app time zone | `grep -rn "serverTodayIso\|APP_TIME_ZONE" src/app/api src/lib/telegram` | Cron and report code derive dates through `serverTodayIso`, never the server's local date |
| DATE-004 | S1 | Stored dates stay ISO | Read every date write to Supabase | Dates are written as `YYYY-MM-DD` strings from the pickers, never formatted display strings |
| DATE-005 | S1 | Ranges are inclusive and never invent future days | Read range builders and chart series code | `to` is inclusive; no series point after the business today |
| DATE-006 | S2 | No native date inputs | `grep -rn 'type="date"\|type="month"' src --include=*.tsx` | No hit; `DatePicker`/`MonthPicker` from PresentationFoundation are used |
| DATE-007 | S1 | The browser's business date uses the app time zone | Read `src/lib/useBusinessToday.ts` and any client `todayIso(new Date())` | `serverTodayIso` (APP_TIME_ZONE wall clock), matching `club_business_date()`; a device outside Tashkent never defaults a form to a day the database rejects. Found 2026-10-17 [cr 2026-10-17]. Fixed 2026-10-17 (`serverTodayIso` tests in `utils.test.ts`) |
| DATE-008 | S1 | Expenses cannot be dated after the club business day | Read `api/expenses/route.ts` and expense triggers | 400 from the route and a BEFORE INSERT trigger. Found: no guard [cr 2026-10-21]. Fixed 2026-10-21: `api/expenses/route.test.ts`, migration 086 |

## CALC — formulas and money

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| CALC-001 | S0 | Totals come from `src/lib/calculations` | `grep -rnE "reduce\((.*)=> .*\+" src/app src/components --include=*.tsx` | A summed amount in a component is a lead; the formula lives in `src/lib/calculations` with a test |
| CALC-002 | S0 | Accounting profit and cash-left stay separate | Read `src/lib/calculations/moneyDetails.ts`, `availableMoney.ts`, `ownerProfitSnapshot.ts` | Cash-left subtracts owner withdrawals and purchases; profit does not; neither is derived from the other |
| CALC-003 | S0 | Dashboard, money details and Telegram report derive the same numbers | Read `dashboardMetrics.ts`, `moneyDetails.ts`, `src/lib/telegram/*report*` | One calculation function per figure, called by every surface; no second code path |
| CALC-004 | S0 | No `Number()` on formatted money | `grep -rnE "Number\(\|parseFloat\(\|parseInt\(" src/app src/components --include=*.tsx` | Form values go through `parseCurrencyInput`; unit prices through `formatUnitCurrency` keep decimals |
| CALC-005 | S1 | Division and rounding are guarded | Read averages, margins and per-unit prices in `src/lib/calculations` | Zero denominators return 0 or null; rounding happens once at display, not inside sums |
| CALC-006 | S1 | Payment methods are normalized | `grep -rn "'cash'\|'terminal'\|'card'" src --include=*.ts --include=*.tsx \| grep -v paymentMethods` | Literal methods appear only through `normalizePaymentMethods`/`defaultPaymentMethod` in `src/lib/paymentMethods.ts` |
| CALC-007 | S1 | Deactivated staff are excluded from salaries due | Read `src/lib/calculations/salaries.ts` and its test | Total due counts active staff only; `salaries.test.ts` has a deactivated case |
| CALC-008 | S1 | Every calculation module has edge-case tests | `ls src/lib/calculations/*.ts \| grep -v test` vs `*.test.ts` | Each module has a test covering empty input, month boundary, zero stock or partial payment where relevant |
| CALC-009 | S1 | Game club and bar money are never summed into one displayed figure | `grep -rn "gameClub.*+.*bar\|total\(Earned\|Available\|Withdrawn\)" src` | No headline, footer or card shows game club + bar. Found: Money Taken headline/footer, Reports filtered left cards [cr 2026-10-21]. Fixed 2026-10-21: `availableMoney.test.ts`, `ownerProfitSnapshot.test.ts`. Exception (owner request 2026-10-25): the profit withdrawal history month row shows the month's overall withdrawn total beside each side's amount |
| CALC-010 | S1 | One average-daily-income rule on every surface | Read DashboardPage, FinancialAnalysisPage, `telegram/dailyFinanceReport.ts` | All use `getAverageIncomeDayCounts` (latest cash entry or new debt; latest stock count for the bar). Found: analysis divided by days through today [cr 2026-10-21]. Fixed 2026-10-21: `dashboardMetrics.test.ts` |
| CALC-011 | S1 | Every surface's game club income includes PlayStation and every bar profit subtracts bar expenses | Read headline cards on Dashboard and Daily Cash | Dashboard card uses `gameClubIncome`; Daily Cash uses `totals.barProfit`. Found: dashboard used `computerIncome`, Daily Cash `barSales - barCost` [cr 2026-10-23]. Fixed 2026-10-23: `dashboardSnapshot.test.ts` |
| CALC-012 | S1 | Drill-down "View details" opens the same rows the popup summed | Read `drillDetailsHref` and the target page filters | A sourced category passes `source`, which Reports applies via `expensesFromSource`; payment-method panels keep methods that moved money. Found: link dropped the source; analysis hid disabled methods with money [cr 2026-10-23]. Fixed 2026-10-23: `sankeyDrill.test.ts`, `moneyReport.test.ts`, `financialAnalysis.test.ts` (`visiblePaymentMethodRows`) |
| CALC-014 | S1 | Exchanges never change Game Club money left | Read `buildMoneyReport` (`gameClubLeft`, day `total`) and the assistant money table | Exchanges move money between method cards (and into the dollar card) only; Reports headline and day totals equal dashboard, money details and Telegram. Found: UZS sent to dollars lowered Reports Game Club left [cr 2026-10-25]. Fixed 2026-10-25: `moneyReport.test.ts` ("moves money between methods and into dollars…"), `datasets.test.ts` |
| CALC-013 | S1 | A planned expense keeps the side and category of the payments linked to it | Read the `expense_presets` update policy/grant (091) and `buildExpensePlanSummary` | Once a preset has linked expenses its `payment_source` and `category` cannot change (trigger or UI), so plan vs actual never moves Game Club money under the Bar plan. Found: owner can edit both freely; old linked expenses then count on the other side [cr 2026-10-25]. Fixed 2026-10-25: migration 093 trigger, `expensePresetsMigration.test.ts`, e2e EXP-008 |
| CALC-015 | S0 | Stock edits keep the typed quantity in sold-entry mode | Read `withAdjustment` and `withGiveaway` in `ClosingStockPage.tsx` | An adjustment or giveaway moves closing stock and leaves the typed sold quantity alone, with a test on a shared helper. Found: `withAdjustment` re-derives sold, so opening 10, sold 3, adjustment -2 saves sold 1 and closing 7 [cr 2026-11-02]. Fixed 2026-11-02: `applyStockAdjustment`, `closingStock.test.ts` |
| CALC-016 | S1 | Method money on Analysis matches Reports after an exchange | Read `buildPaymentMethodFlow` against `calculateGameClubMoneyLeftByPaymentMethod` | Exchanges move money between method rows, or the row shows no "left" figure. Found: Analysis ignores exchanges [cr 2026-11-02]. Fixed 2026-11-02: `financialAnalysis.test.ts` (matches `calculateGameClubMoneyLeftByPaymentMethod`) |
| CALC-017 | S1 | Daily Cash bar tiles show only what the member can read | Read `loadDailyCashSummary` and the tiles in `DailyCashPage.tsx` | Bar profit needs expenses and bar sales need stock access; otherwise the tile is hidden. Found: tiles render without expenses, and 0 when RLS hides stock counts [cr 2026-11-02]. Fixed 2026-11-02: `canReadStockCounts`, `permissions.test.ts` |

## RPC — atomic operations and ledgers

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| RPC-001 | S0 | Inventory purchases use the atomic RPC | Read `src/app/(dashboard)/stock-purchase` and `src/lib/supabase/*stock*` | One `.rpc(` call per purchase; no insert-then-update pair from the browser |
| RPC-002 | S0 | Closing stock uses the atomic RPC | Read `src/lib/barDaySave.ts`, `src/lib/usecases/barDay.ts` and `closingStockQueries.ts` | Counts are saved through the RPC; saved snapshots are never recomputed from later purchase edits |
| RPC-003 | S0 | Club creation and owner withdrawals use their RPCs | `grep -rn "\.rpc('" src \| grep -i "club\|withdraw\|owner"` | Both flows call the established RPC; no multi-table browser writes |
| RPC-004 | S0 | Debts and payments are append-only | `grep -rn "\.update(\|\.delete(" src \| grep -i debt` | No update or delete on `debts` or debt payments from the app; a payment insert updates the parent in the database |
| RPC-005 | S0 | Retired tables have no live writers | `grep -rn "income_transactions\|expense_transactions\|cash_movements" src scripts` | Only reads for history; no `.insert`, `.update` or `.delete` |
| RPC-006 | S1 | Writes that a double click can repeat are idempotent or atomic | Read save handlers for income, expense, salary and debt forms | Button disabled while pending and one write per submit; an RPC where several tables change |
| RPC-007 | S1 | RPCs share the sibling shapes and hardening | `grep -n "security definer\|search_path" migrations/*.sql` | New RPCs take `p_club_id`, set `search_path`, and check membership like the existing ones |
| RPC-008 | S1 | Append-only inserts are idempotent on retry | Read every browser insert into new_debts, debt_payments | A client id reused across retries; 23505 on it counts as saved. Found: DebtsPage [cr 2026-10-21]. Fixed 2026-10-21 (DebtsPage `??= crypto.randomUUID()`) |
| RPC-009 | S1 | Stock purchases are idempotent on retry | Read `record_stock_purchase` and its caller | A client request id makes a repeated call return the first result. Found: no key, so a lost response then Save doubles the purchase and stock [cr 2026-11-02]. Fixed 2026-11-02: migration 119, `stockSyncAndPurchaseRequestMigration.test.ts`, `stockPurchases.test.ts` |
| RPC-010 | S1 | A historical closing save touches only the edited products | Read `planBarDaySave` in `src/lib/barDaySave.ts` against the forward chain in `save_closing_stock_counts` | Unedited products are left out, so their later snapshots are not recomputed (invariant 6). Found: every editable row is sent [cr 2026-11-02]. Fixed 2026-11-02: `changedClosingStockRows`, `closingStock.test.ts` |
| RPC-011 | S1 | `products.current_stock` follows the latest count | Read `update_stock_on_closing_count` and `save_closing_stock_counts` | Correcting the latest count on a past date updates `current_stock`. Found: the trigger fires only for the business date [cr 2026-11-02]. Fixed 2026-11-02: migration 118, `stockSyncAndPurchaseRequestMigration.test.ts` |

## MIG — migrations and schema

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| MIG-001 | S0 | Applied migrations are never edited | `git diff --stat HEAD~20 -- migrations/ \| grep -v "^ migrations/0[89][0-9]"` on a review | Only new, uniquely numbered files change; `src/lib/supabase/migrationManifest.json` is regenerated (`npm run migrations:manifest`) |
| MIG-002 | S0 | Migration numbers are unique and ordered | `ls migrations \| cut -d_ -f1 \| sort \| uniq -d` | No duplicate prefix; the manifest matches the directory |
| MIG-003 | S1 | Compatibility fallbacks are kept | Read any removed `catch` or feature probe around a newer column or RPC | A fallback is removed only when the task proves every deployed database is migrated (invariant 8) |
| MIG-004 | S1 | New club-owned tables follow the ledger shape | Read the new `create table` | `id uuid`, `club_id` FK to `clubs`, business `date`, `created_at`, `created_by default auth.uid()`, money as `numeric`, RLS, `(club_id, date)` index |
| MIG-005 | S1 | Each new migration has a test | `ls src/lib/supabase/*Migration.test.ts` vs the newest `migrations/*.sql` | A test reads the SQL and asserts the objects it creates, like `costAndIndexCleanupMigration.test.ts` |
| MIG-006 | S1 | Indexes cover the queries the app runs | For each `.eq('club_id').gte('date')...order(` query, find its index in the migrations | A `(club_id, date)` or matching composite index exists; no index that nothing queries |
| MIG-007 | S2 | One TypeScript row type per table | Read `src/types/index.ts` against the migrations | No second type for the same table; fields match columns and nullability |
| MIG-008 | S1 | The newest ten migrations re-run without error | `migrationReplay.test.ts`: apply every file in order on empty PGlite, then re-run the newest ten | Every `RERUN` line is `ok`: `create or replace function`, `if not exists`, `drop policy if exists` before `create policy`. Found 2026-10-16: 077 `create function record_salary_entry_with_status` without `or replace`; 081 `create policy club_role_read_stock_purchases` without `drop policy if exists` [cr 2026-10-16]. Fixed 2026-10-16: 082 re-states both in guarded form; `migrationReplay.test.ts` re-runs the newest ten and lists 077 and 081 as superseded one-shots |
| MIG-009 | S0 | The whole chain applies on an empty database | `migrationReplay.test.ts` with only the stub preamble (roles, `auth.uid()`, `auth.role()`, `cron.schedule`, `net.http_post`, `uuid-ossp`) | `applied N migrations` with N = every `.sql` file; a migration that needs a Supabase object the preamble lacks gets a stub there, never a skipped file |

## I18N — translations

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| I18N-001 | S1 | The three message files share one shape | `node -e` script diffing the key trees of `src/messages/{en,ru,uz}.json` | Identical key sets; same placeholders per key |
| I18N-002 | S1 | No user-facing literal strings in JSX | `grep -rnE ">[A-Za-zА-Яа-я][^<{]{3,}<" src/app src/components --include=*.tsx \| grep -v test` | Every visible string goes through `next-intl`; hits are only non-copy (units, symbols) |
| I18N-003 | S1 | Every used key exists | Compare `t('...')` keys in `src` with `en.json` | No raw message id rendered; no unused key left behind after a change |
| I18N-004 | S2 | Dates and money use the app locale | `grep -rn "toLocaleString\|toLocaleDateString\|toFixed(" src --include=*.tsx` | No hit outside `src/lib/formatters.ts` |
| I18N-005 | S1 | Every dynamic assistant label resolves | `npx vitest run src/lib/assistant/datasets.test.ts` | Each emitted metric and column has a key in en/ru/uz. Found: 10 missing after the split [cr 2026-10-21]. Fixed 2026-10-21: `datasets.test.ts` ("dataset labels") |

## FMT — formatting conventions

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| FMT-001 | S1 | Money inputs format while typing | Read every amount field | `CurrencyInput` or `formatCurrencyInput` on change and `parseCurrencyInput` on save; thousands separators shown |
| FMT-002 | S1 | Totals use `formatCurrency` | `grep -rn "UZS\|сум\|so'm" src --include=*.tsx \| grep -v formatters` | No hand-built money strings; unit prices use `formatUnitCurrency` |
| FMT-003 | S1 | Dates render through formatters | `grep -rn "formatDate\|formatYearMonth" src --include=*.tsx \| wc -l` vs raw ISO strings in JSX | No raw `YYYY-MM-DD` shown to the user |
| FMT-004 | S2 | Tabular numbers in money columns | Read `Money.tsx` and `DataTable` money cells | `tabular-nums` applied so columns align |
| FMT-005 | S1 | Inputs accept the precision their value stores | Read `ExchangeForm.tsx` and any `CurrencyInput` on a non-UZS or fractional value | USD amounts and rates use a decimal input. Found: typing 40.50 gives 4 050 and pasting gives 40 [cr 2026-11-02]. Fixed 2026-11-02: `DecimalInput`, `formatters.test.ts`, e2e REP-009 |

## UI — design-system use

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| UI-001 | S1 | No raw elements outside PresentationFoundation | `grep -rnE "<(button\|input\|select\|textarea\|table\|dialog)([ >]\|$)" src/app src/components --include=*.tsx \| grep -v PresentationFoundation` | No hit; `Button`, `Field`+`Input`, `DataTable`, `Modal` used |
| UI-002 | S1 | No `window.confirm` or `alert` | `grep -rn "window\.confirm\|window\.alert\|alert(" src --include=*.tsx` | No hit; `useConfirm` and `useToast` are used |
| UI-003 | S1 | No global `.btn-*`, `.input-field`, `.card` classes | `grep -rn "btn-\|input-field\|\"card\"\|'card'" src --include=*.tsx src/app/globals.css` | No reintroduced global classes |
| UI-004 | S1 | Colours only from theme tokens | `grep -rnE "#[0-9a-fA-F]{3,8}\b\|bg-white\|text-black\|-(red\|green\|blue\|slate\|zinc)-[0-9]" src/app src/components --include=*.tsx` | No hit outside third-party brand marks |
| UI-005 | S1 | Every page has loading, empty and error states | Read each `*Page.tsx` | `Skeleton` while loading, `EmptyState` when no data, `InlineAlert`/`LoadErrorAlert` with retry on error |
| UI-006 | S2 | Foundation components stay generic | `grep -rn "supabase\|useTranslations\|Club" src/components/PresentationFoundation` | No Supabase call, domain copy or club type inside a foundation component |
| UI-007 | S1 | A failed load hides figures instead of showing zeros | Read each page's metric cards against its error flag | Totals render only when the load succeeded. Found: SalaryManager and FinancialAnalysisPage showed 0 under the error [cr 2026-10-23]. Fixed 2026-10-23 (manual check; no DOM test harness) |
| UI-008 | S1 | Optional side reads fail loudly, not as empty | Read reads documented as "must not block" (promotions on Closing Stock) | A failure shows a warning and keeps the dependent input usable; only a missing table counts as empty. Found: promotions error swallowed and giveaway input hidden [cr 2026-10-23]. Fixed 2026-10-23: `src/lib/supabase/promotions.test.ts` |
| UI-009 | S1 | A member with no club sees the approval screen on every path | Read the render order at the end of `DashboardShell.tsx` | `memberships.length === 0` is tested before `pathAllowed`. Found: a pending user on `/daily-cash` gets an endless skeleton [cr 2026-11-02]. Fixed 2026-11-02: e2e AUTH-004 |
| UI-010 | S1 | A silent reload does not reset an unsaved form | Read effects that copy loaded data into form state | The effect depends on the record's id and `updated_at`, not object identity. Found: any zone, game or offer save wipes Public page settings [cr 2026-11-02]. Fixed 2026-11-02: e2e SET-008 |
| UI-011 | S1 | Built-in images survive the public parser | Parse a zone with `/playstation/ps5.svg` through `parsePublicShowcase` | The path is kept. Found: `safeUrl` turns it into `https://playstation/ps5.svg` [cr 2026-11-02]. Fixed 2026-11-02: `showcase.test.ts` |
| UI-012 | S1 | Forms kept across tabs are rebuilt after a write they depend on | Read `employeeForm` against `set_active` in `SalaryManager.tsx` | A stale form never writes old values back. Found: after Deactivate, the Operations form still has Active ticked and Save reactivates the employee [cr 2026-11-02]. Fixed 2026-11-02: `formMerge.test.ts` |

## NET — network and data fetching

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| NET-001 | S1 | Independent queries run in parallel | Read each page's load effect | Independent awaits are wrapped in `Promise.all`; no serial waterfall |
| NET-002 | S1 | No query inside a loop or per row | `grep -rn "await" src/app src/components --include=*.tsx \| grep -B3 "map(\|for (" ` | No N+1; one query per table per load |
| NET-003 | S1 | Reads past 1,000 rows use `fetchAllRows` | Read every unbounded ledger read that feeds a total | `fetchAllRows` from `src/lib/supabase/pagination.ts` or an aggregate RPC |
| NET-004 | S1 | Supabase errors are checked | `grep -rn "const { data" src --include=*.ts --include=*.tsx \| grep -v error` | Every result checks `error` and surfaces it; no silent `data ?? []` on failure |
| NET-005 | S1 | Fast range or club switches cannot race | Read load effects for a cancelled flag or abort | The last selection wins; stale responses are dropped |
| NET-006 | S1 | Narrow `select` lists | `grep -rn "select('\*')" src` | No `*` on wide tables; only the columns the reader uses |
| NET-007 | S2 | No refetch on focus or interval without need | `grep -rn "setInterval\|visibilitychange\|refetchOnWindowFocus" src` | Each one is justified by data that actually changes at that rate |
| NET-008 | S1 | Paginated reads order by a unique key | Read every `fetchAllRows` builder | The `.order()` chain ends in a unique column set (`id`, or the table's unique key); otherwise rows repeat or vanish between `.range()` pages. Found 2026-10-17: ReportsPage fallback reads had no order; `financeReportSnapshot` and `usePendingTeamCount` ordered by a repeating column [cr 2026-10-17]. Fixed 2026-10-17 |
| NET-009 | S1 | Browser API writes clear the read cache | `grep -rn "fetch(\x27/api" src/app src/components` | Every write goes through `mutateFinanceRequest`. Found: `salaries/shared.ts` postSalary [cr 2026-10-21]. Fixed 2026-10-21 |
| NET-010 | S1 | A reload captured before a club or date switch cannot supersede the new load | Read `useClubQuery` and every `reload` called after an awaited save | A stale loader's `reload` is a no-op. Found: closing-stock save then club switch left the page on a skeleton; Daily Cash date changed mid-save [cr 2026-10-23]. Fixed 2026-10-23: `clubQuerySequence.test.ts`, Daily Cash DatePicker disabled while saving |

## PERF — performance

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| PERF-001 | S1 | No O(n²) over row sets | `grep -rn "\.filter(" src/lib/calculations src/components \| grep -B2 "\.map("` | Rows indexed once in a `Map` keyed by date or id |
| PERF-002 | S1 | Heavy libraries load lazily | `grep -rn "from 'recharts'\|from 'xlsx'\|from 'jspdf'" src/app src/components` | Charts and exporters are behind `dynamic()` or `import()` |
| PERF-003 | S1 | Aggregation in SQL where rows only feed a total | Read reads whose result is reduced to one number | An RPC, view or `count`/`sum` call instead of downloading every row |
| PERF-004 | S2 | `useMemo` and `useCallback` where they measurably help | Read memo usage in large pages | Expensive derivations memoized; no reflex memoization of cheap values |
| PERF-005 | S2 | Context values do not re-render the whole tree | Read `src/components/layout/*` providers | Context value memoized; frequently changing state kept local |

## DRY — reuse and unified logic

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| DRY-001 | S1 | One implementation per use case | List record income, expense, purchase, closing stock, debt payment, owner withdrawal, salary, daily report, club switch; find every implementer | One `src/lib` function per use case; pages, API routes and Telegram call it |
| DRY-002 | S1 | The same query is not written twice with different selects | `grep -rn "\.from('<table>')" src` for each ledger | One helper in `src/lib/supabase` per read shape |
| DRY-003 | S1 | Loading/error/refetch boilerplate is shared | Diff the state handling of two sibling pages (Debts vs Money taken) | A shared hook or helper; no copy-pasted state machine |
| DRY-004 | S2 | Repeated markup becomes a foundation component | Three or more elements with the same classes in two files | Extracted into `src/components/PresentationFoundation` with a `variant` |
| DRY-005 | S2 | Formatting helpers are not re-implemented | `grep -rn "Intl.NumberFormat\|Intl.DateTimeFormat" src \| grep -v formatters` | Only `src/lib/formatters.ts` builds formatters |

## SOLID — structure

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| SOLID-001 | S2 | A component does not fetch, calculate and render at once | Read `*Page.tsx` files over 400 lines | Queries in a hook or helper, formulas in `src/lib/calculations`, the page composes |
| SOLID-002 | S2 | No boolean flag per new caller | `grep -rnE "if \(page === \|variant === '" src/components` | Composition or a config map instead of growing conditionals |
| SOLID-003 | S2 | Wrappers keep the wrapped contract | Read wrappers in PresentationFoundation | `className`, `aria-*` and `ref` are forwarded |
| SOLID-004 | S2 | UI is not coupled to table shapes | `grep -rn "from('" src/components src/app --include=*.tsx` | Components call typed helpers in `src/lib/supabase`, not the client directly |

## YAGNI — unused and speculative code

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| YAGNI-001 | S2 | No unused exports, props or translation keys | `npx tsc --noEmit` plus `grep` per suspect export across `src scripts migrations docs` | Each unused item is deleted, except migration fallbacks (invariant 8) |
| YAGNI-002 | S2 | No single-caller abstraction without payoff | Find helpers with one import site | Inlined unless it removes duplication or enables a test |
| YAGNI-003 | S2 | No option every caller sets the same way | Read parameters and boolean props | The constant value is hard-coded and the option removed |
| YAGNI-004 | S2 | No leftover debug code | `grep -rn "console.log\|TODO\|FIXME\|debugger" src` | No hit in committed code |

## COST — Supabase and Vercel cost

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| COST-001 | S1 | Cron jobs fetch each ledger once per run | Read `src/lib/telegram/sendDailyFinanceReport.ts` and the cron routes | One snapshot shared by every section; retries reuse the stored report where possible |
| COST-002 | S1 | No `count: 'exact'` on large tables | `grep -rn "count: 'exact'" src` | `estimated` or no count unless the exact number is shown |
| COST-003 | S1 | Dashboard bootstrap stays one round trip | Read `src/lib/supabase/dashboardBootstrap.ts` | One RPC or snapshot feeds the dashboard; no per-card queries |
| COST-004 | S2 | Payloads carry only used columns | Compare each `select` with the fields the reader touches | No unused columns; no JSON blobs that only feed a total |
| COST-005 | S1 | Hot reads have a measured plan | `execute_sql` with `EXPLAIN (ANALYZE, BUFFERS)` through the read-only Supabase MCP on every new or changed ledger read and RPC (reads only) | Index scans on `(club_id, …)`; no seq scan on `daily_cash_entries`, `expenses`, `stock_purchases`, `salary_entries` or `owner_withdrawals`; the plan is quoted in the finding |
| COST-006 | S1 | The dashboard Sankeys reuse the dashboard snapshot | Read `DashboardPage.tsx` for a second ledger read | Money flows come from `DashboardData.ledgers` built in `buildDashboardDataFromSnapshot`; no `fetchAnalysisLedgers` on the dashboard. Found: a second full-month finance RPC per visit [cr 2026-10-23]. Fixed 2026-10-23: `dashboardSnapshot.test.ts` ("feeds the money flows from the same in-range rows"), table/RPC parity in `src/lib/supabase/dashboardSnapshot.test.ts` |

## DB — database shape and queries

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| DB-001 | S1 | No parallel ledger for one concept | Read new tables against `docs/agents/database.md` | A new payments, entries or movements table reuses or extends the existing ledger |
| DB-002 | S1 | Same domain value, same spelling everywhere | `grep -n "check (" migrations/*.sql \| grep -i "payment_method\|role\|unit"` | Enum values agree across tables, migrations and `src/lib/paymentMethods.ts`/`permissions.ts` |
| DB-003 | S1 | Filters do not defeat the index | Read `.or(`, `.ilike(` and function-wrapped columns in queries | No `ilike '%x%'` or `or()` across columns on large tables without a matching index |
| DB-004 | S1 | Latest-row reads carry a `limit` | `grep -rn "\.order(" src \| grep -v "limit\|range"` | Reads that need the newest row use `.limit(1)` |
| DB-005 | S2 | Money is `numeric`, ids are `uuid`, dates are `date` | `grep -nE "float\|double precision\|text primary key" migrations/*.sql` | No money in `float`, no `text` ids on new tables |
| DB-006 | S1 | Row types carry every column the app reads or writes | `npx vitest run src/lib/supabase/migrationReplay.test.ts` (PGlite chain vs `src/types/index.ts`) | No `missingInType` column the app touches and no `missingInTable` field except join fields such as `ClubMembership.clubs`. Found 2026-10-16: `Profile` lacks `access_rejected_at`/`access_rejected_by` (read in `src/lib/team.ts`), `DailyStockCount` lacks the four `adjustment_*` columns (`src/lib/closingStock.ts`), `Expense` lacks `salary_entry_id` (`src/app/api/expenses/route.ts`) [cr 2026-10-16]. Fixed 2026-10-16: the three types carry the columns; `migrationReplay.test.ts` fails on any drift |
| DB-007 | S1 | Database findings rest on live evidence | Read each DB, MIG, COST and PERF finding in the report | It quotes `list_tables`, an `EXPLAIN` plan or `get_advisors` output from the Supabase MCP; a finding without one is filed as a Suggestion |
| DB-008 | S0 | The Supabase MCP stays read-only and secret-free | `grep -c "read_only=true" .mcp.json`; `grep -niE "service_role\|sb_secret\|eyJ" .mcp.json` | One `read_only=true` server carrying only the project ref; no key, token or anon key; no write, DDL or `truncate` issued through it in the transcript |
| DB-009 | S1 | Advisors are clean for the touched tables | `get_advisors` with `performance` and `security` through the Supabase MCP | No unindexed foreign key, unused or duplicate index, per-row `auth.uid()` policy or `security definer` function without `search_path` on a table the change touches; existing ones are listed under Checked, not a finding |

## TEST — verification

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| TEST-001 | S0 | The four checks pass | `npm run typecheck && npm run lint && npm test && npm run build` | All green; any failure is quoted as a finding |
| TEST-002 | S1 | The change-to-test matrix is real | Read `docs/agents/testing.md` rows | Every named test file exists and exercises what the row claims |
| TEST-003 | S1 | New logic has a behavioural test | For each changed `src/lib` function, find its test | A test with an input and an expected business result, not an implementation snapshot |
| TEST-004 | S2 | Slow suites are known | Time `ledgerReadPermissions.test.ts` | Runtime noted; pre-commit hook still runs what it claims |
