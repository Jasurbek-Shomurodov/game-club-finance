# Telegram report and bots: requirements

| | |
|---|---|
| Routes | `GET /api/cron/daily-finance-report` (`?date=YYYY-MM-DD`, `?target=pixel, main or bunker`, `?dryRun=1`, `?force=1&requestId=<uuid>`), recovery aliases `/api/cron/daily-finance-report-retry-1` and `-retry-2`, `POST /api/telegram/owner-bot` (owner bot webhook), `POST /api/activity` (activity notices) |
| Area and nav | Bot; no admin page. Settings → Telegram links the owner bot (see `settings.md`) |
| Who | Cron: Supabase Cron with `Authorization: Bearer <CRON_SECRET>`. Club group: everyone in the club's Telegram group. Owner bot: owners of active clubs who linked their Telegram, in private chats only |
| Code | `src/app/api/cron/daily-finance-report*/route.ts`; `src/app/api/telegram/owner-bot/route.ts`; `src/lib/telegram/*` (`dailyFinanceReport`, `dailyFinanceReportImage`, `sendDailyFinanceReport`, `reportDelivery`, `clubChat`, `activityDelivery`, `activityNotification`, `*Notification`, `editTelegramMessage`, `reportFontConfig`); `src/lib/telegram/ownerBot/*`; `src/lib/cronAuth.ts`; `src/lib/calculations/{dashboardMetrics,stock,moneyChecks,collectedMoney,sankeyDrill,analysisSeries}.ts` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Every morning tells each club's group how yesterday's business day went and
where the money is, flags what needs a look, and lets each owner mark in a
private chat what happened to the day's money.

## Requirements

### Schedule, targets and auth

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R01 | Supabase Cron calls the endpoint daily at 03:00 UTC = 08:00 Asia/Tashkent without a date (migrations 041, 073, 110); the retry routes are manual recovery aliases of the same handler and ledger, not schedules | `api/cron/daily-finance-report*/route.ts` | `src/lib/telegram/reportRecoveryCron.test.ts`, `src/lib/telegram/dailyFinanceReportDeployment.test.ts` |
| TG-R02 | Without a date each target reports its club's last closed business day: the day before `serverTodayIso(now, business_day_start_hour)` (`previousClubBusinessDateIso`); a club whose day starts after 08:00 gets the day before yesterday | `sendDailyFinanceReport.ts`, `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R03 | Targets come from env pairs `TELEGRAM_<PIXEL, MAIN or BUNKER>_CHAT_ID` + `_CLUB_ID` (PIXEL = Square, MAIN = Algoritm, BUNKER = Bunker); `?target=` picks one; an unknown or unconfigured target is HTTP 400; no targets at all is an error | `route.ts`, `clubChat.ts` | `src/lib/telegram/clubChat.test.ts`, `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R04 | `CRON_SECRET` missing, under 16 characters or not header-safe answers 500 before any work; a wrong or missing bearer answers 401 (constant-time compare); nothing is sent | `lib/cronAuth.ts`, `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts`, `qa: TG-002` |
| TG-R05 | `date` must be a real calendar date (400 otherwise); a scheduled (not forced, not dry) run with an explicit date must name a day before the club's current business date, else 400 without claiming the slot | `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R06 | A target whose business day cannot be read fails closed (no send) while other targets continue | `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |

