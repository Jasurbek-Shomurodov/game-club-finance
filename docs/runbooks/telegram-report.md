# Telegram daily finance report runbook

Read this before changing or operating the scheduled Telegram report.

The owner money bot (owners' private chats, its own token and webhook) has its
own runbook: `docs/runbooks/owner-money-bot.md`.

## Pipeline and ownership

Each configured target is built independently from that club's Supabase rows:

```text
Supabase data -> calculations -> SVG -> PNG -> Telegram sendPhoto
  -> delivery status saved
```

Supabase Cron owns the production schedule. It runs every hour on the hour
(`0 * * * *`) and invokes the production endpoint without a date. Each target
then reports its own club's most recently closed business day: the day before
`serverTodayIso(now, clubs.business_day_start_hour)`. That report is first due
at `03:00 UTC`, which is `08:00 Asia/Tashkent`, of the day after it
(`scheduledReportDueAt` in `src/lib/telegram/reportSchedule.ts`); an earlier
hourly run never sends it, even for a club whose day starts before 08:00. A
club whose business day starts after 08:00 is still in yesterday's business
day at 08:00, so it receives the report for the day before yesterday.

The report waits for the day to be closed. A scheduled run sends a business
date only once the club has a `daily_cash_entries` row for it (an all-zero row
counts; the bar's closing count is not needed, since clubs skip it on some
days). Until then the run claims, builds and sends nothing for that club,
returns `status: "waiting_day_close"` and logs
`telegram_report_delivery_skipped` with reason `day_not_closed`; the next hour
tries again. Example: on 4 Dec 2026 Algoritm's daily cash for 3 Dec was saved
at 09:52, so its report goes out at 10:00, with the waiting "AI bot" image in
its album, and the owner bot's morning messages for 3 Dec follow it (they go
for the run's primary date itself, whatever the club's start hour). Each run
also looks back over the two business dates before its own
(`scheduledReportCandidates`, `REPORT_CATCH_UP_DAYS = 3`). The primary date
goes first; then a date that was closed late and whose `scheduled` delivery
is neither `sent` nor `manual_review` is caught up, newest to oldest, without
the owner-bot message and without the AI bot image. A delivery is only
started with at least 20 seconds left before the run's deadline
(`DELIVERY_START_RESERVE_MS`): otherwise nothing is claimed, the primary
answers `status: "deferred_no_time"` (logged as `telegram_report_delivery_skipped`
with that reason), a catch-up is left out silently, and the next hourly run
takes them. A day closed more than three business days late gets no
scheduled report; send it with a forced resend. If the closed-day or ledger
read fails, that target fails closed (`stage: "day_closed"`, HTTP 500, log
`telegram_report_day_closed_check_failed`) and the next hour retries. Since
delivery stays once per business date and target, the other hourly runs of
the day find the report `already_sent`.

