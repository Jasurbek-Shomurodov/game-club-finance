# Edit history: requirements

| | |
|---|---|
| Routes | `/history` (reads and writes no query parameters). Related server route: `POST /api/activity`. |
| Area and nav | Manage. A tab ("Edit history") of the owner-only Team section (`SECTION_TABS.team` in `navigation.ts`); no sidebar item of its own. Command palette page `history`. |
| Who | Owners only: `featureForPath('/history')` is `team`, which is `ownerOnly`; admins and viewers are sent away even with every feature granted, and RLS returns them no rows. |
| Code | `src/app/(dashboard)/history/` (`page.tsx`, `EntryHistoryPage.tsx`, `EntryHistorySkeleton.tsx`, `loading.tsx`); `src/lib/entryHistory.ts`; `src/lib/supabase/entryHistory.ts`; `src/app/api/activity/route.ts`; `src/lib/activityNotices.ts`; `src/lib/telegram/activityDelivery.ts`; migrations 111, 182, 183 |
| Verified against | Commit `4ed28ef`, 2026-11-30 |

## Purpose

An append-only record, for the owner, of who edited or deleted a money entry and who created or changed bar, team and settings records, with the values before and after.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R01 | `PageHeader` titled "Edit history" with the Team section tabs and a month picker as the action. | `EntryHistoryPage.tsx` | `e2e: HIST-001`, `e2e: NAV-001` |
| HIST-R02 | Filters directly above the list: area chips (All, Money, Bar, People, Club), a record-type select and an action select (All, Created, Edited, Deleted). | `EntryHistoryPage.tsx` | `e2e: HIST-001` (area) |
| HIST-R03 | The list is one card per log entry, newest first: action badge (Created success, Edited warning, Deleted danger), record type, subject, the entry's business date, and an "Open record" link. | `EntryHistoryPage.tsx` | `e2e: HIST-001` |
| HIST-R04 | Under the heading: "changed by <name> at <date time>", plus "entered by <name>" when the row's author differs from the changer. A missing user shows "removed user"; a null changer shows "system". | `EntryHistoryPage.tsx` | `e2e: HIST-001` |
| HIST-R05 | A field list: for an edit, each changed field as old (struck through) -> new; for a create, every filled field's new value; for a delete, every filled field's old value (`auditFieldChanges`). | `entryHistory.ts` | `src/lib/entryHistory.test.ts`, `e2e: HIST-001` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R06 | Shown record types are `AUDITED_TABLES`, grouped by `AUDIT_TABLE_GROUPS`: Money (daily cash entries, expenses, exchanges, owner withdrawals, profit carryovers, new debts, debt payments, collected days, closed months, money collections, cash shortages, reserve entries, salary entries), Bar (products, stock counts, purchases, promotions), People (team memberships, salary employees), Club (club settings, planned expenses). Each type is in exactly one area. | `entryHistory.ts` | `src/lib/entryHistory.test.ts` |
| HIST-R07 | Creations show only for products, promotions, team memberships, planned expenses and closed months (`AUDIT_CREATION_TABLES`); money entries appear only once edited or deleted. | `supabase/entryHistory.ts` | `e2e: HIST-001`, `src/lib/supabase/entryHistory.test.ts` |
| HIST-R08 | Hidden bookkeeping fields (ids, club_id, created_by, timestamps, Telegram ids, debt paid/remaining totals, a collection's `own_day` mark (249) and others in `HIDDEN_FIELDS`) never appear in the field list. | `entryHistory.ts` | `src/lib/entryHistory.test.ts`, `qa: HIST-003` |
| HIST-R28 | A cash entry whose Terminal comes from approved reports (CASH-R79) shows "Terminal comes from" beside the amount (approved report photos, no approved report, maintenance), so an approval or a cancel in Telegram reads as more than 0 and never as an empty entry; a typed day shows nothing of it. The change is without a person. The club's first day with it (`clubs.terminal_reports_from`) is logged like HIST-R27. | `entryHistory.ts`, `EntryHistoryPage.tsx`, `migrations/265_terminal_from_reports.sql` | `src/lib/entryHistory.test.ts`, `src/lib/telegram/activityNotification.test.ts`, `src/lib/supabase/terminalReportsMigration.test.ts` |
| HIST-R29 | Closing and reopening a month (OWN-R68, migration 278) show as "Closed month", Created and Deleted, with the month, and open Owner Profit. | `entryHistory.ts` (`month_closes`) | `src/lib/entryHistory.test.ts`, `src/lib/supabase/activityAuditMigration.test.ts`, `e2e: OWN-017` |
| HIST-R27 | A cash entry's QR amount (CASH-R71) shows like the other amounts, in an edit, a delete and when a day is counted later; who fills it and what it was counted from stay hidden. A change of the club's first day with the field (`clubs.qr_income_from`) is logged like the other club settings, as a date without a person, since only maintenance sets it; the staff group is not told. | `entryHistory.ts`, `migrations/243_daily_cash_qr_income.sql` | `src/lib/entryHistory.test.ts`, `src/lib/telegram/activityNotification.test.ts`, `src/lib/supabase/qrIncomeMigration.test.ts` |
| HIST-R09 | Team page changes show as "pages opened" and "pages closed" lists; all features shows "all pages", none shows "no pages". | `entryHistory.ts`, `EntryHistoryPage.tsx` | `src/lib/entryHistory.test.ts` |
| HIST-R10 | The entry date is the record's business date (`auditEntryDate`: date, entry_date, period_month, from_month), not when it changed. | `entryHistory.ts` | `src/lib/entryHistory.test.ts` |
| HIST-R11 | Subject: product, promotion, planned expense or employee name; a stock count's product; a team member's name; a salary entry's employee (`auditRecordSubject`); names resolved once per load (`auditReferencedIds`), archived products included. | `entryHistory.ts`, `supabase/entryHistory.ts` | `src/lib/entryHistory.test.ts`, `src/lib/supabase/entryHistory.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R12 | Default month is the club's business month (`useBusinessToday`); max is the business month. A picked month holds for the club it was picked in: a club switch goes back to the business month, and an untouched page follows the business month as it rolls over (qa 2026-12-12). The month filters by the date the change was made (`changed_on`), newest first. | `EntryHistoryPage.tsx`, `supabase/entryHistory.ts` | `src/lib/supabase/entryHistory.test.ts` |
| HIST-R13 | Area, type and action filters combine (`filterAuditLogs`) and run in the browser over the loaded month. | `entryHistory.ts` | `src/lib/entryHistory.test.ts`, `e2e: HIST-001` |
| HIST-R14 | The type select lists only the types of the chosen area (`auditTablesOfGroup`); choosing an area resets a type outside it to All. | `EntryHistoryPage.tsx` | gap |
| HIST-R15 | All rows of the month are read with `fetchAllRows` (past the 1,000-row cap). | `supabase/entryHistory.ts` | `src/lib/supabase/entryHistory.test.ts` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R16 | The page has no write actions; the history cannot be deleted or edited, not even by the owner through the API. | migration 111 | `e2e: HIST-001`, `src/lib/supabase/entryAuditLogMigration.test.ts` |
| HIST-R17 | `POST /api/activity` (called by `announceActivity` after saves on other pages, coalesced per club within 1 s, `keepalive`) checks the signed-in user (401), a UUID `clubId` (400) and club membership (403, 500 if unreadable), answers `{ queued: true }`, then sends up to one batch of 10 pending activity notices to the club's Telegram group within 45 s; a send failure never fails the response. | `api/activity/route.ts`, `activityNotices.ts` | `src/app/api/activity/route.test.ts`, `src/lib/activityNotices.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R18 | "Open record" uses `auditRecordHref`: daily cash entries and collected days -> `/reports?from&to` of the entry date; expenses, exchanges and debt payments -> the same with `category=expense`, `exchange` or `debt_payment`; money collections -> `/collected?from&to`; stock purchases and counts -> `/closing-stock?date=` (or `/stock-purchase`, `/closing-stock` without a date); withdrawals and carryovers -> `/money-taken/history` (the Owner Profit History tab); shortages -> `/money-taken`; new debts -> `/debts`; reserve entries -> `/reserve?view=history`; products -> products page; promotions -> `/promotions`; team -> `/team`; club and planned expenses -> `/settings`; employees and salary entries -> that employee's salary page. Unknown types get no link. | `entryHistory.ts` | `src/lib/entryHistory.test.ts` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R19 | Owner-only page: admins and viewers get no Edit history tab or palette entry and are redirected from `/history`. | `permissions.ts` | `src/lib/permissions.test.ts`, `qa: HIST-002` |
| HIST-R20 | `entry_audit_logs` returns no rows to a non-owner (RLS), and every query (logs, products, employees) is scoped to the selected `club_id`. | `supabase/entryHistory.ts` | `e2e: AUTH-003`, `src/lib/supabase/entryHistory.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| HIST-R21 | Loading: `loading.tsx` shows `EntryHistorySkeleton` (chips, two selects, four cards); in-page loading shows `EntryHistoryListSkeleton` under the live filters. | `EntryHistorySkeleton.tsx` | gap |
| HIST-R22 | Load error: `LoadErrorAlert` with retry. A database without migration 111 shows a "not installed" warning instead of failing. No match: empty state with title and description. | `EntryHistoryPage.tsx`, `supabase/entryHistory.ts` | `src/lib/supabase/entryHistory.test.ts` |
| HIST-R23 | Values are formatted by kind (`auditFieldKind`): money `formatCurrency` + UZS, unit prices `formatUnitCurrency`, the dollar side of an exchange or a dollar expense in dollars (`auditMoneyUnit`, `formatDollars`), quantities `formatNumber`, dates, date-times and months in the app locale, methods, sources, categories, roles, shortage reasons and write-off kinds translated, the business-day hour as HH:00, the internet day as "day N", yes or no, empty as a dash, and a cleared method list as "all methods". | `EntryHistoryPage.tsx`, `entryHistory.ts` | `src/lib/entryHistory.test.ts` |
| HIST-R24 | Unknown fields, products or employees fall back to the raw key, "unknown product" or "removed employee" rather than failing. | `EntryHistoryPage.tsx` | gap |
| HIST-R26 | An edit whose only change is which count of the online payments the entry names (`daily_cash_entries.payment_count_id`) is not listed: no value a person knows changed. The audit log itself keeps it. | `entryHistory.ts` (`isPaymentCountOnlyEdit`), `supabase/entryHistory.ts` | `src/lib/entryHistory.test.ts`, `src/lib/supabase/entryHistory.test.ts` |
| HIST-R25 | The page fits 375 px with no horizontal scroll. | `EntryHistoryPage.tsx` | `e2e: UI-001` |

## Links into this page

- Team section tab "Edit history" (`navigation.ts`), owner only.
- Command palette page `history` (owner only).
- No page passes query parameters to it.

## Test coverage gaps

1. HIST-R14: component or e2e test that picking an area narrows the type select and resets an out-of-area type.
2. HIST-R12: e2e that the month picker loads an earlier month and the default is the business month.
3. HIST-R18 (in the page): e2e that "Open record" on an edited income entry lands on Reports for that day.
4. HIST-R21: skeleton shape test.
5. HIST-R24: component test with an unknown table field and a deleted product.