### Delivery, retries and idempotency

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R07 | Delivery ledger (migration 037): one scheduled delivery per business date and target (`scheduled` key); a delivered date is skipped as `already_sent` by later and retry runs | `reportDelivery.ts`, `route.ts` | `src/lib/telegram/reportDelivery.test.ts`, `qa: TG-003` |
| TG-R08 | Claim retries 3 times (250 ms); a claim that errors and then sees `in_progress` is treated as ambiguous: HTTP 500, `stage: claim`, nothing sent, lease (300 s) lets a later run reclaim | `route.ts`, `reportDelivery.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R09 | Dispatch is marked durably before Telegram is contacted; a timeout, network failure, malformed success or failed finalization is quarantined as `manual_review` and never resent automatically | `route.ts`, `reportDelivery.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R10 | Each run keeps 15 s of its 60 s `maxDuration` for finalization; in-process Telegram retries wait at most 3 s; a send that does not fit or a rate limit is a retryable failure with `retry_after`, not reclaimed before it | `route.ts`, `sendDailyFinanceReport.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R11 | `dryRun=1` builds every target's report and returns caption, sizes and file names without Telegram, ledger, owner-bot or activity sends; cannot be combined with `force` | `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R12 | Intentional resend needs exactly one `date`, one `target`, `force=1` and a UUID `requestId` (`force:<uuid>` key); reusing the same id returns the stored delivery instead of sending again | `reportDelivery.ts` (`resolveDeliveryKey`), `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R13 | A failing migration or read before dispatch returns 500 and sends nothing; a later run can catch the same date up | `route.ts` | `src/lib/telegram/reportDeliveryMigration.test.ts` |
| TG-R14 | Telegram message deletion does not change delivery state | `reportDelivery.ts` | gap |

### Format and transport

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R15 | Delivery is images: the day image, the month image, the forecast image (when there is one), the bar write-offs and corrections image (only on days with them) and the waiting "AI bot" review digest image; two or more go as one album (`sendMediaGroup`) with the caption on the first photo, one goes as a photo with the caption | `route.ts`, `sendDailyFinanceReport.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R16 | Images are SVG (1600 px wide) rendered to PNG with Sharp and bundled Noto Sans fonts (private fontconfig), so Cyrillic never depends on host fonts | `dailyFinanceReportImage.ts`, `reportFontConfig.ts`, `vercel.json` | `src/lib/telegram/dailyFinanceReportImage.test.ts`, `src/lib/telegram/dailyFinanceReportDeployment.test.ts` |
| TG-R17 | When rendering fails before dispatch the same report goes as text (`formatRussianDailyFinanceReport`), cut at a line break to 4096 characters; captions are limited to 1024 | `sendDailyFinanceReport.ts` (`truncateTelegramText`) | `src/app/api/cron/daily-finance-report/route.test.ts`, `src/lib/telegram/sendDailyFinanceReport.test.ts` |
| TG-R18 | Telegram rejecting the image (`IMAGE_PROCESS_FAILED`, `PHOTO_INVALID_DIMENSIONS`) is retried once, then sent as text in the same run; other client errors do not switch format | `route.ts` (`isTelegramImageRejection`) | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R19 | After a text fallback the write-offs image (and a waiting AI bot image) is sent separately once, best effort; failure is only logged | `route.ts` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R20 | All report text is Russian; every line starts with an emoji; money is `formatCurrency` (space thousand separators, whole sums) + ` UZS`; reserve dollars are added as `+ $N` (`formatDollars`) and never converted; dates are `formatDateOnly(..., 'ru')` | `dailyFinanceReport.ts` | `src/lib/telegram/dailyFinanceReport.test.ts`, `qa: TG-004` |

