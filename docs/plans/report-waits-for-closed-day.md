# Daily report waits for the day to be closed

## Goal and user flow

On 4 December 2026 the 08:00 report for Algoritm went out with no club income:
the admin saved the daily cash for 3 December at 09:52, after the send. The
owner wants no empty report: when the daily cash of the report's business date
is not saved yet, the scheduled report is held and tried again every hour, and
goes out once the day is closed. Delivery stays once per business date and
target.

"Closed" means: a `daily_cash_entries` row exists for that club and business
date (an all-zero row counts). The bar closing count is not required: clubs
skip it on some days, which would hold the report forever.

Flow: 08:00 Tashkent the cron runs. Pixel's day is closed, its report is sent.
Algoritm's is not: nothing is claimed or sent for it. 09:00: still not, skip.
09:52 the admin saves the daily cash. 10:00: the report is built and sent,
then the owner bot's morning messages follow as usual.

## Placement

Bot area, no page. `GET /api/cron/daily-finance-report` (and its two recovery
aliases, same handler). No UI, no translations, no skeletons.

## Architecture

1. **Schedule** (migration 206): the existing pg_cron job
   `game-club-daily-finance-report` moves from `0 3 * * *` to `0 * * * *`
   (hourly, on the hour), still calling
   `public.invoke_game_club_daily_finance_report()`. Same unschedule/schedule
   block as migration 073. `scripts/restore-cron-jobs.sql` gets the same
   schedule.

2. **Pure helper** `src/lib/telegram/reportSchedule.ts` (new, with tests):
   - `REPORT_CATCH_UP_DAYS = 3`.
   - `scheduledReportDueAt(businessDate, startHour): Date`: 03:00 UTC
     (`DAILY_REPORT_UTC_HOUR`) on `dailyReportRunDateIso(businessDate, startHour)`.
     A report is never sent before the 08:00 Tashkent of its run day, so an
     hourly run cannot send a club with an earlier day start before 08:00.
   - `scheduledReportCandidates(now, startHour): string[]`: the
     `REPORT_CATCH_UP_DAYS` business dates before the club's current business
     date (`serverTodayIso`), oldest first, keeping only those whose
     `scheduledReportDueAt` is at or before `now`. For both live clubs (start
     hour 8) at 08:00 on 4 Dec this is `[1 Dec, 2 Dec, 3 Dec]`; at 07:00 on
     5 Dec it is still `[1 Dec, 2 Dec, 3 Dec]`; at 08:00 on 5 Dec it is
     `[2 Dec, 3 Dec, 4 Dec]`.
   Use `addDaysIso`/`serverTodayIso` from `src/lib/utils.ts`; no ad hoc dates.

3. **Reads** (in `reportSchedule.ts` or next to the route, service client,
   always `.eq('club_id', clubId)`):
   - `closedBusinessDates(supabase, clubId, dates)`: `daily_cash_entries`
     `select('date')` for those dates → `Set<string>`. Throws on error.
   - `settledScheduledDates(supabase, targetKey, clubId, dates)`:
     `telegram_report_deliveries` rows with `delivery_key = 'scheduled'`,
     `status in ('sent','manual_review')` → `Set<string>`. Throws on error.

