# Terminal amount from X/Z report photos

Status: slices 1 and 2 shipped (3588c687, 304e328e). Slice 3: 3a and 3b shipped (9b302e92, 0c26afa3), 3c shipped (5e2bb5c2, migration 267 switched both clubs on); the printed report ("Paper reports" below) built 1 January 2027, no migration; the fixes of the audit of 1 January 2027 (migration 272) built; closing a day without Terminal (last section, migration 275) built; 4 and 5 not started.

The owner, 31 December 2026: "Can we create a new feature in the bot where admins send the
screenshot of the x otchet or z otchet like I sent to you. And the app will pick up from that and
set the terminal price in the app similar to qr code?" Then: "Let's use existing agent integrated
which is free", "Yes" to the other choices, and "Yes go ahead" for slice 1.

## Goal and user flow

1. At the cash close the admin closes the shift on the card terminal (Z report). An X report, of
   a shift that stays open, is refused for now (see Decisions, Routine).
2. The admin photographs the report screen and sends the photo to the club's own Telegram group
   with the caption `/terminal 31.12.2026` (the business date the report belongs to; also
   accepted: `/terminal@hoggish_hisobchi_bot 31.12.2026` and `@hoggish_hisobchi_bot terminal
   31.12.2026`). Without a date the club's current business date is taken. A photo without the
   caption is ignored, so the bot never reads other pictures sent to the group.
3. The payments bot (`docs/runbooks/payments-bot.md`) reads the photo and replies in the group, in
   Russian, with the report number and the card amount it read as the reply's first line and two
   buttons, approve and deny (owner, 31 December 2026), or asks for a new photo.
4. A group admin presses approve: only then does the amount count for the day. Deny discards the
   reading and the bot asks for a new photo. The reply is edited to show who pressed what.
5. Daily Cash shows Terminal filled from the approved report, not editable by hand. QR is a
   separate matter: a club whose QR is not automatic yet (Algoritm) keeps typing QR, never
   Terminal. The admin saves the day.
6. The closing message names the report.

## Decisions (owner, 31 December 2026)

| Question | Decided |
|---|---|
| A day with no approved photo | Nobody types Terminal once a club has started, the owner included (slice 3, which replaced the first answer of 31 December 2026, that the owner may write it). Enforced in the database, not only on the page. The day is saved as missing, which counts as 0 and says so, and a later approval fills it, also once the day is closed (1 January 2027, last section); otherwise only maintenance (a migration) writes it. Both clubs are on since migration 267 |
| Where the photo goes | The club's own group (the one of `TELEGRAM_*_CHAT_ID`) |
| What the bot does there | Replies to the photo with what it read |
| Who may change an amount set from a report | Nobody by typing, the owner included: cancel the photo in the group and approve the right one, or a migration. With history |
| Routine | Z report at every cash close. The owner decided an X report is accepted too; for now it is REFUSED, a temporary safety limit to be reported to the owner (1 January 2027): a report that is not closed (X, or no closing time read) is never counted or offered for approval until a real X photo has been seen, and the bot asks to close the shift and send the photo again |
| Before the amount counts | An admin approves the bot's reading with a button; deny discards it (owner, 31 December 2026) |
| How a photo is marked | A caption that calls the bot with `terminal` and the business date (owner, 31 December 2026) |
| Reading | The assistant's own models on the free Gemini tier; a paid model only if they fail the test of slice 1 |

## What the report screens show (the terminal's own app)

- **List of Z reports**: per report its number, opened and closed clock times (no date; the date
  heading above a card is the closing date), seller, sales and returns, each split into cash
  (Наличные) and card (Безналичные). Two cards fit a photo; a third is usually cut off.
- **One report, lower part**: number, returns block (count, cash, card, total, VAT), "Всего
  получено" (cash and card together), first and last receipt numbers, full opening and closing
  date and time, and the lifetime counters "Гросс итог наличные" and "Гросс итог безналичные".
  The card sales line itself is on the upper part of this screen, not on the photo.
- The terminal number is in the header of both.
- The lifetime card counter of a report equals the previous report's counter plus its card sales
  minus card returns. Checked on 21 consecutive reports of December 2026.
- The terminal's card figure has no QR payments in it.

## Paper reports (1 January 2027)

Algoritm's terminal also prints its Z report, in Uzbek; the bot answered "no report" to the first one. It is the third layout of
the prompt (TG-R91). What was decided:

- **Terminal number**: `Terminal S/R`. The same report photographed on the screen has that number in its header, so the
  rules against counting a report twice work across both.
- **Times** are printed day first. The model copies them as printed and `read.ts` turns them around, so that it cannot swap day and month.
- **Decimals**: only `.00`. A fraction is a misread point or digit; the report is refused, as `acceptReading` already did.
- **Lifetime counters** are the last lines, by the torn edge, and are not read from paper: a wrong digit would make the next
  report's amount wrong when that one is sent as the lower part of the screen. In the code a counter is kept only together with the other one.
- **The reply** shows cash, card and total of each report (TG-R93), and a caution from 5 000 000 by card: with a faint decimal
  point every line can be read 100 times too large, and then they still add up. 30 000 000 was considered, but would miss every report under 300 000.
- **Models**: the reader asks the lite models first, then the full ones; the assistant's chat keeps its order. Two full ones did
  not finish the slip in 25 s each and a third was unavailable, while the lite ones read photos in 2 to 6 s. With 12 s a model and
  20 s for everything a lite model is always the first asked.