### Report content (text form, line by line; the images carry the same figures)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R21 | Header: `📊 Ежедневный финансовый отчёт`, club name, `Рабочий день: <date>` (image header "ФИНАНСЫ ДНЯ · <club> · Рабочий день: <date>") | `formatRussianDailyFinanceReport`, `buildDailyFinanceReportSvg` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R22 | Club day: `🎮 Доход клуба` with `• Компьютеры`, `• Новые долги`, `• PlayStation`, each with its share in %; `🤝 Погашение долгов … (не входит в доход)`; `💸 Расходы из денег клуба` with `- <category>: <sum>` lines (largest first; "other" shows its comment); `🎮 Прибыль клуба` = income − club expenses. Figures from `calculateDashboardTotals` for the day | `dailyFinanceReport.ts` (`buildDailyFinanceReportInput`), `calculations/dashboardMetrics.ts` | `src/lib/telegram/dailyFinanceReport.test.ts`, `qa: TG-001` |
| TG-R23 | Bar day: `🍫 Продажи бара`, `📉 Себестоимость бара`, `💸 Расходы из денег бара` with category lines, `🍫 Прибыль бара` = sales − cost − bar expenses, `📦 Закупки склада` | `dailyFinanceReport.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R24 | `💳 Оплаты за день (клуб, без бара)`: per method net (приход, расход) from `calculateGameClubDayByPaymentMethod` + `selectDayPaymentMethods` (club's enabled methods plus any that moved money; PlayStation only when it moved; all when methods cannot be read); omitted when no method moved money | `dailyFinanceReport.ts`, `calculations/dashboardMetrics.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R25 | Month to date: `🗓 Доход клуба с начала месяца`, `🎮 Прибыль клуба за месяц`, `🍫 Прибыль бара за месяц`, `💰 Остаток денег клуба за месяц`, `📈 Средний дневной доход клуба за месяц` (day count from `getAverageIncomeDayCounts`, `calculateAverageDailyIncome`), `🕹 PlayStation за месяц`, `🕹 Средние продажи PlayStation в день (+N% к прошлому месяцу)`, `🍫 Средние продажи бара в день (…)`, `🧾 Остаток денег бара за месяц`; comparisons against the same span of last month (`previousComparableMonthRangeIso`) | `dailyFinanceReport.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R26 | `📦 Стоимость склада` from each product's latest count on or before the date (`calculateInventoryValueFromLatestStockCounts`, back to the start of last month); `🤝 Активные долги` as of the end of the date (`calculateOutstandingDebtsAsOf`: later debts excluded, later payments added back) | `dailyFinanceReport.ts`, `sendDailyFinanceReport.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R27 | `💵 Деньги клуба по способам оплаты (за месяц)`: Наличные, Терминал, Карта, PlayStation (when non-zero); `📈 Инвестировано за месяц`; `🏦 В резерв за месяц` (внесено, возвращено); `👤 Выведено владельцами` (when any); `👥 Зарплаты за месяц` (`summarizeMonthMoney`) | `dailyFinanceReport.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R28 | `🎁 Бонусы по акциям`: units and cost, then each product with units and promotion name (migration 078; omitted when unreadable) | `dailyFinanceReport.ts` (`summarizePromoGiveaways`) | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R29 | `🗑 Списания бара: N шт., убыток X` with `• <product> — недостача or просрочка (<note>)` lines, and `➕ Корректировки остатка бара: +N шт. (больше ожидаемого)`; in the album these are a separate image "Списания и корректировки бара" with tiles НЕДОСТАЧА, ПРОСРОЧКА, КОРРЕКТИРОВКА and caption `🗑 Списания и корректировки бара` | `dailyFinanceReport.ts`, `buildStockAdjustmentsReportSvg` | `src/lib/telegram/dailyFinanceReport.test.ts`, `src/lib/telegram/stockWriteOffNotification.test.ts` |
| TG-R30 | `🔎 Стоит проверить`: at most 3 checks dated the report day, danger first (`reportDayMoneyChecks`): duplicate expense (`🔴/🟡 Повтор расхода: <category>: <sum> (N одинаковых записей из денег клуба or бара)`) and low day (`Низкий доход клуба` / `Низкие продажи бара`, under 60% of the same weekday over 8 weeks, only for a closed day); omitted when none or unreadable | `dailyFinanceReport.ts`, `calculations/moneyChecks.ts`, `sendDailyFinanceReport.ts` (`getReportMoneyChecks`) | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R31 | `⚠️ Заканчивается на складе (N)`: active tracked products out of stock (`нет в наличии`) or at or under the threshold (`<n> шт. (порог <t>)`, default 5) from live stock at send time (`listLowStockProducts`); omitted when none or unreadable | `dailyFinanceReport.ts`, `calculations/stock.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R32 | `🌐 Завтра оплата интернета (<date>)` only in the report sent the calendar day before the club's `internet_payment_day` (Tashkent; a day past month end falls on its last day); not on resends on other days | `dailyFinanceReport.ts` (`internetPaymentDueDate`) | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R33 | Caption (no title or date): `👛 У администратора` (`moneyStillHeldByMethod` via `summarizeMoneyWhereabouts`), `💼 Собрано`, `🏦 В резерве` (sums + dollars), `💰 Всего денег`, all at the end of the report date, read strictly; then `📈 Инвестировано за месяц`, internet reminder, `🎁 Бонусы по акциям: N шт.`, `🗑 Списания бара: X`, `➕ Корректировки остатка: +N шт.`, `🔎 Стоит проверить: N`, and the AI bot line when its image rides along. The four money lines are dropped if any part cannot be read | `formatRussianDailyFinanceReportCaption`, `calculations/collectedMoney.ts` | `src/lib/telegram/dailyFinanceReport.test.ts` |
| TG-R34 | Month image: month money tiles (НАЛИЧНЫЕ, ТЕРМИНАЛ, КАРТА, ИНВЕСТИРОВАНО, В РЕЗЕРВ, ВЫВЕДЕНО ВЛАДЕЛЬЦАМИ, ЗАРПЛАТЫ), money-flow diagrams "КУДА УХОДЯТ ДЕНЬГИ КЛУБА / БАРА" (`buildDrillSankey`), daily income trend, PlayStation section, and ИТОГИ МЕСЯЦА KPIs (остаток клуба, средний доход/день, доход бара, стоимость склада, активные долги, each vs last month) | `buildMonthlyFinanceReportSvg` | `src/lib/telegram/dailyFinanceReportImage.test.ts` |
| TG-R35 | Forecast image "ПРОГНОЗ МЕСЯЦА": club income, bar sales and (when any) PlayStation from the month start with projected month end (`buildMonthForecast`) | `buildForecastReportSvg`, `calculations/analysisSeries.ts` | `src/lib/telegram/dailyFinanceReportImage.test.ts` |
| TG-R36 | Every read of the report is filtered by the target's `club_id` through the service client; figures must equal the dashboard and Reports for that date | `sendDailyFinanceReport.ts` | `qa: TG-001` |