A failed scheduled send (a retryable Telegram or build failure, ledger status
`failed`) is retried by the next hourly runs, after any `retry_after`, for as
long as its date is within the three business days looked back over. Do not
force a resend for it unless a duplicate is acceptable: the hourly retry may
send it too. Only `manual_review` needs a person (see "Delivery safety
model").

The internet payment reminder still keys off the send day, so a report held
past midnight (the day closed after 00:00) does not carry the reminder meant
for that day. This is accepted.

Migration `041_supabase_daily_report_cron_and_delivery_audit.sql` creates the
named job and reads its bearer credential from Supabase Vault; migration
`073_daily_report_cron_0800_tashkent.sql` moved it to 08:00 and
`206_daily_report_cron_hourly.sql` idempotently reschedules it to every hour.
`scripts/restore-cron-jobs.sql` recreates the hourly job after a restore.

The retry route files are recovery entry points, not independent production
schedules. They are separate Vercel functions, so `vercel.json` lists the same
`includeFiles` for all three route files.

## Required configuration

Configure these only in trusted server/deployment environments:

- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CRON_SECRET`
- `TELEGRAM_BOT_TOKEN`
- At least one complete `TELEGRAM_<TARGET>_CHAT_ID` and
  `TELEGRAM_<TARGET>_CLUB_ID` pair

Optional: `TELEGRAM_<TARGET>_OWNER_CHAT_ID`, an owners-only group for messages
admins must not see. Today that is the cash-shortage notice (`/api/cash-shortages`,
migration 135). Without it the notice is not sent at all; it never falls back to
the club group (`ownerChatId` in `clubChat.ts`). Create a Telegram group with
only the owners and the bot, then set its id here and redeploy.

Optional: `TELEGRAM_<TARGET>_STAFF_CHAT_ID`, a staff group for the bonuses and
fines recorded on the Salaries page and their deletions (`/api/salaries`,
`staffChatId` in `clubChat.ts`). Several targets may share one group (both Pixel
branches do), so each of these notices names its branch after the title: the
public page's branch name, else the club name. Without it they stay in the club
group; every other salary notice always goes to the club group. A deletion
replies to its announcement only when that was posted in the same group. Add
the bot to the group, then set its id here and redeploy.

The club group also gets instant notices from the routes that save money
changes (daily cash, expenses, exchanges, collections, salaries).
Every correction is announced too: expense edits from Entry details and daily
income edits (`PATCH /api/daily-cash`, never a direct browser write) post an
"✏️ Изменён…" message listing each field as old → new. Owner reserve changes go
through `/api/reserve` for this reason: every deposit, return to profit and
deleted entry posts one message naming the month whose profit the money left or
joined. "Put all in" sends one message for all its method parts. Purchases paid
from the reserve are expenses and are announced by `/api/expenses`.

Supported target keys are `pixel` and `main`. `CRON_SECRET` must be a
header-safe random string of at least 16 characters and must match the value
stored in Supabase Vault.

Before applying migration 041, create/update the Vault secret used by the cron:

```sql
select vault.create_secret(
  '<the deployment CRON_SECRET value>',
  'game_club_daily_report_cron_secret',
  'Bearer token used by the Game Club daily finance report cron'
);
```

After changing the deployment secret, redeploy so the function and scheduler
use the same value. Never commit or print the actual values.

## Deployment order

Apply migrations 037 and 038 before deploying application code that depends on
the delivery ledger and snapshot/payment integrity. Apply migration 041 only
after its Vault secret exists.

If application code arrives before the required database migration, the route
fails closed with HTTP 500 and sends nothing. A later recovery run can catch up
the same business date after the migration is applied.

## Historical values

Warehouse value uses each product's latest saved closing count on or before the
report date, looking back to the start of the previous month (the same window
feeds the previous-month comparison). A product last counted before that window
is not included. Active debts are the balance at the end of the report date:
debts recorded later are excluded and payments recorded later are added back to
the live remaining amount, so recovery runs for past dates are not distorted by
later collections.

## Promo giveaways section

When migration 078 is applied, the report adds "Бонусы по акциям": the units
handed out free on the report date per product (with the promotion name), their
total and their cost. `getPromoGiveawayRows` reads report-date
`daily_stock_counts` rows with `giveaway_quantity > 0`; on an older database
the read fails and the section is omitted without blocking the report. The
cost is already inside bar cost, so no total changes.

## Bar write-offs image

When bar stock was written off or corrected on the report date, the cron sends
the report and a second image ("Списания и корректировки бара",
`buildStockAdjustmentsReportSvg`) together as one two-photo album
(`sendTelegramPhotoAlbum`, Telegram `sendMediaGroup`, caption on the first
photo): tiles for недостача, просрочка and
корректировка, then each product with its reason, note, units and value at
cost. Days with neither send nothing extra, and the main report image no longer
carries the write-off card (the caption and text fallback keep their totals).
`getStockWriteOffRows` reads report-date `daily_stock_counts` rows with a
non-zero adjustment; `summarizeStockWriteOffsForReport` keeps shortage/expired
and `summarizeStockCorrectionsForReport` keeps `correction` reasons, so older
free-text adjustments are not listed. The album is the report's one delivery: the ledger records it as `photo` with
`photoCount` (2 or 3), and retries resend the whole album. When the morning
Google review run left an "AI bot" image waiting (migration 173, see
`google-business-profile.md`), it is the album's last photo, so a day can
send the report and that image as an album even without write-offs. Only when the report image
itself falls back to text is the write-offs image sent after it, once and
best-effort (failure logged as `telegram_report_write_offs_image_failed`). The
result reports `writeOffsImageSent`.

When the owner charged some of the report date's shortages to employees as a
debt (migration 215), the write-offs gain one line, `👤 На сотрудников: X UZS
(<имена>)`: in the album caption under `🗑 Списания бара`, in the write-offs
image's caption and text fallback, and as "НА СОТРУДНИКОВ · X UZS" at the foot
of the image's write-offs card. Since 228 it ends with what came off bar cost:
`, вычтено из себестоимости` when the whole charge did, `, из себестоимости
вычтено Y UZS` when only the write-off cost Y did (a charge at sale price),
nothing when nothing did. X is each live charge's money spread over its lines by
value, the date's part summed (as Write-offs shows it). The cron runs with the
service client, and `get_stock_shortage_charges` answers only a signed-in
owner, so `fetchShortageChargesOfDay` reads the charge tables directly, each
read filtered by the club. Nothing charged, a database before 215 or a failed
read leaves the line out; the report is never held or failed by it.

Since migration 228 a charge comes off bar cost of the write-off's day (the
saved `charge_credit`, capped at the write-off cost; `bar_cost` is stored net
of it). The text report says so under `📉 Себестоимость бара` with
`👤 Возмещено сотрудниками: −X UZS` (the day's credit) and under `🍫 Прибыль
бара за месяц` with `👤 Возмещено сотрудниками: +X UZS (снижена
себестоимость)` (the month's), each only above 0, and the day image's bar card has a
"Возмещено сотрудниками" row under "Себестоимость". The shortage part of debt
repaid from salary is a salary cost in profit with no cash: the month's total,
both sides, is `↩️ Удержано из зарплаты за недостачи: Y UZS (без наличных)`
right under `👥 Зарплаты за месяц` (on the ЗАРПЛАТЫ tile: "за недостачи Y"),
only above 0. It never changes the month's money by method. Reports sent
before 228 are not resent.

Corrections send no instant group notice when saved
(`shouldNotifyStockAdjustment`; `/api/stock-write-offs` also skips them); they
appear only in this album. Write-offs still send their instant notice.

## Where the reads are

Every read of the report is `loadDailyFinanceReportReads` in
`src/lib/usecases/telegramReport.ts`, over the repositories, on the service
client and filtered by the target's club. `get_money_report_snapshot` answers
only a signed-in owner, so the five ledgers of the report's window are read
from their tables (`fetchReportWindowLedgers` in
`src/lib/repositories/periodLedgers.ts`). A failed window ledger, club, debts,
reserve moves or money exchanges read fails the report before anything is
sent (a missing reserve function or exchanges table is tolerated); every other read is best effort
and leaves its part out with its own log line.

## Salaries of the month and the stock value

"👥 Зарплаты за месяц" (and the ЗАРПЛАТЫ tile of the month image) is the
Salaries page's paid for the month through the report date (decision D1,
14 Dec 2026): payments and advances of the shown employees, no loans, plus
debt repaid from salary, read by `loadSalaryMonthPayments` in
`src/lib/usecases/salaries.ts` over the employees and salary entries (the
service role cannot call `get_salary_profit_snapshot`, and paid does not need
it). The month's loans to employees go on their own line right under it,
`🤝 Займы сотрудникам: …` (on the tile: "займы сотрудникам …" under the
figure), only when above 0, so all the cash that left is still listed. If
the salary read fails, both lines and the tile are left out
(`salaries unavailable; omitting the salary lines` in the logs); they never
show 0 for an unread figure.

"📦 Стоимость склада" follows the Dashboard's rule (decision D3): when the
report date is in the club's running business month and is the last closed
day, the date the scheduled run reports (the report on the 10th, sent on the
11th), it is the catalog's live stock at its current cost
(`loadLiveStockValueProducts` in `src/lib/usecases/inventory.ts`: the active
products and the deactivated ones still holding stock), the Dashboard's
figure; for an earlier day (a catch-up date, `REPORT_CATCH_UP_DAYS`, or a
resend with `?date=`, which would otherwise show today's stock as that day's)
or a date in a past month (the report on the last day of a month, sent on the
1st) it is each product's latest saved closing count on or before the date, as
before. `inventoryValueOn` in `src/lib/calculations/inventoryView.ts` picks the
basis (`liveDays: 'lastClosedDay'`). If the catalog or the
club's business date cannot be read, the value stays on the saved counts
(`live stock unavailable; valuing stock on the saved counts`). The comparison
with last month is always on the counts (a past month).

## Low-stock section

The report lists active, inventory-tracked products that are out of stock or at
or below their `low_stock_threshold` (default 5, via `listLowStockProducts` in
`src/lib/calculations/stock.ts`). It uses live `products.current_stock` at send
time, not the report date's saved closing counts, so a recovery run for an old
date shows today's stock. The section appears only when at least one product
qualifies; the caption does not count them (the image lists them). If the
products read fails, the section is omitted and the finance report is still sent.

## Caption: where the money is

The album caption carries no title or date (the image has both). It opens with
the three places of Reports' "Where the money is" and their total, at the end of
the report date: `👛 У администратора` (each method's money left this month
less what collected money holds, `moneyStillHeldByMethod` through
`buildMoneyWhereabouts`, the same function as Reports' "With the admin" card), `💼 Собрано` (collected money still held,
`get_collected_money_moves` from the 1st), `🏦 В резерве` (the reserve's sums,
plus its USD account's dollars when there are any) and `💰 Всего денег` (the
three in sums; the dollars stay apart, never converted). The reserve is read
from its ledgers (`loadReserve` in `src/lib/usecases/reserve.ts`, its figure at the
report date, as the Dashboard counts it) because
`get_owner_reserve_balances` answers only a signed-in owner and the cron runs
under the service role. Migration `186_collected_money_moves_service_role.sql`
grants `get_collected_money_moves` to the service role explicitly. The reserve
is read by `loadReserve` (the repository's `fetchReserveLedgers`), as every
surface reads it since decision D5: a failed dollar-expense or purchase read is
not shrugged off, since it would overstate the reserve. If any of it cannot be read, or the database has
no reserve (136), the four lines are left out and the report is still sent. The flags (internet, promo bonuses,
write-offs, corrections, money checks) follow unchanged.

The month image ("ИТОГИ МЕСЯЦА") opens with the same four figures as a card,
"ГДЕ ДЕНЬГИ" (`moneyWhereaboutsSection`): У АДМИНИСТРАТОРА, СОБРАНО,
В РЕЗЕРВЕ (the dollars as `+ $N` under it) and ВСЕГО ДЕНЕГ, with a line under
them for the month's collected money: Собрано, Потрачено, В резерв and
Осталось (`collectedMoney`, the Game Club totals of `summarizeCollectedMoney`
over the same moves; collected − spent − moved to reserve is the СОБРАНО
figure). No extra database read. When the four caption lines are left out the
card is too, and the month image is exactly as it was without it.

## "Оплаты за день" (payments of the day) section

The day image has a card under the Club / Bar breakdown, above "Стоит
проверить", with one tile per payment method for the report date's Game Club
money, counted as Reports counts a day (decision D2, 14 Dec 2026): one
function, `calculateGameClubDayByPaymentMethod` in
`src/lib/calculations/dashboardMetrics.ts`, gives Reports' day rows, this
section and the owner bot's day message. The day's cash-entry takings plus
debt payments received that day in, the day's Game Club expenses out
(bar-paid, reserve-paid and collected-money-paid ones excluded: the tile is
the till's own money), that day's money exchanges (cash sent into dollars
that day is not in the till), and in − out ± exchanges as the big figure,
with each method's share of the day's takings. On a day with an exchange
every tile gets an "обмен" row and the heading reads "итог = приход - расход ±
обмен"; the text line ends with `, обмен −360 000 UZS` for that method. Reserve
deposits and returns are not part of a day (Reports shows them on the period's
method cards). Bar sales have no payment method, so the bar is not in it.

It shows the club's `enabled_payment_methods` plus any other method that moved
money that day (an exchange counts), and PlayStation only when it moved money. If the club's
methods cannot be read, every method is shown. A day where no method moved
money has no card, and the image is laid out exactly as before. The text
fallback lists the same figures; the caption is unchanged.

## "Стоит проверить" (worth checking) block

The report adds a short "🔎 Стоит проверить" block (text, caption count and a
card on the day image, above low stock) when the money checks from
`src/lib/calculations/moneyChecks.ts` find something dated the report date:

- a duplicate expense that day (same category, amount, side and method;
  salaries, shortages and reserve-paid expenses are exempt), and
- a low day: game-club income or bar sales under 60% of the same weekday over
  the previous eight weeks (at least four samples).

At most three lines, danger first. Category spikes and repeated shortages are
month-level and are not shown (shortages have their own owners-only notice).
No checks means no block, and the day image is laid out exactly as before.

A low day is only judged once the day is closed and has a daily-cash entry:
the day must be before the club's current business date when the report is
built (`getReportMoneyChecks`). The scheduled run always reports a closed
day; a dry run or forced resend for a day still in progress shows duplicates
only. A day whose entries are still partial when the cron runs is judged on
what the report itself shows.

Daily cash and stock counts are read from eight weeks before the report date
(or the comparison window, whichever is earlier) in the same single read; the
rest of the report still uses the comparison window. If the club's business
day cannot be read or the checks throw, the block is omitted
(`money checks unavailable` / `business day unavailable` in the logs) and the
report is sent as usual.

## Internet payment reminder

Owners set each club's internet payment day (1-31, or none) in Settings; it is
stored in `clubs.internet_payment_day` (migration 087). The report sent on the
calendar day before that date (Tashkent time, regardless of business-day start)
adds `🌐 Завтра оплата интернета` to the caption and the text report. A day past
the end of a short month falls on its last day, so day 31 reminds on the 29th
of a 30-day month. The reminder keys off the send time, so a recovery or
forced resend on another day does not carry it. If the column is missing or
unreadable, the reminder is omitted and the report is still sent.

## Activity notices

Changes investors should hear about that have no notice of their own (new and
edited products, stock count corrections, promotions, team access,
club settings, planned expenses, owner withdrawals and profit carryovers, stock
purchases, new debts and debt payments, a removed collection, collected money
moved to the reserve, and the removal or later salary recovery of a cash
shortage) are announced one message per change:

```text
database trigger -> entry_audit_logs row, notice_pending = true (183)
  -> announceActivity(clubId) after the page's save -> POST /api/activity (any member)
     or deliverActivityNotices() in a server route's after() (/api/mcp after a purchase)
  -> claim_activity_notices (service role; each row once, oldest first)
  -> names (profiles, products, employees, debts, shortages)
  -> src/lib/telegram/activityNotification.ts -> sendTelegramMessage
     (a bar delivery of several products: barDeliveryImage.ts -> sendTelegramPhoto)
```

- Capture is in the database, so the message reports what was saved, whichever
  page or route saved it. Rows of one record by one person in the same claim
  become one "Поле: было → стало" message, showing only the fields those rows
  changed.
- Cash shortage messages go to the owners' group (`TELEGRAM_*_OWNER_CHAT_ID`)
  and are dropped when it is not set; everything else goes to the club group.
- A stock count correction set, changed or removed (`✏️ Изменён остаток бара`
  with `Корректировка: было → стало`, and `Остаток` when the count moved) is
  announced. A plain re-count, sold or not, is not (the owner's call, 6 and 8
  December 2026): admins re-save the open day after each sale. Missing units
  are a write-off (Write-off → Shortage), which has its own notice and shows on
  Bar → Write-offs.
- Not announced again here: a bar write-off alone (`/api/stock-write-offs`), a
  purchase moving stock or cost (the purchase notice, which names a new sale
  price), the evening's first count over a write-off saved earlier that day,
  salary employee details and job titles (`/api/salaries`), a salary payment
  method correction (`PATCH /api/expenses`), and a recovery saved together with
  its shortage (the shortage notice).
- Sending stops at the first failure. The unsent claimed rows, and the failed
  one when Telegram certainly did not take it (rate limit, server error, no time
  left), go back to pending (`release_activity_notices`). A message whose fate
  is unknown is logged (`[telegram/activity] notice failed`) and never resent.
- A bar delivery saved as one (`record_stock_purchases`, 258: purchases with the
  same time, author, day and source) is one image in the daily report's style with
  every product, up to 40, and a caption; one purchase alone keeps its text. The
  claim hands its rows out together, past the round's limit, along with the count
  changes they made on an already counted open day, which have no notice. When the image cannot
  be drawn, or Telegram refuses it as an image, one text lists every product
  instead; after any other failure the rules above hold, so it is never told twice.
  The routes that send it, `/api/activity` and `/api/mcp`, carry the fonts and
  libvips in `vercel.json` as the report's routes do.
- A page call sends one round of up to 10 notices, every send finished within
  45 s of the request (the route's `maxDuration` is 60 s); the rest waits. One
  "withdraw all" (142) of several methods and the bar is one message.
- Safety net: at the end of every scheduled or forced run (hourly, after any
  report it sends, and also when every report is held or already sent), the
  cron unmarks all clubs' pending rows older than 3 days
  (`expire_activity_notices`, also for clubs with no group), then sends one
  round of up to 10 per configured club, every send bounded by the run's
  deadline. The rest waits for the next page call or the next hourly run.
- Without a bot token or any group for the club nothing is claimed. Nothing
  before migration 183 is announced.

## Rendering behavior

The route statically imports the Sharp renderer so Vercel traces the native
dependency. `vercel.json` includes Linux libvips and the Noto Sans TTF assets.
The font setup is evaluated before Sharp and creates a private fontconfig file,
so Russian labels do not rely on host-installed fonts.

If image generation fails before dispatch, the route logs the rendering error
and sends the same finance report as Telegram text, truncated at a line break to
Telegram's 4096-character limit if necessary. Once dispatch begins, a
transport problem follows delivery-ledger recovery rules; it does not switch
format and risk a duplicate. The one exception is Telegram refusing the image
itself (`400 IMAGE_PROCESS_FAILED` or `PHOTO_INVALID_DIMENSIONS`,
`isTelegramImageRejection`): that rejection posts nothing, so the route tries
the photo (or album) once more and then sends the same report as text in the
same run, logging `telegram_report_image_rejected`. Before this, such a
rejection failed the day with no report (22 Nov 2026, both Pixel clubs).

Generate a local PNG preview from a real club/date without sending Telegram:

```bash
npx tsx scripts/generate-daily-finance-preview.ts 2026-08-27
```

## Delivery safety model

Migration 037 provides a service-only delivery ledger. Scheduled delivery is
unique by business date, target, and the fixed `scheduled` delivery key.
Intentional resends use `force:<uuid>`.

The route durably marks dispatch before contacting Telegram. A timeout, network
failure, malformed success response, or interrupted post-send finalization has
an unknown outcome. It is quarantined as `manual_review`; automatic recovery
must not resend it. A text message waits up to 8 seconds for Telegram. A
photo or album upload waits at least 15 seconds (`TELEGRAM_UPLOAD_TIMEOUT_MS`)
and, inside a run, until the run's deadline: at 08:00 on 18 and 19 Dec 2026
both clubs' four-photo albums passed 8 and then 15 seconds, both rows went to
`manual_review`, Square's album arrived anyway and Algoritm's group got no
report until a forced resend.

One exception (the owner's call, 24 Dec 2026, after Telegram did not answer
either club's 08:00 album on 8 mornings from 30 Nov to 23 Dec, once for 37
seconds): when Telegram never answers a scheduled report's upload (a timeout
or a dropped connection) on the delivery's first claim, the row is recorded
as a retryable `failed` instead, and the next hourly run sends it again
(`shouldRetryUnansweredUpload`). A rare duplicate is accepted over a missing
report: on 19 Dec Square's unanswered album did arrive. A second unanswered
upload, a forced resend and a garbled success reply still go to
`manual_review`, and rows already in `manual_review` are never retried.

For `manual_review`:

1. Inspect the delivery row and structured error.
2. Check the target Telegram group for the expected report.
3. If the message exists, do not resend; reconcile the operational state.
4. If it is confirmed missing, perform one intentional forced resend.

If a claim request errors and its retry then reports the delivery as
`in_progress`, the first claim may have committed with its response lost. The
route returns a failure (HTTP 500, `stage: claim`) and logs
`telegram_report_delivery_claim_ambiguous`; nothing is sent, and a later
recovery run can reclaim the row once its lease expires.

Each invocation keeps 15 seconds of its 60-second `maxDuration` for ledger
finalization. Build, claim, and Telegram retries stop before that point; an
in-process Telegram retry waits at most 3 seconds. A send that does not fit is
recorded as a retryable failure (with `retry_after` when Telegram supplied one)
for a later recovery run.

Telegram message deletion is not treated as a delivery-state change.

## Dry runs and intentional resends

Use the protected endpoint with `dryRun=1` to build results without Telegram
delivery. Dry runs cannot be combined with forced delivery.

`date` must be a real `YYYY-MM-DD` calendar date. A scheduled (non-forced,
non-dry-run) request with an explicit `date` must name a day strictly before
the target club's current business date; otherwise it returns HTTP 400 without
claiming the once-per-day `scheduled` slot, which a partial report would
otherwise burn. Use `dryRun=1` to preview an open day. Such a request is also
held as `waiting_day_close` while that date has no daily cash entry, and it
never catches up other dates.

Dry runs and forced resends never check whether the day is closed: a dry run
previews whatever is saved, and a forced resend sends it as it is.

An intentional resend must specify exactly one date, one target, `force=1`, and
a caller-generated UUID:

```text
/api/cron/daily-finance-report?date=2026-08-26&target=pixel&force=1&requestId=40c05af5-5a59-45ae-a891-19a18228a721
```

Reuse the same `requestId` when retrying the same intended resend; it returns
the stored delivery rather than sending again. Generate a new UUID only when a
new Telegram message is explicitly intended.

A forced resend carries only the "AI bot" image of its own report: the club's
digest dated the Tashkent day of that report's scheduled run
(`dailyReportRunDateIso`: the business date + 1, or + 2 for a club whose day
starts after 08:00; `loadReviewDigestPhotoForReport`). If that
digest is still waiting, it is sent and completed as the scheduled send would;
if it was already sent, it rides in the album again and its row moves to the
new message (`recordReviewDigestResend`), never waiting again, and a failed
resend of it is only logged. A waiting digest of any other date is left for
its own report. Dry runs attach nothing.

## Verification

Relevant coverage includes:

- `src/lib/telegram/dailyFinanceReport.test.ts`
- `src/lib/telegram/dailyFinanceReportImage.test.ts`
- `src/lib/telegram/sendDailyFinanceReport.test.ts`
- `src/lib/telegram/reportDelivery.test.ts`
- `src/lib/telegram/reportDeliveryMigration.test.ts`
- `src/lib/telegram/dailyFinanceReportDeployment.test.ts`
- `src/lib/telegram/reportRecoveryCron.test.ts`
- `src/app/api/cron/daily-finance-report/route.test.ts`
- `src/lib/usecases/telegramReport.golden.test.ts` (every read of the report, its order, its log lines and the report input, against the code before the reads moved into `usecases/telegramReport.ts`)
- `src/lib/usecases/agreement.test.ts` (the report's figures against the pages, on one seeded club)

Run the full quality checks after transport, ledger, deployment, font, route, or
financial-report changes.