- **Waiting**: 👀 on the photo and "typing" while it is read (owner: "it looks like stuck"), TG-R92.
- **The column of values** (1 January 2027, after production refused the same slip three times): its values are printed about a line
  above their labels. Both lite models paired them by height: the terminal's number for the report's, card money for cash as well. Telling
  them in the prompt to pair by order changed nothing, and turning the photo does not matter (upright failed, sideways mostly worked). So the model
  copies only the column (`paper.values`), and `paper.ts` gives each value its meaning by its place and checks the sums. When there was no return
  operation, the number of equal `0.00` lines is not counted, as a model miscounts them.
  A slip that the model fills in as a screen's report is refused (`layout`, or its shape, TG-R91): paired by height, cash can stand as card
  and still add up. The shape is from the 32 samples: the list has sales and times but no total, one report's lower part has times and counters but no sales. Not seen yet: a slip with returns, and one without sales, whose receipt numbers may be blank; the second is then refused.
- **Another model looks** when one finds no usable report, up to three. Photos of one day, 40 a club, then ask each lite model at most 160 times for both clubs, of 500.
- **The cause is said** in the reply for each report that was seen (owner: "show the error why it failed"), TG-R89.
- One slip was tried, in three photos, on the two lite models. A slip of Square's terminal and a printed X report have not been seen.

## Placement

- Area: Every day. Page: Daily Cash, the Terminal field of the entry form (`docs/modules/daily-cash.md`).
  Nothing new in the navigation.
- Telegram: the payments bot's webhook, in the clubs' own groups only.
- The day's reports open from the source line under Terminal (slice 4). The 08:00 report gets
  one line for a day typed by hand (slice 4).

## Architecture

- `src/lib/calculations/terminalReports.ts`: pure. What a reading is, when it is accepted, when
  two readings agree, the card amount of a report, the counter chain, a day's amount from the
  reports new since the last close.
- `src/lib/telegram/terminalReports/`: `read.ts` (the model call, two readings that must agree),
  `prompt.ts`; later `intake.ts`, `texts.ts`, `save.ts`.
- Models: `assistantModels` of `hoggish-assistant/server` for the task `photos`, which chooses
  them from the API keys (since 75177dd7; no opt-in setting) and sends no photo to Groq. Each model gets a time limit and the next takes over. Which
  models, and in which order, is what slice 1 measures.
- Webhook (slice 2): `src/app/api/telegram/payments-bot/route.ts` gets a `photo` kind from
  `paymentsBot/update.ts` for a person's own photo in a club's own group; the file is fetched
  with the bot's token (`getFile`), never stored in the app.
- Daily Cash (slice 3): the database decides at the first save, as `set_qr_income` does.

## Data model (slices 2 and 3; all additive)

- `club_terminals (club_id, terminal_number unique, label, active)`: set by migration.
- `terminal_report_photos (club_id, chat_id, message_id unique together, telegram_user_id,
  sender_name, file_unique_id, received_at, status, model)`.
- `terminal_report_readings`: append-only, one row per report read from a photo (terminal,
  report number, kind, opened, closed, card sales, card returns, total received, both counters).
- `terminal_report_days`: which entry took how much of which report; released when the entry is
  deleted.
- `daily_cash_entries.terminal_kind` (`report`, `manual`, null before the start) and
  `clubs.terminal_reports_from date` (null = off).
- RLS: owners read; writes only by `terminal_bot_*` functions with the service role.

## A day's amount

The caption's date says which business date the photo belongs to; the bot's reply repeats it.
A date in the future, or one that the report's own opening and closing times contradict, is
answered with a question instead of being stored.

Card sales minus card returns of everything new on the club's terminals since the previous
close: a report with a new number in full, a report already partly used only for its growth (an
X report of a shift that stays open). When only the lower part of a report was photographed,
the amount is the growth of the lifetime card counter since the last known one.

## Design rules

`Field` + `CurrencyInput` disabled with a source line, as `QrIncomeField.tsx`; the source line is
tappable (`Modal`), tones from `tone.ts`; `DailyCashSkeleton` unchanged in shape; en, ru and uz
together; bot texts in Russian with an emoji at the start of each line.

## Tests

- Unit: `terminalReports.test.ts` (calculations), `read.test.ts` (a fake model: agreement,
  time limit, chain, refusals), later the update parser, the migration tests in the style of
  `qrIncomeMigration.test.ts`, the page tests and `e2e/` for Daily Cash.
- Slice 1's measurement: `npm run terminal-reports:test -- <folder>` over real photos kept
  outside the repository, against amounts read by a person.

## Module requirements