### Follow-ups of a report run

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R37 | Waiting AI bot review digest (from the 07:50 review cron) rides as the album's last photo and is marked sent; a forced resend carries only its own dated digest (business date + 1, or + 2 for late-start clubs) and moves it to the new message; a failed digest load never blocks the report | `route.ts`, `googleBusiness/reviewDigest*` | `src/app/api/cron/daily-finance-report/route.test.ts` |
| TG-R38 | After each report: pending activity notices older than 3 days are expired, then one round of up to 10 per club is sent within the run's deadline; a dry run sends none; notice failures never change the report result | `route.ts`, `activityDelivery.ts` | `src/app/api/cron/daily-finance-report/route.test.ts`, `src/lib/telegram/activityDelivery.test.ts` |
| TG-R39 | After a scheduled report for the last closed day is delivered (or found already sent), each linked owner of the club gets the owner-bot morning message once per club, date and owner (claim, finish, release on a definite failure); never for forced resends, dry runs, older dates or a failed report; never fails the report; result lists `ownerBotMessages` | `route.ts`, `ownerBot/morning.ts` | `src/app/api/cron/daily-finance-report/route.test.ts`, `src/lib/telegram/ownerBot/morning.test.ts` |

### Instant club-group notices

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R40 | Saves through the server routes post to the club group: expenses, daily cash, exchanges, collections, salaries, reserve moves, write-offs (corrections send nothing), with formatted amounts, category and note | `expenseNotification.ts`, `salaryNotification.ts`, `exchangeNotification.ts`, `reserveNotification.ts`, `stockWriteOffNotification.ts` | `src/lib/telegram/expenseNotification.test.ts`, `src/lib/telegram/salaryNotification.test.ts`, `src/lib/telegram/exchangeNotification.test.ts`, `src/lib/telegram/reserveNotification.test.ts`, `src/lib/telegram/stockWriteOffNotification.test.ts`, `qa: TG-004` |
| TG-R41 | Corrections post `✏️ Изменён…` with each changed field `old → new` | `entryChangeNotification.ts` | `src/lib/telegram/entryChangeNotification.test.ts` |
| TG-R42 | Cash-shortage notices go only to `TELEGRAM_<TARGET>_OWNER_CHAT_ID` (dropped when unset, never the club group); bonuses and fines go to the staff group when set, naming the branch | `clubChat.ts`, `cashShortageNotification.ts`, `salaryNotification.ts` | `src/lib/telegram/clubChat.test.ts`, `src/lib/telegram/cashShortageNotification.test.ts` |
| TG-R43 | Activity notices from the audit log (migration 183): one message per change, same-record rows merged as `Поле: было → стало`, claimed once, released on a certain failure, never resent when the fate is unknown | `activityDelivery.ts`, `activityNotification.ts` | `src/lib/telegram/activityDelivery.test.ts`, `src/lib/telegram/activityNotification.test.ts` |

