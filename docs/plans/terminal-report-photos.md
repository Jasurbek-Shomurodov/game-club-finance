# Terminal amount from X/Z report photos

Status: slice 1 shipped (3588c687), slice 2 built for Square (1 January 2027). Slices 3 to 5 not started.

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
| A day with no approved photo | Nobody but the owner may write Terminal (owner, 31 December 2026: "only bot should approve it or owner should write it"). Enforced in the database, not only on the page. The admin gets a clear message at save; a missing Terminal never passes silently as 0; the owner can enter it also after the day is saved. Switched on per club only once that club's photos are read (Algoritm later) |
| Where the photo goes | The club's own group (the one of `TELEGRAM_*_CHAT_ID`) |
| What the bot does there | Replies to the photo with what it read |
| Who may change an amount set from a report | The owner only, with history |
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
- Models: `providerFromEnv` of `hoggish-assistant/server`, as `googleBusiness/replyWriter.ts`,
  with the free tier's opt-in (`ASSISTANT_ALLOW_FREE_GEMINI`) as on the assistant page: a
  report photo is club finance. Each model gets a time limit and the next takes over. Which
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
- Whether production's `ASSISTANT_PROVIDER` is the free Gemini chain, as on the owner's Mac, is
  still to be confirmed in Vercel.
- An X report from Square's terminal and any report from Algoritm's have not been seen. Until a
  real X photo has been seen, X reports are refused (`shift_open`): approved in the middle of a
  shift, one would keep the closed report of the same number from being counted. Accepting them
  needs the growth rule of "A day's amount". A club that keeps the shift open at the cash close
  has no terminal amount from the bot until then.
- Algoritm's reports look different (seen in a screenshot, 31 December 2026): printed paper slips, not a screen, with card and QR on separate slips (one titled "Краткий отчет сверки итогов (QR)"). Slice 5 needs its own prompt and samples.
- A photo of a screen is not proof of a payment: the bank statement stays the final check.