4. **Route** (`src/app/api/cron/daily-finance-report/route.ts`), scheduled
   delivery only (`!dryRun && force !== '1'`):
   - No `date`: each target resolves to its candidate dates instead of one
     date. The newest candidate is the **primary** date (today's report); the
     older ones are **catch-up** dates.
     - Primary date not closed → result
       `{ ok: true, target, businessDate, status: 'waiting_day_close', skipped: true }`,
       log `telegram_report_delivery_skipped` with reason `day_not_closed`.
       No claim, no build, no send.
     - Primary date closed → the existing flow unchanged (claim → build →
       dispatch → send → finalize → owner bot). `already_sent` etc. behave as
       today.
     - Catch-up date: handled only when it is closed **and** not in
       `settledScheduledDates`; then the same existing flow. Otherwise it is
       left out of the results silently (no log noise every hour).
     - No candidate at all (nothing due yet) → the target yields no result.
     - If either read fails for a target: one result
       `{ ok: false, target, businessDate: <primary>, stage: 'day_closed', message }`,
       logged, nothing sent (fail closed; the next hour retries). Other
       targets continue (as TG-R06).
   - Explicit `date` (scheduled recovery of one past date): after the
     existing open-day 400 check, apply the same closed check to that date;
     not closed → the same `waiting_day_close` skip. No catch-up dates.
   - `force=1` and `dryRun=1` are untouched: they never check for a closed day.
   - Deliveries of one target run one after another (oldest first), targets
     in parallel as today. Every step keeps honouring `deadlineAt`.
   - The owner bot morning message still goes only for the club's last closed
     business date (`lastClosedBusinessDate`), so it now follows the held
     report; catch-up dates never send it.
   - `responseBusinessDate`, `status` and `format` at the top of the JSON keep
     their meaning for a single result; with several results they are as
     today (`null` when ambiguous). Do not break existing response fields.
   - The activity-notice safety net at the end keeps running on every call
     (now hourly; it is idempotent and bounded).

   Prefer extracting the per-delivery body of the current `results` map into
   a local `deliver(target, businessDate, lastClosedBusinessDate)` function
   and calling it per date, rather than duplicating it. Behaviour of that body
   must not change.

## Data model

Migration `206_daily_report_cron_hourly.sql`: only the reschedule above. No
table, column, policy or function change. Non-destructive. Regenerate the
manifest (`npm run migrations:manifest`).

## Design rules

None (no UI). Log events stay structured JSON through `logDeliveryEvent`. No
new Telegram message text.

## Tests

- `src/lib/telegram/reportSchedule.test.ts` (new): candidates and due time
  for start hour 8 at 07:59, 08:00, 09:00 Tashkent and just before the next
  day's 08:00; start hour 6 (not due before 08:00) and start hour 10 (the day
  before yesterday at 08:00).
- `src/app/api/cron/daily-finance-report/route.test.ts`: primary date not
  closed → 200, `waiting_day_close`, no claim/build/send/owner bot; closed →
  sent as before; a later run after an `already_sent` stays skipped; catch-up
  date closed and unsettled → sent, settled or not closed → not touched;
  closed-day read failure → 500 for that target, nothing sent, other target
  continues; explicit past `date` not closed → skip; `force=1` and `dryRun=1`
  ignore the closed check. Existing tests keep passing (their service-client
  mock needs the two new reads).
- `src/lib/telegram/dailyFinanceReportDeployment.test.ts` /
  `reportRecoveryCron.test.ts`: migration 206 reschedules the same job to
  `'0 * * * *'` with unschedule + schedule, and `scripts/restore-cron-jobs.sql`
  matches. The 073 assertions stay (073 is not edited).
- No `e2e/` change.

## Module requirements (`docs/modules/telegram-report.md`)

- **Changed** TG-R01: the cron calls the endpoint every hour on the hour
  (migration 206); a business date's report is first due at 08:00 Tashkent.
- **Changed** TG-R02: without a date each target considers its last closed
  business day (primary) plus the two before it (catch-up).
- **Added** (next free ID): a scheduled delivery is held while the business
  date has no `daily_cash_entries` row; hourly runs send it once the row
  exists; catch-up dates are sent only when closed and their scheduled
  delivery is neither `sent` nor `manual_review`; force and dry run ignore
  the check; a failed closed-day read fails closed.
- Kept: everything else (TG-R03 to TG-R55), in particular TG-R05 to TG-R14.
- Also update `docs/runbooks/telegram-report.md` ("Pipeline and ownership",
  "Dry runs and intentional resends", the activity safety-net paragraph) and
  any other doc that states the `0 3 * * *` schedule as current.

## Slices

1. Everything above: migration 206 + manifest, `reportSchedule.ts` + tests,
   route change + tests, deployment tests, restore script, module file and
   runbook. One commit; the migration and the code are safe in either order
   (hourly calls against the old code are skipped as `already_sent`; the new
   code under the old daily schedule just holds an unclosed day until the
   next call).

## Risks and open questions

- A day closed more than three business days late gets no scheduled report;
  the owner can force one.
- A report can now arrive at night when the day is closed at night. Accepted
  (the owner asked for hourly retries until closed).
- `src/lib/telegram/ownerBot/day.ts` reasons about the next report time
  (`DAILY_REPORT_UTC_HOUR`); it stays correct because 08:00 is still the
  earliest send. Do not change it.