### Owner money bot

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TG-R44 | Webhook: 503 when the secret, bot token or service env is missing or malformed; 401 when `X-Telegram-Bot-Api-Secret-Token` does not match (constant time); 200 for every other update, including ignored and failed ones | `api/telegram/owner-bot/route.ts`, `ownerBot/webhookAuth.ts` | `src/app/api/telegram/owner-bot/route.test.ts`, `src/lib/telegram/ownerBot/webhookAuth.test.ts` |
| TG-R45 | Only private chats with a person are answered; groups, channels, bots and edited messages are ignored; a button press not from the presser's own chat gets `🚫 Нет доступа.` | `ownerBot/update.ts`, `callbacks.ts` | `src/lib/telegram/ownerBot/update.test.ts`, `src/lib/telegram/ownerBot/callbacks.test.ts` |
| TG-R46 | Commands (Russian, emoji at line start, money as `1 200 000 сум`): `/start` (greeting or how to link; `/start <code>` links), `/link <code>`, `/clubs`, `/today`, anything else gets the command list; unlinked accounts are told to link in Settings → Telegram | `ownerBot/commands.ts`, `texts.ts` | `src/lib/telegram/ownerBot/commands.test.ts`, `src/lib/telegram/ownerBot/texts.test.ts` |
| TG-R47 | `/link` redeems a one-time Settings code (8 characters, 15 min) via `owner_bot_redeem_link_code_limited`; answers linked, unknown, used, expired, not an owner, linked to another user, or too many wrong codes (5 per account per 15 min, kept in the database) | `ownerBot/accounts.ts`, `commands.ts` | `src/lib/telegram/ownerBot/accounts.test.ts`, `e2e: SET-009` |
| TG-R48 | `/today`: one message per owned active club for its last closed business day: a line per Game Club method (till now, the day's figure when different, state `⏳ не отмечено` / `👌 в кассе ничего нет` / `✅ забрал` / `🏦 в резерве`), the bar line (`🍺 Бар (продажи)` with `⏳`, `🏦`, `👌 оставил в баре`), and `👛 Осталось у администратора`; every read filtered by that club's id | `ownerBot/day.ts`, `dayView.ts` | `src/lib/telegram/ownerBot/day.test.ts`, `src/lib/telegram/ownerBot/dayView.test.ts` |
| TG-R49 | Buttons: a method button opens `[✅ Забрал] [🏦 В резерв] / [✏️ Другая сумма] [⬅️ Назад]`; choosing asks `[✅ Да] [✖️ Нет]` before anything is saved; ✅ Да saves (`collect_money`, plus `move_collected_to_reserve` for reserve; comment `Telegram`) as the owner (`auth.uid()` set by the 192/193 wrappers) | `ownerBot/callbacks.ts`, `actions.ts`, `keyboard.ts` | `src/lib/telegram/ownerBot/callbacks.test.ts`, `src/lib/telegram/ownerBot/actions.test.ts` |
| TG-R50 | Bar: `🏦 В резерв` = `move_owner_profit_to_reserve` (source bar, capped by the month's bar profit, cap stated), `👌 Оставил в баре` only marks; `✅ Всё забрал` / `🏦 Всё в резерв` confirm a list of every open method and save all or nothing as one group | `ownerBot/callbacks.ts`, `actions.ts` | `src/lib/telegram/ownerBot/callbacks.test.ts` |
| TG-R51 | `✏️ Другая сумма` sends a ForceReply question with the maximum; the reply is matched by replied-to message and sender (valid 1 hour), parsed as a whole sum (spaces, dots, commas, optional `сум`); invalid, 0 or too large asks again with the reason | `ownerBot/handler.ts`, `amount.ts`, `outgoing.ts` | `src/lib/telegram/ownerBot/amount.test.ts`, `src/lib/telegram/ownerBot/handler.test.ts` |
| TG-R52 | `↩️ Отменить` for the presser's own mark within 10 minutes (deletes the reserve entry, then the collection); repeated or resent presses save nothing twice (`already_saved`, `↩️ Уже отменено`); buttons carry only `v1:<action>:<id>` (≤ 64 bytes) and ownership is checked on every press; line buttons last 7 days | `ownerBot/callbackData.ts`, `callbacks.ts` | `src/lib/telegram/ownerBot/callbackData.test.ts`, `src/lib/telegram/ownerBot/callbacks.test.ts` |
| TG-R53 | Refusals are alerts with the runbook's fixed texts (no access, expired button, already marked, nothing in till, no bar sales, bar reserve unavailable, till fell, reserve exceeds available, day closed, cannot undo, undo expired, generic) | `ownerBot/texts.ts`, `callbacks.ts` | `src/lib/telegram/ownerBot/texts.test.ts`, `src/lib/telegram/ownerBot/callbacks.test.ts` |
| TG-R54 | The owner bot never posts to a group; reserve deposits it makes are announced by the activity audit; tokens and Telegram ids are never logged | `ownerBot/*`, `route.ts` | `src/app/api/telegram/owner-bot/route.test.ts` |
| TG-R55 | Webhook registration (`npm run owner-bot:webhook -- set` or `-- info`) uses the production URL, the secret and `allowed_updates` message and callback_query, and never prints the token or secret | `ownerBot/webhookSetup.ts` | `src/lib/telegram/ownerBot/webhookSetup.test.ts` |

## Entry points

- Supabase Cron at 08:00 Tashkent (production schedule); recovery aliases and forced resends by an operator with `CRON_SECRET`.
- Telegram webhook for the owner bot; deep link `t.me/<bot>?start=<code>` from Settings → Telegram.
- Server routes `/api/expenses`, `/api/daily-cash`, `/api/exchanges`, `/api/collections`, `/api/salaries`, `/api/reserve`, `/api/stock-write-offs`, `/api/cash-shortages`, `/api/activity` for instant notices.
- Preview without sending: `npx tsx scripts/generate-daily-finance-preview.ts <date>` or `?dryRun=1`.

## Test coverage gaps

1. TG-R36 report equals the dashboard: an automated cross-check that builds the report input and the dashboard snapshot from the same fixture rows and compares every shared figure (today only `qa: TG-001`).
2. TG-R14 deletion does not change state: a ledger unit test documenting that no path reacts to deleted messages.
3. TG-R20 language: the report is Russian only, while `qa: TG-005` expects the club's language; decide which is right and add a test that pins it.
4. TG-R34, TG-R35 image sections: snapshot tests of the month and forecast SVGs with a fixed input.
5. TG-R02 late-start clubs: a route test with a business day starting after 08:00 reporting the day before yesterday.