Slice 1 touches no page. Slice 3 adds CASH-R79 and following to `docs/modules/daily-cash.md`
(Terminal from reports, by hand, the source line, the owner's correction) and keeps CASH-R01 to
R78; `docs/modules/telegram-report.md` gets the by-hand line in slice 4.

## Slices

1. **Reader and its test.** The calculations, the reader, their unit tests, and the measuring
   script. No bot, database, page or copy change. Done when the free models' result on the
   December photos is known: every amount right or "not sure", none wrong.
2. **Bot intake, for checking only, both clubs** (owner, 31 December 2026: Algoritm joins now,
   not last). Tables, the `photo` update with the `/terminal <date>` caption, the reply, both
   clubs' terminals by migration, the runbook. The bot knows each club's own group by
   `TELEGRAM_*_CHAT_ID` (`ownGroupOf`), so no `/start` there; it only has to be a group admin.
   Algoritm's reports are printed slips: its prompt and samples are needed before its part is
   switched on. Daily Cash untouched.
3. **Terminal from reports.** Start date per club, the rule at first save, the field, the closing
   message, requirements, tests. On for Square by its start date, directly after slice 2 (owner, 31 December 2026: approve sets the Terminal field at once; the admin's approval is the check, so no trial week).
4. **Owner's view.** The day's reports behind Terminal, the notice for a late or differing
   report, the by-hand line in the 08:00 report.
5. **QR for Algoritm: not in this build** (owner, 31 December 2026: its QR setup comes later;
   admins keep typing QR by hand). Its QR payments are announced by SMS, not in a Telegram group, so when it comes the
   likely source is the printed QR slip ("Краткий отчет сверки итогов (QR)") read the same way.

## Slice 1 in detail

- `src/lib/calculations/terminalReports.ts` and its test:
  - `TerminalReportReading`: `terminalNumber`, `reportNumber`, `kind` (`x`, `z`), `openedAt`,
    `closedAt` (ISO local date-time when the date is on screen, else clock time only),
    `cardSales`, `cardReturns`, `cashSales`, `cashReturns`, `totalReceived`, `grossCash`,
    `grossCard`; every field null when it is not clearly on the photo.
  - `acceptReading`: a report needs a terminal number, a report number and at least one of
    card sales or the card counter; amounts whole and not negative; else a reason.
  - `sameReading`: two readings of one photo agree on every field both have, and have the same
    reports.
  - `confirmedReports`: the reports two readings agree on, with only the values both saw; null
    when they do not agree or too little is left of a report.
  - `reportCardAmount(report, previous)`: null whenever something it needs is missing or two
    figures conflict, never "total received", which can hold cash.
    - From the lines: card sales minus card returns, only when cash sales were read too. Card
      sales read alone can be the total put in the wrong place.
    - From the counter: its growth over `previous`, only when `previous` is the report number
      right before on the same terminal and is closed (not an X report, closing time read).
    - Known from both, they must agree; the same for the cash lines and the cash counter. A
      counter that fell, or returns above sales, gives null.
    - With "Всего получено" known, cash and card together must equal it. Whether the terminal
      prints it before or after returns has not been seen, so either fits. With no cash figure
      to add, the card amount must not be above it.
  - `counterChainBreaks(reports)`: where consecutive report numbers do not add up. Readings of
    one closed report are put together first; when two of them have different figures the break
    says which (`differs`) and the report is not compared with its neighbours. An X report, or
    one without a closing time, is never compared or put together with another reading of its
    number, and no report is counted on from it.
- `src/lib/telegram/terminalReports/prompt.ts`, `read.ts` and `read.test.ts`:
  `createTerminalReportReader(env, generate, timeoutMs)` returns null without a configured
  model, else `(image, mediaType, options?) => { reports, confirmed } | { unsure: reason }`, both
  with `model`, `seconds`, `usage`, `failures`, `droppedReports` and `unnumberedReports`.
  Structured output with a schema; reads twice with the same model and returns `unsure` when
  they differ; a card cut off by the photo's edge is left out by the prompt and dropped by
  `acceptReading`; the chain moves on when a model fails or runs out of time; `options.model`
  pins one model for the measurement. Never logs the photo or what it read beyond counts.
  - `confirmed`: at least two readings agreed and every report seen had a readable number. The
    app must refuse the amounts when it is false.
  - `droppedReports`: numbers of the reports seen on the photo but not in the result (cut off, or
    read differently). `unnumberedReports`: how many were seen without a readable number.
- `scripts/terminal-report-read-test.ts` and `npm run terminal-reports:test`: a folder of
  photos with `expected.json` (reports by number: amount, opened, closed, card counter; which
  reports each photo shows where known). Refuses a folder inside the repository. Per model:
  right, not sure, wrong, seconds and tokens per photo; `--model`, `--limit`, `--reads`, and a
  pause between requests for the free tier's per-minute limit. The amount is judged as
  `reportCardAmount` gives it; "total received" is not compared, as it can hold cash. Exit
  code 1 on a wrong amount or card counter.
- Free limits to respect: the library counts 20 requests a day for each full Flash model and
  for gemini-2.5-flash-lite, and 500 for gemini-3.5-flash-lite and gemini-3.1-flash-lite, so the
  whole set (32 photos, two readings) runs on those two and a sample on the others.

## Slice 2 in detail (Square first)

**What happens.** In a club's own group (`ownGroupOf(chatId)` gives the club) a person sends
their own photo (not forwarded, not edited) with the caption `/terminal [date]`,
`/terminal@hoggish_hisobchi_bot [date]` or `@hoggish_hisobchi_bot terminal [date]`. The bot
downloads the largest size of the photo with its token (`getFile`), never stores the picture,
reads it with `createTerminalReportReader` under one overall deadline of 20 s (the route's
`maxDuration` stays 30), stores what it read and replies to the photo.

- **Date.** `dd.mm.yyyy`, or the words the bot's `/payments` already knows for one day
  (`вчера`, `сегодня`) if `words.ts` gives them cheaply. No date: the club's business date
  (`todayIso` of `src/lib/utils.ts` with the club's settings). A date in the future or more
  than 35 days back gets the help line, nothing is read.
- **Which clubs.** A list of report targets in `terminalReports/config.ts`, now `['pixel']`
  (Square). Another club's own group gets "скоро" and nothing is read. Any other group, a
  payment group or a private chat: ignored as today.
- **Amount of a photo.** For each confirmed report `reportCardAmount(report, previous)`, where
  `previous` is the club's stored approved reading of report number − 1 (repository read). All
  reports of the photo need an amount, otherwise the photo is "not sure". The photo's amount is
  their sum. A report number the club already has approved from another photo is not counted
  again: the reply says so and names it. A photo with a report that is not closed is refused
  (`shift_open`). A report seen but cut off does not refuse the photo: the reply names it.
- **Reply** (Russian, an emoji first on every line, UZS with space separators, plain text):
  first line `💳 Терминал за 31.12.2026: 1 250 000 сум`, then one line per report
  `🧾 Отчёт № 164: 800 000 сум`, then `❓ Сумма верна?` with two inline buttons `✅ Верно` and
  `❌ Неверно` (callback data `tr:a:<photo id>` and `tr:d:<photo id>`, under 64 bytes).
  Not sure / no answer / unconfirmed: one message without buttons that says the report was not
  read and to send the whole screen again, sharp and without glare, with the same caption.
- **Buttons.** A `callback_query` whose data starts with `tr:`. Allowed: the person who sent the
  photo, or an administrator of that group (the check `/payments` uses, `getChatMember`).
  Anybody else gets a short `answerCallbackQuery` alert and nothing changes. A denial is one
  conditional update (`status = 'read'` → `denied`) and an approval is the database function
  `terminal_report_approve_photo`, which also checks under a lock per club that no other approved
  photo counts one of its reports, so two presses cannot both win;
  then the bot's message is edited: buttons removed, a last line `✅ Подтвердил(а): <name>` or
  `❌ Отклонено: <name>. Отправьте новое фото.` A press on a decided photo answers with what was
  decided. The chat of the callback must be the photo's chat.
- **Limits.** At most 40 photos a club a business date (counted in the table) so the free
  quota cannot be burnt; a Telegram resend of the same message (unique chat + message id) is
  answered 200 and not read twice. Nothing here is ever answered 500.
- **Webhook.** `PAYMENTS_BOT_ALLOWED_UPDATES` gains `callback_query`; after the deploy the
  webhook is set again (`npm run payments-bot:webhook -- set`, runbook).

**Data model, migration 261 (additive).**
- `terminal_report_photos`: `id uuid`, `club_id` → clubs, `chat_id bigint`, `message_id bigint`
  (unique together), `sender_telegram_user_id bigint`, `business_date date`, `status text` check
  in (`read`, `unsure`, `approved`, `denied`), `unsure_reason text null`, `card_amount bigint
  null` (≥ 0 when set), `model text null`, `reply_message_id bigint null`,
  `decided_by_telegram_user_id bigint null`, `decided_by_name text null`, `decided_at
  timestamptz null`, `created_at`. Index on (`club_id`, `business_date`).
- `terminal_report_readings`: `id`, `photo_id` → photos on delete cascade, `club_id`,
  `terminal_number text null`, `report_number int`, `kind text null`, `opened_at text null`,
  `closed_at text null`, the seven money figures `bigint null`, `card_amount bigint null`,
  `counted boolean` (false for a report already approved from another photo; only closed ones are counted). Index on
  (`club_id`, `report_number`).
- RLS on both: select for the club's owner as `monitored_payments_owner_read` (migration 238)
  does it; no insert, update or delete policy: only the service client writes.
- Photos of the lower part of one report get no amount in this slice (its amount needs the
  counter of an approved report before it, which list photos do not carry): the reply asks for
  the list of Z reports. Slice 3 decides whether counters are chained.

**Code.**
- `paymentsBot/update.ts`: two new kinds, `terminalPhoto` (chat, message id, sender id and
  name, `fileId` of the largest `photo` size, caption words) and `terminalDecision` (callback
  id, chat, message id, presser id and name, approve or deny, photo id). Everything else it
  returns today is unchanged, and so are the tests of today's behaviour.
- `terminalReports/intake.ts` (orchestration), `texts.ts` (Russian texts), `config.ts`,
  `telegramFile.ts` (getFile and download, size limit 10 MB, the token never in a log or an
  error), `save.ts` (writes, listed in `architecture.guard.test.ts`), and
  `src/lib/repositories/terminalReports.ts` (reads: the photo by id, the day's count, the
  approved reading of a report number).
- `route.ts` calls the intake for the two kinds, before the payment-group branch.
- Docs in the same commit: `docs/runbooks/payments-bot.md` (the command, the buttons, the
  webhook step), `docs/agents/database.md` (the two tables). No page changes, so no module file
  and no locale change; the bot's texts are Russian only.
- Tests: update parsing (photo with each caption form, without caption, forwarded, edited,
  private chat, callback data forms), date parsing, intake with a fake reader, Telegram and
  database (right amount, not sure, already counted report, limit, resend, other club, who may
  press, double press), texts.

## Risks and open questions

- No Gemini model has read these photos yet: slice 1 answers it.
- Google may use free-tier content and can change the tier; the owner accepted this.
- An X report from Square's terminal and any report from Algoritm's have not been seen. Until a
  real X photo has been seen, X reports are refused (`shift_open`): approved in the middle of a
  shift, one would keep the closed report of the same number from being counted. Accepting them
  needs the growth rule of "A day's amount". A club that keeps the shift open at the cash close
  has no terminal amount from the bot until then.
- Algoritm's reports look different (seen in a screenshot, 31 December 2026): printed paper slips, not a screen, with card and QR on separate slips (one titled "Краткий отчет сверки итогов (QR)"). The Z report is read since 1 January 2027 (see "Paper reports"); the QR slip (slice 5) still needs its own prompt and samples.
- Open from the review of the paper reports (1 January 2027; the misread terminal number and the slip without a readable title are solved, see "Fixes after the audit"):
  the free key has no gemini-2.5-flash-lite and no gemini-2.5-flash any more (404), so the third model is a full one, untried on paper. Two
  neighbouring values of a slip copied in each other's place, cash and card, would still add up: only the two readings and the person who compares the reply's cash and card stand against that.
- A photo of a screen is not proof of a payment: the bank statement stays the final check.

## Slice 3 in detail (nobody types Terminal)

Owner, 31 December 2026: once Terminal is enabled for a club, nobody types it in Daily Cash, the
owner included ("disabled state always", like the automatic QR). Tapping approve in the bot sets
the Terminal of that business date. A missing Terminal never passes silently as 0. QR is not
changed by this slice (Square's is automatic already; Algoritm's stays typed).

### Schema facts (verified in code by the design pass)

- `terminal_income numeric not null default 0` (002); `daily_cash_entries_amounts_check` >= 0 (221).
- BEFORE triggers fire in name order: `forget_payment_count`, `keep_daily_cash_entry_origin`,
  `lock_collected_day`, `prevent_future_daily_cash_entry`, `set_qr_income`. A new
  `set_terminal_income` runs last.
- AFTER triggers: `daily_cash_never_negative`, `queue_payment_day_message_insert/update`,
  `record_entry_audit`, `use_payment_day_count_*`.
- Writes: the first save is a browser insert (`DailyCashPage.tsx`, `handleSubmit`); edits go
  through `PATCH /api/daily-cash` as the user, which today always writes `terminal_income`.
- History: `record_entry_audit` (111) keeps old and new row; `changed_by` is null for the bot.
- Admin window: RLS update policy, 15 minutes from `created_at` (033).
- Collected day: `prevent_collected_day_changes` (097) raises 55000 `day_collected`, but lets
  through an update that changes only `updated_at` or Telegram ids, so the new trigger calls
  `assert_day_not_collected` itself before changing an amount.
- `assert_method_never_negative` (146) returns at once when `auth.uid()` is null, so the bot
  lowering Terminal needs its own spent-money check.
- `denyPhoto` only moves `read` to `denied`; nothing takes back an approved photo today.

### 3a: migration (next free number), additive, nothing switched on

- `clubs.terminal_reports_from date` (null = off). `guard_terminal_reports_from` insert/update
  triggers: 42501, hint `terminal_reports_from_maintenance` (pattern of `guard_qr_income_from`,
  243). The clubs' `record_activity_audit` trigger recreated with one more column (as 243).
  `get_dashboard_bootstrap` replaced from its latest definition with the date added.
- `daily_cash_entries.terminal_kind text`: `null | 'report' | 'missing' | 'maintenance'`; check
  that `missing` implies `terminal_income = 0`.
- `terminal_report_photos`: nullable `withdrawn_at`, `withdrawn_by_telegram_user_id`,
  `withdrawn_by_name`. Status stays `approved`, so no constraint is dropped.
- `terminal_report_sum(club, date)`: sum of `card_amount` of photos approved and not withdrawn
  for that `business_date`; null when none. Internal.
- `get_terminal_report_day(club, date)` for members with `daily_cash` (security definer, granted
  to authenticated, checks membership itself): `{on, amount, photos}`. Admins cannot read the
  photos table (owner-only RLS, 261).

```
set_terminal_income()  -- before insert or update, security definer, search_path public, pg_temp, lock_timeout 3s
  moved  := insert or club/date changed
  on_day := moved ? (NEW.date >= clubs.terminal_reports_from) : (OLD.terminal_kind is not null)
  asked  := NEW.terminal_kind;  user := auth.uid() is not null

  if not on_day:
    asked named or changed                  -> 42501 terminal_reports_off
    moved from an enabled day by a user     -> 42501 terminal_from_reports
    NEW.terminal_kind := null; return
  if not user and (asked = 'maintenance' or amount changed):
    kind 'maintenance', amount as written; return
  asked named 'missing'/'maintenance', or kind changed by a user -> 42501 terminal_kind_set_by_app
  insert by a user, asked null              -> 23505 terminal_page_outdated   -- as 248
  amount typed (insert <> 0; update <> OLD; a typed amount moved in) -> 42501 terminal_from_reports
  if OLD.terminal_kind = 'maintenance' and not moved: return
  pg_advisory_xact_lock(hashtext('terminal_report_photos:' || club))  -- same lock as the approve function; timeout 55P03
  total := terminal_report_sum(club, date)
  if update and coalesce(total,0) <> OLD.terminal_income: assert_day_not_collected
  NEW.terminal_income := coalesce(total, 0)
  NEW.terminal_kind   := total is null ? 'missing' : 'report'
```

`terminal_report_approve_photo`: replaced, same signature, `returns text`, security and grants:

```
read photo's club, business_date                -> 'unknown'
on := business_date >= clubs.terminal_reports_from
if on: select entry ... for update              -- row, then club lock: the order a member's update takes
club advisory lock; photo for update; 261's checks, with "other photo approved AND not withdrawn"
if on and entry is 'report'/'missing' and the date is collected -> 'day_collected' (nothing approved)
approve
not on -> 'approved'      no entry -> 'approved_waiting'
entry 'maintenance' or null kind -> 'approved_kept'
update entry set terminal_kind = 'report'       -- the trigger recomputes
-> 'approved_filled'
```

New `terminal_report_withdraw_photo(photo, chat, user, name) returns text`, service role only:

```
same reads and locks, plus the lock 146 takes ('expense_method_balance:' || club)
photo not approved, or withdrawn already -> 'not_approved'
entry 'report' and date collected        -> 'day_collected' (nothing changes)
begin
  set withdrawn_*; update entry set terminal_kind = 'report'   -- recomputes; may become 'missing', 0
  if method_daily_lowest_balance(club, 'terminal', date) < 0: raise
exception -> 'money_spent' (nothing changes)
-> 'withdrawn' (no entry, or entry kept) | 'withdrawn_changed'
```

Replacing the approve function is non-destructive under the repo's rule (as 245, 248, 250): same
signature, grants kept, and with every start date null and no photo withdrawn it answers as 261.
The deployed bot treats an unknown status as "decided before", so 3a is safe before 3b.
Known rare race: an entry inserted between a function's row lock and its club lock, then updated
by a member, can deadlock; the 3 s timeout fails that save with "try again".

### Behaviour

- Taking back an approved photo: after an approval the bot's message keeps one button
  `↩️ Отменить` (`tr:w:<photo id>`). Anyone in the group may press (owner's decision); the edited message names who cancelled. A withdrawn
  photo's reports can be counted again by a new photo: cancel, send the right photo, approve.
  `fetchApprovedReadings` leaves out withdrawn photos. Photos approved before 3b have no button.
- Missing: a day saved with no approved photo is `missing`: Terminal 0, flagged on the page, in
  the close dialog, the save message, the change notice and the 08:00 report. A later approval
  fills that date in the same transaction.
- Collected day (an approval for one closed without a report is not refused since 275, last section): an approval or withdrawal that would change the entry is refused and nothing is
  approved or withdrawn; the reply says the day is closed, the owner reopens it and the button is
  pressed again.
- Spent money: only a withdrawal lowers Terminal; refused (`money_spent`) when it would leave
  Terminal negative, the photo stays approved.

### 3b: page, route, bot, messages (still off)

Files: `daily-cash/DailyCashPage.tsx`, new `TerminalReportField.tsx` (built as `QrIncomeField`:
`Field` + disabled `CurrencyInput` with `trailingAddon`, `Badge`, `InlineAlert`, `Button` for
Retry only), `src/lib/terminalField.ts`, `useTerminalReportDay.ts`; `repositories/dailyCash.ts`
(`DAILY_CASH_COLUMNS`), `repositories/entryLookups.ts`, `types/index.ts`,
`supabase/memberships.ts` (`OPTIONAL_CLUB_COLUMNS`); `api/daily-cash/route.ts`, `dailyCashApi.ts`
(`terminalIncome` optional, omitted on an enabled day; hints map to 409 `TERMINAL_REFUSED`);
`reports/CloseDayDialog.tsx` (warning beside `qrUncounted`); `telegram/paymentDayMessage.ts` with
`paymentDayDelivery.ts`, `telegram/entryChangeNotification.ts`, `telegram/dailyFinanceReport.ts`,
`usecases/telegramReportFigures.ts`; `entryHistory.ts` labels; `terminalReports/intake.ts`,
`save.ts`, `texts.ts`, `config.ts` (targets gain `main`), `paymentsBot/update.ts` (`[adw]`).

| State | What shows |
|---|---|
| off | Today's typed field, unchanged |
| checking / unknown | Dash, Retry; Save is not held up |
| preview | Sum of approved reports and their count, or "no approved report yet" with `/terminal <date>` |
| report | Saved amount, "from approved reports" |
| missing | 0 with a warning `Badge`; `InlineAlert` above the fields: send the photo with `/terminal <date>`; if collected, who reopens |
| maintenance | Amount, "set by maintenance" |

- The insert sends `terminal_kind: 'report'` and no amount; `terminal_page_outdated` switches the
  form as `qr_page_outdated` does. `Посчитать` is hidden on such a day.
- Skeleton: same field count; confirm in `DailyCashSkeleton.tsx`.
- New keys under `dailyCash.terminalReport` in en, ru, uz: `checking`, `unknown`, `retry`,
  `preview`, `previewNone`, `fromReports`, `missing`, `missingAlert`, `missingCollected`,
  `byMaintenance`, `refusedTyped`, `outdated`, `nowOff`, `busy`; plus
  `reports.collectionMarkTerminalMissing`.
- Bot lines: filled `📥 В кассу за <date> записано: Терминал <sum>`; waiting `📝 Сумма попадёт в
  кассу при сохранении дня`; kept `🛠 Терминал за этот день записан вручную, сумма не изменена`;
  withdrawn `↩️ Отменил(а): <name>` and `📥 Терминал за <date> теперь: <sum>` or `⚠️ Терминал за
  <date>: 0, нет отчёта. Отправьте фото` (since 275); closed with a report (alert, buttons stay) `🔒 День закрыт. Владелец
  должен открыть его, затем нажмите ещё раз`; spent (alert) `⛔ Деньги терминала за этот день уже
  потрачены или собраны, отменить нельзя`.

Waits for slice 4: month glance, online payments card, daily report page, Reports entry sheet,
dashboard snapshot, analysis ledgers, owner bot day texts, assistant datasets, MCP tools.

### Requirements

`docs/modules/daily-cash.md`: CASH-R79 start date and kinds decided by the database; CASH-R80
nobody types it, each refusal, maintenance may; CASH-R81 missing is flagged, never a silent 0;
CASH-R82 approval and withdrawal change a saved day, second shift, collected, spent; CASH-R83
outdated page. Edit R03, R22, R24, R27, R28, R47, R54 and the Who row.
`docs/modules/telegram-report.md`: TG-R86 the missing line in the save message, the change notice
and the 08:00 report; TG-R87 the bot's lines after approve and cancel.
Also `docs/agents/database.md`, `domain-finance.md`, `docs/runbooks/payments-bot.md`.

### Tests

- Migration: `src/lib/supabase/terminalReportsMigration.test.ts` on `fullSchemaDatabase` with
  `asUser`, as `qrIncomeMigration.test.ts`: off club unchanged; owner and admin both refused;
  maintenance write kept through an approval; insert before and after an approval; two photos;
  withdraw to a lower sum and to missing; withdraw refused when collected and when spent; a
  recounted report after a withdrawal; a move; the date guard; an audit row.
- Unit: `terminalField`, the route, `dailyCashApi`, the update parser (`tr:w:`), the three
  Telegram builders, `intake`, `texts`.
- e2e: the seed club stays off, so `p0`, `payments`, `qr` specs do not change. New
  `e2e/terminal.spec.mjs` turns its own club on with a service PATCH, as `qr.spec.mjs` does.

### Sub-slices

- 3a: the migration, its test, the database docs. Nothing is on. Risk: `get_dashboard_bootstrap`
  is replaced; a mistake breaks every page load.
- 3b: page, route, bot button and texts, messages, close dialog, locales, e2e. Still off. Risk: an
  off club's Terminal field must stay exactly as today.
- 3c: a one-line migration with a club's start date, only where no entry exists on or after it
  (as 247). Square first; Algoritm after one real Algoritm photo was read and approved. A club is
  never switched on before the bot reads its photos.

### Owner's answers (31 December 2026)

1. Anyone in the group may press Cancel; the message then shows, in a small last line, who
   cancelled. (Approve and deny stay with the sender or a group administrator.)
2. Closing a day whose Terminal is missing: asked again, the answer was ambiguous.
3. It starts now: build and switch on at once. Start date = the first business date with no saved
   entry when the switch-on migration runs (as 247).

### Closing a day whose Terminal is missing (default until the owner answers: block)

Replaced on 1 January 2027: see "A day can be closed without Terminal" at the end.

A day whose entry is `missing` cannot be collected: a BEFORE INSERT trigger on
`daily_cash_collections` (new, additive; no financial RPC is replaced) raises 55000, hint
`terminal_missing`, for a signed-in user when that date's entry has `terminal_kind = 'missing'`.
`CloseDayDialog` shows the reason and how to fix it (send the photo with `/terminal <date>`), and
the Close button is disabled for such a day. Keep this in one small function so it can be dropped
if the owner chooses otherwise.

### Changed while building 3b (1 January 2027)

- The owner: "Once terminal has been changed notify in the groups". A press that changed a saved day
  sends one new message in the club's group as a reply to the photo (date, old and new amount, who).
  The outbox of the day's online payments (240) says nothing about such an edit, so there is one.
- From the review of 3a, in 265: an approval refuses a photo that left a report to one taken back since
  (`needs_reread`); a cancel takes with it the approved photos of the same date that had left a report
  to it (`withdrawn_others`, `withdrawn_others_changed`), not photos of other dates, whose amount is
  without that report because it was another day's; a first save and a close at the same moment never
  both pass.
- A photo of another date that had left a report to the cancelled one still stays, but it is said (from the
  review of 3b, no new migration): the bot's message and the group's notice name the report and that date.
  The messages of the photos cancelled together are redrawn without their button.
- The month glance and the Reports day header and income entry have the "Terminal missing" badge ("No terminal report" since 275) before any
  club is switched on; of the list above that waits for slice 4 these two are done.
- A missing Terminal shows a dash with a badge, not a 0 with one (a 0 with one since 275).
- Algoritm's group is read too (`TERMINAL_REPORT_TARGETS`), at first with Square's prompt (its slips: see "Paper reports").

## Slice 3c in detail: switch both clubs on (owner, 1 January 2027)

The owner: "Lock terminal field now no need to send anything", and Algoritm too (the bot is an administrator in both groups, checked 1 January). There is no baseline photo, so the bot itself must keep the reports of hand-typed days out of the locked days.

### Rule: a report closed before the start is never counted

For a club with `terminal_reports_from` = D, the start instant is D at the club's business day start hour, on the Tashkent wall clock (the terminal shows Tashkent time). Pure, in `src/lib/calculations/terminalReports.ts`, used by `photoCardAmount` (a new optional argument; without it nothing changes, so a club that is off behaves as today):

1. A closed report whose `closedAt` has a date and is before the start instant is **before the start** (one closed after it can be too: see "A shift closed after the start" below): its amount is 0 in the photo's sum, it is not counted (see "Changed while building 3c" for how it is saved), and the reply names it ("закрыт до <D>, Терминал за те дни введён вручную, не считаю").
2. A closed report whose `closedAt` has only a clock time (the list's date heading is not on the photo) is **after the start** only when a report of the same terminal with a lower or equal number is known to be closed at or after the start: another report on this photo, or an approved counted reading. Otherwise it cannot be told: the photo gets no amount (a new unsure reason, text asks for a photo where the date above the report is visible).
3. When every report on the photo is before the start (or counted before), the photo has no amount and no buttons, like `already_counted` today, with its own lines.
4. (Narrowed by "A shift closed after the start" below.) The first counted report after the start may have been opened before it (a shift left open over the switch). Where it cannot be shown to have opened at or after the start (its `openedAt` has a date at or after the start, or the report right before it is known closed at or after the start), the reply carries one caution line: the report may hold card sales of days typed by hand; if so press «Неверно» and tell the owner. It is still counted when approved.
5. A photo whose caption date is before D gets no amount and no buttons: that day's Terminal was typed by hand, send it with a date from D on. (Approved, its reports would be marked counted and never reach a locked day.)

No database change: the rule decides `counted` before the readings are saved, and the sums in 265 only take counted readings. A cancelled photo's reports are judged again by the same rule when they are sent again.

### Unknown layout

Algoritm's real photos are untested. Every "cannot read" reply must say what to send (the terminal's list of Z reports with cash and card sales visible) and, in one more line for `no_report`, `readings_differ`, `not_confirmed` and `no_amount`, that if a second photo fails too, write to the owner. Check the existing texts and add only what is missing.

### Migration 267

`migrations/267_terminal_reports_on.sql` from the reviewed draft (scratchpad `267_terminal_reports_square.sql`): the same one UPDATE of `clubs.terminal_reports_from`, from null only, for Square and Algoritm, each to its own first unsaved business date from its current business date on. Its test from the draft, extended to both clubs. Algoritm's QR stays typed (nothing to do: its QR is not automatic).

### Docs

Runbook `docs/runbooks/payments-bot.md` (or where `/terminal` is described): both clubs are on and from which rule the start date comes; the rule above; how to switch a club off quickly (a migration that sets `terminal_reports_from` back to null; say what happens to days saved while it was on). Module files: add or edit the TG requirement(s) for the rule, with tests. Status line at the top of this plan.

### Tests

Unit tests for rules 1 to 5 in `terminalReports.test.ts` and `intake.test.ts` (including: off club unchanged; report closed exactly at the start instant counts; clock-only report with and without a later known neighbour; caption before D). Texts tested with placeholder numbers only (public repository).

### Changed while building 3c (1 January 2027)

- A photo that gets an amount is saved **without** its reports from before the start. Saved with `counted = false`
  they would block it: 265 refuses to approve a photo with an uncounted report that no approved photo counts
  (`needs_reread`), and a cancel would take it along. A photo without an amount keeps them, uncounted.
- The line is the start date at the business day start hour, also in the texts (`<D> 06:00`): the last typed day's
  night shift closes on D itself.
- A closing time without a date is checked against the last dated counted report of the terminal, however far back
  (`fetchLastDatedReading`), not only the one right before. The same report shows that a shift was opened after the start (rule 4).
- A closing date without a time is read as no closing time, which is the open shift's answer; it now also asks for a photo with
  the date and time. The rule itself refuses such a value too.
- A photo of a day before D (rule 5) is answered before it is read, so it uses none of the day's requests and is not kept.
- From the review: 267 also passes over a date with a waiting or approved photo, which the old code read. A closing date in the
  future (5 minutes allowed), or before the start after a report closed since it, is misread and gives no amount. One that is only
  very old is not: old reports stay in the terminal's list, and would block every photo of it. The prompt asks for
  the clock time alone when the date heading has no year or is not fully visible.

### A shift closed after the start (from the December photos, 1 January 2027)

Shifts open at about 16:30 and close the next morning between 05:00 and 08:10, so the last typed day's can close
some minutes after the start instant. For a report closed at or after the start:

- The latest moment it can have been opened: `openedAt` with its date; with only a clock time, the closing date at that time,
  or the day before when that is after the closing. A longer shift was opened earlier still.
- At or after the start: counted, with the caution line unless the opening has its date. Before it: the side with the middle of [opening, closing] decides. Before the
  start it is a typed day's shift, not counted and named with both times; otherwise it is counted with the caution line.
- No opening read, or one after the closing: counted with the caution line.
- A typed day's shift closed after the start still shows that the next report was opened and closed after it (rule 2): that holds
  whoever's money it is. It is never counted, so it is no proof for a later photo.
- A report whose opening is before the start although one with a lower number closed after it is misread: no amount.

The list has no date of the opening, so a shift of several days that closes after the start looks like one of its last day.
Such a report keeps the caution line until a report of the terminal with a lower number is known closed since the start.

## Fixes after the audit (1 January 2027)

Requirements: `docs/modules/telegram-report.md` TG-R87, R89, R91, R93 to R98.

- **The caption's date against the shift's.** A photo without a date sent after the business day rolled over was offered for the
  new day without a word. Now the reply has a line with both times when the business date of the shift's opening is not the
  caption's. It only asks: shifts opened after midnight or open for days are real. In the December reports (21), with the business
  date of the opening as the caption, no one-night shift gets it; from the list, which shows only the clock time of the opening,
  the 8 shifts that were open for more than a day do. So the date taken from a clock time is written as `вероятно`.
- **One report, two numbers** (migration 272). The same report read with a wrong digit in its terminal's number was counted twice. An
  approval and the bot now also compare the closing: the same second, whatever the numbers, or the same minute under the same
  report number. The minute, because the seconds of a faint slip are misread (`:16` for `:18` on a real one), and one report number
  on two terminals closed in one minute is far less likely than one report read twice. Two terminals that close in the same
  second are taken for one report: accepted, it is a refusal that says what to do, never money counted twice. Not caught: a
  misread terminal number together with a closing whose date or minute was misread, or was not read with its date.
  A report left out by its closing is kept under the numbers it is counted with: under its misread ones
  `terminal_report_leaves_one_out` (265) would refuse the rest of its photo for ever, and a cancel would not find it.
- **A slip without a readable title** is refused: it may be an X report. In 6 paced requests to the two lite models on the
  three photos of the one real slip, all 4 that were answered (2 were `unavailable`) gave the title, and no X.
- **Growth of the counter alone** is no amount without the total received.
- **A closed report refused as an open shift** (TG-R98). On a good photo of the list, whose heading was read right, one of the two
  answers sometimes had the heading as it stands right before the clock time (`5 января 202603:10:20`) and not in digits. `reportTime`
  took that for no time, the field was then not confirmed, and a report without a closing is refused as open. Now the app
  turns such a date around itself, and the prompt asks for digits and says which heading is a card's. A third reading when only the closing differs was considered
  and left out: no heading was seen to be taken for another, and it would cost a request and 3 to 6 seconds a photo. A date only one
  reading saw is still not confirmed by a clock time both saw: the closing date decides the start rule (TG-R90), the same-report
  rule (272) and the other-date caution (TG-R94).
- **Requests for one photo**: 2 as a rule. Two readings that differ end it, three models that find no report end it, and a model that fails hands over to the
  next, so at most 14 (7 models, each failing at its second reading), within the 20 seconds for all of them and 12 for each.

## A day can be closed without Terminal (owner, 1 January 2027, migration 275)

The owner: "If the terminal is not entered but admins closed the day save the terminal as 0." This answers the open question
about closing and replaces the block of 265. Requirements: `daily-cash.md` CASH-R81, R82, R84, `reports.md` REP-R46, R90,
`telegram-report.md` TG-R86 to R88, R99.

- **The close passes.** `refuse_closing_without_terminal` raises nothing any more. Its trigger and locks stay: they keep a first save, an
  approval and a close from passing each other.
- **The stored day keeps its shape**, `missing` with 0, so a 0 that only means "no photo" stays recognisable. No row was updated.
- **A late photo fills a closed day** that is `missing`, and only that: `approved_filled_closed`. It only adds money, so nothing that was
  collected can be short. A closed day with a report still answers `day_collected`, for an approval and a cancel.
- **The lock opens for that one update only** (`terminal_report_fills_closed_day`): that entry, from `missing` to `report`, no other column, no lower
  amount, no signed-in user, and only while the approval's own transaction-local setting holds the entry's id. 097's function is not changed:
  `daily_cash_entries` has its own, as `expenses` has since 199.
- **The late money** is the day's own, in its Terminal till. `planDayClose` gives it to that day and to no other day's close. The owner collects it with the
  income entry's "Collect money"; `POST /api/collections` for the closed day collects it too. A correction that makes the app
  collect the month's closed days again (`recollectClosedDays`) takes it as well, dated that day. Until then the 08:00 report lists the
  day among those not collected, with its Terminal alone (TG-R57).
- Accepted: a day with two terminals gets only the first late photo without reopening. A collection made by hand pays off the oldest days first
  (COL-R57), so one made between the closing and the late photo may be counted against the late day; the till's total is right all the same.

### A slip with the statistics below (2 January 2027)

A terminal can print the day's statistics ("Статистика", payments by card type) under the Z report on
the same paper, with the moment of printing. The third time on the slip made the app read none, and a
closed shift was refused as open. The two times now come only from between the receipt numbers and
the lifetime counters (`shiftTimes` in `paper.ts`), and the prompt tells the model to stop after the
counters.
