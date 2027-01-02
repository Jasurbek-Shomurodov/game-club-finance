# Payments bot runbook

Read this before changing or operating the payments bot
(`docs/plans/click-payments-bot.md`, `docs/plans/payments-bot-one-bot.md`):
`@hoggish_hisobchi_bot`, a Telegram bot that reads the groups where payment services' own bots (Click,
Payme, Beepul and others) announce payments, so the owner can compare a day's
online payments with what the club recorded. The totals are for checking only,
except in a club whose Daily Cash has the QR field: there a day's payments become its QR income
when the day is first saved ("The QR field" below).

In a group the bot writes only: the answer to `/payments` of the group's
own Telegram administrators, in the payment groups and in each club's own group, and there also
the answer to a photo of the card terminal's report and a notice when its approval or cancel changed
a saved day ("Terminal report photos" below). Beside
them, it puts 👍 or 👎 on its admin's `/start` and `/payments`. Everything else goes to its
admin, in their private chat with it: the answers to their commands there, the result of `/start`
and the answer to `/payments` in a group, and the notices about new services. The one exception are
the messages about failed pages, which go to every owner who switched them on ("Failed pages" below).
The owner money bot
(`docs/runbooks/owner-money-bot.md`) is another bot, which is off, and is not
needed for any of this.

## Pieces

| Piece | Where |
|---|---|
| Webhook | `src/app/api/telegram/payments-bot/route.ts` (`POST`) |
| Logic | `src/lib/telegram/paymentsBot/`: `update.ts` (which updates count), `read.ts` (the one reader for every service), `words.ts` (currency, success and refusal words), `shape.ts` (the masked message), `save.ts`, `link.ts` (`/start`), `notices.ts` (sending to the admin, the reaction, new services), `privateChat.ts` (the admin's private commands), `groupPayments.ts` (`/payments` in a group), `texts.ts` (Russian answers), `config.ts`, `webhookSetup.ts`, `historyExport.ts` and `historyImport.ts` (old messages) |
| Terminal report photos | `src/lib/telegram/terminalReports/`: `intake.ts` (the photo and the buttons), `config.ts` (which clubs, the limits), `photoDate.ts`, `telegramFile.ts` (fetching the photo), `prompt.ts` and `read.ts` (the models), `save.ts`, `texts.ts`; `src/lib/calculations/terminalReports.ts`, `src/lib/repositories/terminalReports.ts`; tables `terminal_report_photos` and `terminal_report_readings` |
| Totals | `src/lib/usecases/onlinePayments.ts` over `src/lib/repositories/onlinePayments.ts` and `src/lib/calculations/onlinePayments.ts`; shown by `/payments` (`ownerBot/payments.ts`, `paymentsRequest.ts` for what is asked, `paymentsText.ts`, `paymentsPeriodText.ts`), the 08:00 report (`onlinePaymentsLines.ts`) and the "Online payments" card on Daily Cash (`docs/modules/daily-cash.md` CASH-R61 to R69; which clubs have it: CASH-R70) |
| The day's count and the club group's message | `src/app/api/daily-cash/online-payments/route.ts` (the button on Daily Cash), `src/lib/calculations/paymentDays.ts` (where a day ends), `src/lib/telegram/paymentDayMessage.ts` (what is said), `paymentDayDelivery.ts` (sending) |
| Failed pages | `src/app/api/page-failures/route.ts`, `paymentsBot/pageFailures.ts` (the pages' names, the text, sending), `src/lib/pageFailures.ts` (the browser); migration `page_failure_notices` |
| Database | Migration 238: `payment_groups`, `payment_services`, `monitored_payments`, `payment_message_flags` and the `payments_bot_*` functions, the only writers. 239: `payment_day_counts`; 240: `payment_day_messages`. 241: `get_online_payment_totals`, `payments_bot_import`, `monitored_payments.imported_at`. 242: `payments_bot_group_replies` and `payments_bot_claim_group_reply`, how often a group is answered. 243: the QR amount of a day, counted from `monitored_payments`; 244: that amount in every total; 245: an entry moved to another date |
| Scripts | `scripts/payments-bot-webhook.ts`, `scripts/payments-bot-import.ts` |

## Configuration

Set these only in Vercel (Production), never in the repository. The owner
enters the values himself; agents never type or print them.

- `TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET`: a random string of 16 to 256
  characters from `A–Z`, `a–z`, `0–9`, `_` and `-`, not the owner bot's.
- `TELEGRAM_PAYMENTS_ADMIN_USER_ID`: the Telegram user id of the one person who
  may link groups and whom the bot answers in private. That account must be
  linked to an owner of the club in Settings → Telegram. Unset or malformed:
  nobody can link or gets an answer, payments still save.
- `TELEGRAM_PAYMENTS_BOT_TOKEN`: the token BotFather gives for this bot. The app
  sends the private messages with it, and the webhook script reads it on the
  owner's Mac. Without it nothing is sent and no reaction is set (the log says
  so), payments still save and groups are still linked.

There are no chat ids, sender ids or per-service variables.
`NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME` stays unset: Settings → Telegram then
names this bot (`PAYMENTS_BOT_USERNAME` in `config.ts`).

## Setting up

1. In BotFather turn the bot's group privacy off and Bot-to-Bot mode on, then
   add it to the payment groups as an admin. Telegram otherwise does not show a
   bot what other bots write.
2. Check that messages arrive, before any webhook is set (Telegram answers
   `peek` only then): `npm run payments-bot:webhook -- peek`. It prints ids, bot
   usernames and masked messages, and confirms nothing, so the messages stay
   for the webhook.
3. In BotFather turn off **Allow Groups** (Bot Settings → Allow Groups?), after
   the bot is in every payment group and before the webhook is set. Anybody who
   knows the bot's name can otherwise add it to a group of their own, and what
   bots write there would be stored. It stays in the groups it is in. Turn it on
   for a moment to add another payment group, and off again.
4. Ship the code with migrations 238 to 240 and the three variables, then register:
   `npm run payments-bot:webhook -- set`, and check with `-- info`. Run
   `set` again whenever the code asks for other updates (`allowed_updates`, now messages, their
   edits and button presses). `set` refuses to replace another address without `--replace`; `--url <https url>`
   registers another one and `--drop-pending` discards what Telegram still
   holds. The script reads the token and secret from the shell or `.env.local`
   and never prints them.
5. The admin opens Settings → Telegram in the app, takes a code and sends
   `/link <code>` to the bot in private, once. A bot cannot write first, so until
   then nothing reaches them; notices about new services wait for it.
6. In each payment group write `/start@hoggish_hisobchi_bot <club> <source>`. The bot
   answers with 👍 or 👎 on that message, and with the words in private.
7. For `/payments` in the clubs' own groups (the ones that get the 08:00 report), add the
   bot to each of them **as an administrator**: only then does Telegram reliably tell it
   who is one. Turn **Allow Groups** on for that and off again (step 3). No `/start` there:
   the bot knows these groups by `TELEGRAM_*_CHAT_ID`.
8. Who may ask is decided in Telegram alone: the bot does not know anybody's role in the
   app. Make each manager and admin who should see the totals an **administrator** of the
   group (group → Edit → Administrators → Add; every right can be off). In a
   payment group that shows them that group's service only.

## The private chat

Only `TELEGRAM_PAYMENTS_ADMIN_USER_ID` is answered; anyone else gets silence, also
an owner who takes a code in Settings. Which clubs are shown comes from the linked
app account, checked by the same database functions as the owner money bot's.

| Message | Answer |
|---|---|
| `/payments [club] [source] [period]` | The totals (below) |
| `/link <code>`, `/start <code>` | Links the account with a code from Settings; 5 wrong codes in 15 minutes at most |
| `/start`, `/help`, any other text | The short help, or how to link while the account is not linked |

Each may carry the bot's name (`/payments@hoggish_hisobchi_bot`); one with another
bot's name is ignored, and so are photos, stickers, edited messages and button
presses. `/start square click` belongs in the group: in private, more than
one word after `/start` gets the short help, and one word is read as a code.

### Failed pages

When a page of the app, or a part of it, fails in someone's browser, the bot writes to the club's
owners: which page, who it was, the browser and the time (SHELL-R69 in `docs/modules/shell.md`). An owner
gets these only after switching on **Tell me when a page fails** in Settings → Telegram, which is there once the
account is linked and `TELEGRAM_PAYMENTS_BOT_TOKEN` is set. The bot carries out `/link` for
`TELEGRAM_PAYMENTS_ADMIN_USER_ID` only, so another owner can link, and get these, only after that variable names
them for a moment; they also have to have pressed Start. At most one message about a part of a page and one about all of it, for a club on a business
date; the next one comes the next business day, also when the page is still failing. To see every failure:
`select * from client_errors order by created_at desc` in the SQL editor.

### `/payments` in a payment group

Any administrator of a linked group, an anonymous one too, gets a reply in the group:
that group's own service in its own club, the current day or the day or period asked for
(`/payments вчера`, `/payments 01.12-25.12`, `/payments декабрь`), and the moments it was
counted from and to. Never another service, a sum, held payments or anything to check,
because a service's own staff can be in these groups. Another club or service named there
gets the short help.

Written by `TELEGRAM_PAYMENTS_ADMIN_USER_ID`, it is answered in the private chat as well,
exactly as if written there, and the command gets 👍 once that whole answer was
delivered, 👎 when it was not (the chat was never opened, Telegram did not answer).

Ordinary members, other bots, edited or forwarded commands and groups without a
link get nothing; `/help` and other commands there are ignored. The same question is
answered once in 30 seconds, and a group gets at most 6 replies a minute.

### `/payments` in a club's own group

The same, for its administrators, with every service of that club and their sum, and
each day of a period of 2 to 14 days. A club without payment groups is told that none is
linked. The staff group the clubs share and the owners' groups get no answer. Except for the
photos below, everything else written in any of these groups is dropped: never read as a payment, saved or logged.
`/start` there links nothing (👎, and the reason in private).

When Telegram gives a club's group a new id (it becomes a supergroup), put the new one in
`TELEGRAM_*_CHAT_ID` in Vercel, for the 08:00 report as well. The buttons under terminal report photos sent before that
may stop working (`❓ Этого фото больше нет`), as a photo is known by the chat it was sent in: send one that waits again,
and take an approved one back with a migration that calls `terminal_report_withdraw_photo` with the photo's id, the `chat_id`
of its row, the owner's Telegram id and name (the group then gets no message).

## Terminal report photos

`docs/plans/terminal-report-photos.md`, migrations 261, 265, 267 and 272. From the club's start date
(`clubs.terminal_reports_from`) the approved photos **are** Terminal in Daily Cash and nobody types it
(`docs/modules/daily-cash.md` CASH-R79 to R83). Without a start date they are for checking only and
Terminal is typed. The date is set by a migration, never in the app: `select name,
terminal_reports_from from clubs` shows it, null is off. Migration 267 switched on Square and Algoritm, each
from its first business date, that day's own or a later one, that had no saved Daily Cash entry and no waiting or
approved photo when it ran.

Anybody in the club's own group sends a photo of the terminal's Z report with the
caption `/terminal 31.12.2026`, the business date it belongs to. Also read:
`/terminal@hoggish_hisobchi_bot 31.12.2026`, `@hoggish_hisobchi_bot terminal 31.12.2026`, and
`вчера` or `сегодня` for the date. Without a date it is the club's current business date; a
date in the future or more than 35 days back gets a short help and nothing is read. It has to
be a photo, not a file, forwarded or edited. An anonymous administrator's photo (sent in the
group's name) is read too, and only an administrator can approve it. Of an
album only the photo with the caption is read. Any other photo is ignored.

As soon as the bot starts on a photo it puts 👀 on it and shows "typing" in the group until it has read it; the 👀 stays, as "seen". A photo it
does not read (a wrong date, a day before the start, the day's limit) gets only the answer. A group that does not allow
the emoji only lacks it (`reaction not set` in the log). It replies to the photo within about 25 seconds, usually sooner:

- the amount for that date and one line per report with its cash, card and total, to compare with the report before pressing,
  with **✅ Верно** and **❌ Неверно**. `⚠️ Необычно большая сумма` is shown from 5 000 000 by card in one report: check for two zeros too many. A
  report that an approved photo had already is named and not counted again, also when its own or its terminal's number was read
  differently but it was closed at the same moment (TG-R97; two terminals closed in the same second look the same: the owner has the
  second amount written by a migration). One seen on the photo but cut off, or beside a printed one, is named too;
- above the question, `⚠️ … смена открыта …, закрыта …, а фото за …. Проверьте дату.` when the shift was opened on another
  business date than the photo is for, as after a photo without a date was sent the next morning. If the date is wrong, press
  **❌ Неверно** and send the photo again with the right one; if it is meant (a shift opened after midnight, or open for days), approve
  it. `⚠️ Отчёт № … не подтверждён`: the terminal has a report before this one that no approved photo has; send its photo with its own date;
- or that the shift is still open: close it on the terminal (Z report) and send the photo again.
  An X report, or one without a closing time, is refused until a real X photo has been
  seen: its figures still grow, and counted once it would keep the closed report out;
- or `⚠️ Непонятно, когда закрыт отчёт`: a closing time was seen, but the two readings do not have the same date and time (TG-R98).
  Photograph the list so that the date above the report is visible. The log says how each reading had it (`closing not read alike`);
- or why it could not read it and what to send instead (closer and sharp, the whole report, the list
  of Z reports, the same photo again). No amount is kept then;
- or that every report on it was approved before, or closed before the club's start.

**Reports of the days typed by hand are never counted** (TG-R90). The line is the start date at the club's
business day start hour, Tashkent time:

- a report closed before it is named (`✍️ … закрыт до …`) and left out of the amount;
- a shift that closed after the line belongs to the side most of it was on. The last typed day's shift, closed a few
  minutes late, is left out (`✍️ … это смена дня, введённого вручную (открыта …, закрыта …)`); one opened after the line
  is counted;
- one whose closing date is not on the photo is counted only when an earlier report of that terminal is known
  to be closed after the line; otherwise the bot asks for a photo where the date above the report is visible;
- one opened before the line but mostly after it, or whose opening has no date, as in the list, is counted with a `⚠️ Смена
  могла начаться раньше …` line: it may have been open for several days. The line is gone once an earlier report of the
  terminal is known to be closed after the line, on the photo or approved before. If it holds card sales of typed days, press **❌ Неверно** and tell the owner, who decides
  how the amount is split (maintenance writes it). After **❌ Неверно** the next report, photographed alone, can
  get the same line or no amount, as a denied photo proves nothing about it: send a photo of the list where the
  report before it and the date headings are visible too, or tell the owner. That photo's amount has the denied
  report again, unless another photo counted it, so approve it only when the whole amount is of days from the start on;
- a closing date that cannot be (in the future, or a shift before the line although an earlier report was closed after it) was
  misread: no amount, the bot asks for a photo with the date visible;
- a photo with a caption date before the start date is not read.

The person who sent the photo and the group's administrators may press; anybody else is told
so. The first press decides and the message shows who it was, without the question; a denied one begins with
`❌ Отклонено, в кассу не записано`, a cancelled one with `↩️ Отменено, сумма не считается`. Until then the amount counts for nothing.

After an approval the message says what became of the amount and keeps one button:

- `📥 В кассу … записано`: the saved day has it now. `📝 Сумма попадёт в кассу при сохранении дня`: the
  day is not saved yet. `🛠 … записан вручную`: the day was saved as typed or set by maintenance.
  None of the three: the club has no start date, or the photo is of a day before it.
- **↩️ Отменить**, for anyone in the group: the photo counts no more, the day has the rest or is
  missing, and the last line says who cancelled. To correct an amount: cancel, send the right photo,
  approve it. Photos of the same date that had left one of their reports to the cancelled one are
  cancelled with it, their messages lose the button, and the bot names the reports to send again. A photo of
  another date stays: when it had left a report to the cancelled one, `⚠️ На подтверждённом фото за …`
  names the report and that date. If the report is of that date, send that photo again with its date and
  approve it; if it is of the cancelled one's date, the new photo of that date counts it. An approval that says
  "Нажмите «Неверно» и отправьте это фото ещё раз" has the same cause.
- When a saved day changed, the group gets one new message as a reply to the photo: the date, the old
  and the new amount, and who pressed. It is not sent again if Telegram did not take it (`group not
  answered` in the log); the change itself is saved, and History on the Team page has it.
- `🔒 День был закрыт без отчёта …`: the day was closed without a report, and this photo filled it (migration 275). The
  money was not in the closing: the owner opens that day's income entry in Reports and taps "Collect money". Nothing has to be reopened.
- `🔒 Месяц закрыт …`: the owner closed the month (migration 278, TG-R100), so no photo of it is approved or taken back.
  The owner opens the month on Owner Profit, then the same button works; close the month again afterwards.
- `🔒 День закрыт. Владелец должен открыть его`: the closed day has a report already, and another photo or a cancel would change it. The owner reopens the day in Reports, then the button is pressed again. `⛔ Деньги
  терминала … уже потрачены или собраны`: a cancel would leave Terminal below what was spent. To cancel it all the same, the
  owner first moves that expense to another payment method (or deletes it, or takes the collection back), then
  the button is pressed again; afterwards the right photo is approved and the expense can be moved back.

A day saved without an approved photo counts Terminal as **0** (`terminal_kind` `missing`): Daily Cash, Reports, the group's messages and the
08:00 report say that there is no report. It can be closed like that (the owner, 1 January 2027). Send its photo with that day's date and approve it,
before or after the closing. A day with two terminals: approve both photos before closing, as after it only the first one gets in without reopening.

**A report that cannot be read at all** (a torn or faded slip, a screen the bot does not know): nobody can type the amount, the owner
included. Try the other form first, the list on the screen or the printed report. If neither works, only a maintenance
migration helps: it writes `terminal_income` of that day's entry (`update public.daily_cash_entries set terminal_income = <amount>
where club_id = '<club>' and date = '<date>';`, the day saved and not closed: the owner reopens a closed one first). The day is then `maintenance`, can be closed, and photos
change it no more.

**To switch a club off quickly**, ship a migration that sets its date back to null:
`update public.clubs set terminal_reports_from = null where id = '<club>';`. What follows from 265:

- Days not saved yet are typed again, at once. A page that was open asks the database and opens the field.
- Days saved while it was on **stay with the reports**: they keep `terminal_kind` and their amount, nobody can
  type them, an approval or a cancel in the group still changes them, and one without a report
  counts as 0. To type such a day, the owner deletes its entry (the day must not be closed, and
  its money not spent) and saves it again: a new entry is typed. Or a migration writes the amount; the day is then
  `maintenance` and photos change it no more.
- The bot goes on reading photos, for checking, without the rule above: with no start date it cannot tell which reports
  are of typed days. To fill a missing day then, check its reports before approving.
- Switched on again later, the club needs a new date after its last typed day.

The photo to send is the **list of Z reports** on the screen, where each report shows its cash and
card sales, or the **printed Z report** (Uzbek: `Z-hisobotni yopish`) with the sales block (`Naqd` cash,
`Naqdsiz` card) and both times visible; it may be photographed sideways. The lower part of one report's screen has no card
sales line, so unless the counter of the report before it is known from an approved photo and the total received is read too, the bot says that the
card sales are not on it and asks for the list or the paper.

- On paper the terminal is `Terminal S/R`, the same number as in the header of its screens (checked on one report
  photographed both ways), not `STIR/JSHSHR` or `FM ID`. So a report sent from the screen and on paper is counted once.
- Paper prints two decimals. Only `.00` is taken; an amount with another fraction is refused, not rounded, and the
  bot asks for a new photo. Its last lines (`Jami naqd gross`, `Jami naqdsiz gross`) are often torn off or faded and are never read; the
  amount does not need them. The title has to be readable: without it the slip may be an X report, and it is refused.
- The values may be printed a line higher or lower than their labels: the app goes by their order. Cash and card must add up to the
  printed totals, else the report is refused and the reply shows the figures. A photo where every line is visible, top to bottom, is what helps.
- A receipt, a bank's reconciliation slip or a QR slip is not a Z report.

- Read in both clubs' groups (`TERMINAL_REPORT_TARGETS` in `config.ts`). The prompt knows the
  two screens and the printed slip in Uzbek; one real slip has been tried, so watch the first answers to others. A photo it does not understand is answered with what to send, and to write to the owner if a second one fails too. A club's group is known by `TELEGRAM_*_CHAT_ID`; the bot has to be its
  administrator to know who the others are.
- The models are chosen by the `hoggish-assistant` library from the API keys: free Gemini (`GEMINI_API_KEY`), or Claude when its key is the only one. A photo
  never goes to Groq, also with `GROQ_API_KEY` set, and with only that key no photo is read. The lite ones are asked first,
  then the full ones (the assistant's chat keeps its own order): one
  model reads the photo twice and both must agree. A model gets 12 seconds and all together 20 from the webhook's call, the
  download included, so two that hang use it up; one that answers at once with an error costs no time. `no model answered:` in the log
  names each model tried and why (`timeout`, `rate`, `daily`, `unavailable`). When a model finds no usable report the next one looks,
  up to three models; a photo of something else costs up to 3 answered requests, a report at most 6. `no usable report:` in the log has what each answer was refused for
  (`paper_head`, `paper_lines`, `sums`, `total`, `no_terminal_number`, … or `no reports`), without figures; the reply in the group has them, a line for each report. At most 40 photos a club in one business
  day, whatever dates they are for. The picture is not stored.
- The buttons need `callback_query` among the webhook's updates. **After the deploy that brings
  them run `npm run payments-bot:webhook -- set` once** and look at `-- info`: until
  then a press does nothing and its button keeps spinning.

## Linking a group

`/start square beepul`, in either order, by the admin as themselves (not as an
anonymous admin, and not forwarded). Anyone else gets no answer and no reaction.

- 👍 on the command: the group is linked, also when it already was or when the
  bot still waits for the service's first message. 👎: nothing was changed, and
  the private chat says why and what to do. That includes the admin's Telegram not
  being linked in the app yet (take the code in Settings → Telegram, send it to the
  bot, then write `/start` in the group again) and a linked account that owns no
  club.
- The link is saved before either is sent. The reaction and the private answer go
  side by side, so one that fails or hangs changes neither the other nor the link.

- The club is matched, among the clubs that account owns, by any word of its
  own name (`Pixel Gaming (Square)`), the address of its public page
  (`algoritm`) and its branch name, in any language and script. A word two
  clubs share (`pixel`) names neither. No single match: nothing changes and the
  answer lists the words.
- The source is one word of 2 to 20 letters or digits. It is the label in the
  totals, and it picks the bot whose display name or username contains it,
  already seen in the group or posting later. From then on the bot's id counts,
  not its name; every other bot in the group is held.
- The admin is told privately which bot was taken, by name and username: at once
  in the answer, or when the awaited bot's first readable payment comes. Check
  it, since the word only has to be somewhere in the name; a wrong one is
  replaced by linking again with a word only the right bot has.
- Refused, with nothing changed: a word that fits several bots, and a word that
  fits none while other bots have sent payments there. To change a group to a
  bot that has not posted yet, wait for its first message.
- Without a source, a linked group keeps the one it has. A new group takes the
  name of the one bot that has sent payments there; with none or several the
  answer asks for the source.
- Another club or source later is for new payments only, and is a new link: with the QR field on, that
  day is typed by hand in the club that now has the group ("The day of a link" below). Sending the same
  `/start` again changes nothing.
- When Telegram gives the group a new id (it becomes a supergroup), the link
  moves with it, and so do its held payments.

**There is no unlinking yet.** Removing the bot from the group does not unlink it: the group's row stays, the
bot hears nothing more, and in a club with the QR field every later day would be an automatic 0 that nobody
can type over (the form and the group's message then warn that no payment reached the app). To unlink, a
reviewed migration deletes that row of `payment_groups` (it needs the owner's yes, like every delete); do it
before the bot is removed. The saved payments stay, and the club's next unsaved days are typed by hand once it
has no other group.

## What is saved

- A payment needs exactly one amount, time, id and success status, and is saved
  once per sending bot and payment id. It counts when the group's source is the
  bot that sent it; otherwise it is held, shown with ⚠️, and counted when that
  bot is approved.
- What other bots write is not stored. A payment bot is the group's source or
  the bot it waits for, one named like the source, or one that has sent a payment
  there. So before a group is linked, a new service whose messages cannot be read
  leaves nothing here: `peek` shows them, and after `/start` they are flagged.
- Everything else a payment bot writes in the group is a flag: `unparsed`,
  `not_successful` or `payment_conflict` (the same payment id with another
  amount or time, or in another club's group; the first one stays).
- No customer name, phone or card is stored or logged. A flag keeps the read
  facts and the message with every letter as `x` and every digit as `#`, except
  currency and status words. People's messages are not stored.
- A group without a club keeps at most 1000 messages. The next one leaves a
  single `too_many` flag and nothing after it is stored. Linking the group
  lifts the limit; what came in between can be imported (below).
- A payment that counts never changes. When a service edits its message into a
  cancellation or sends a refund, the message is flagged and the payment **stays
  in the total**: check it by hand.

## Which day a payment belongs to

A day runs from the close of the day before to its own close, also when that is
after the club's start hour the next morning. The close is the first of these:

1. the count the entry was saved with (`Посчитать` on Daily Cash), up to its tap;
   once the next day is saved with a count, exactly where that one began;
2. the moment the entry was first saved, when that can be a close: at most 12
   hours after the day's cutoff, an hour or more after the close of the day before
   it, and before the next day has an entry. Edits never move it; deleting and
   saving again does;
3. the cutoff, the club's start hour on the next day.

**Today** is the business date until its day is closed in Daily Cash; closing it makes
the next date current at once, also before the start hour. Closed on the 26th at 23:30:
from then on `/payments` shows "Сегодня, 27 декабря (с закрытия 26 декабря в 23:30)",
`/payments 27.12` works, and Daily Cash on the 26th says what has come since and that
it counts for the 27th. Deleting the entry takes the date back. Two clubs can be in
different days; `/payments` then gives each its own date and no common total.

A day without an entry stays today after its cutoff, until it is closed: at 08:00 on
the 27th the 26th has the payments up to 08:00, in `/payments`, on Daily Cash and in the
08:00 report ("по 08:00, день не закрыт"), and the 27th has none yet. Closed at 08:00, it
ends there and the 27th begins. This lasts at most 12 hours (until 18:00) and only while
the 27th has no entry; then the 26th ends at 06:00 and is marked so.

In that time `Посчитать` on the 27th is refused and offers to open the 26th: the database
would begin the count at 06:00 (`payment_day_end`, 239), with payments that are still the
26th's. The amount can always be typed by hand and saved. A day the club did not work
needs an entry with zeros, or the 27th cannot be counted before 18:00. When the 26th was
entered after the 27th, the 27th is refused too until the 26th was counted and saved.

For a day that is over `/payments` says which close it was: `(по 09:00, 25 декабря)`, `(по 06:00, закрытия
нет)` when the day has no entry, `(по 06:00, закрыто позже)` when it was entered
afterwards or after the next day. No payment is in two days. `/payments`,
the Daily Cash card, the 08:00 report, `Посчитать` and the group's message all follow
this. A draft saved at noon is a close too: what comes after it counts for the next
date; saving the day with a new count before its cutoff takes it back.

When a club's start hour is changed, check the night around the change by hand:
closes that no longer lie inside their day are ignored, so a saved count and the
totals shown can differ by the payments of that night.

## The QR field

`docs/plans/daily-cash-qr-field.md`, migrations 243 to 248, `docs/modules/daily-cash.md` CASH-R71 to R78.
From a club's start date (`clubs.qr_income_from`) Daily Cash has a QR code amount beside Terminal, and
it is income. The app counts a day when the club has a linked payment group whose bot is known and every such
group was linked by the day's own start: then the database fixes the amount at the day's first save and nobody
can type it. Any other day is typed by the admins, 0 when there was none ("The day of a link" below).

### Switching it on for a club

Both clubs start on 26 December 2026 (migration 247, which also moved Square's link moments back a day so that the 26th is automatic).

Before the date, tell the club's admins: **from that day on Terminal is typed without Click, Payme
and Beepul**. An admin who keeps typing the slip's whole sum counts the QR money twice.

1. Migrations 243 to 248 are applied and the app of the same commit is live. Not before: an older app would
   leave the QR money out of its totals. Then reload Daily Cash on **every device that has it open**, phones and
   the club's computer: an open tab keeps the old app until it is reloaded.
2. In a club with payment groups, `/payments` shows yesterday's payments of every source.
3. Choose a business date that has no Daily Cash entry yet, best the next one, so that nobody has the
   form of that day open. A saved day never gets the field by itself.
4. The owner says yes to the club and the date. A new migration of one statement then sets it, reviewed
   and shipped like any other (it changes a row, so it needs that yes):
   `update public.clubs set qr_income_from = date '2027-01-01' where id = '<club id>' and qr_income_from is null;`
   Since 248 a page that does not show the field cannot save a new day the app counts: nothing is saved and it says to
   refresh. An edit from such a page is not stopped.
5. Reload **every device that has Daily Cash open** again, once the date is set: an open tab does not know of it, and
   an admin would type Terminal with the QR payments in it. Such a tab
   cannot save a new counted day: nothing is saved and it says to refresh (the app on a phone's home screen: close it and open it again). On the first day the field is there. After the first save compare QR with
   `/payments` for that day, and Terminal with the slip.

Moving the start to a later date, or taking it away, is possible until the first day with the field is
saved. After that leave it: the saved days keep their QR amounts, and days without the field between
them would have the payments in no total. Only maintenance can change the date: the database refuses it to
every signed-in user, the owner too, and each change is in Edit history. Do not roll the app back to a version before 248 after the start:
it could not save a new automatic day at all until a migration puts back the function of 245, and one before 243 leaves the QR money out of its totals.

Link the groups before the start date, all of them: with every group linked a day earlier, the first day with
the field is automatic. Linking one later is possible any time; the day of the link is then typed.

### What an amount covers

From the end of the day before to the save (or to the start hour, when the day is saved more than 12
hours after it or the next day has an entry); see "Which day a payment belongs to". Payments that come
later are not added; Daily Cash and the group say how many there were.

**Delete and save again.** Only the owner deletes. The amount goes with the entry, and the new save decides
everything afresh: who fills the field, and the payments of the day up to that moment. So it takes in payments
that came late, but only while the next day has no entry; once it has one, the day still ends where the next
day began and the amount is the same again. Write down cash, Terminal, card and PlayStation first: they have
to be typed again. A collected day has to be reopened before.

**Deleting is refused because the money was already spent** ("This income was already spent or exchanged":
later expenses, withdrawals or exchanges use that day's money). Do not delete those to get past it. The owner edits the
saved day instead (a collected one is reopened first):

- payments that came late, or a day that stays "not counted": add the missing sum to **Terminal** and write in the comment
  that it is QR ("+ 146 000 QR"). QR is part of what Terminal holds, so income, profit and money left are right;
  only the split between Terminal and QR is not. Every save of a "not counted" day tries to count it again, this one
  too: **look at QR after saving**, and if it has an amount now, take the sum out of Terminal again;
- a typed QR amount that is wrong: type the right one, no delete is needed. Lowering it below what was spent is refused
  as well: correct the expense or withdrawal first, if that is what was wrong.

**The day of a link.** A day is automatic only if every group of the club was linked at or before the day's own
start, the start hour on its date; not the close of the day before. Every earlier day, the day of the link
included, is typed by hand, 0 when there was none, and an empty field is refused. Examples with the start hour at
06:00: Click linked on the 25th at 15:00, or at 23:30 after the 25th was closed at 23:00: the 25th is typed, also when it is
deleted and saved again, and the 26th is automatic. Click linked on 1 December and Payme on the 20th: the 20th
and any earlier day saved now is typed. A group moved to another club or source counts as linked at that
moment. Imported history does not change this: it shows on the card and in `/payments`, and the amount is
still typed. For a typed day the card shows what the bot heard, for checking only.

When the group is linked after an early close and before the next start hour, the payments between the two are
not heard, though the next day is automatic: compare that day with the slip.

**"No online payment reached the app this day"** in the form and `⚠️ … проверьте бота` in the group: the app
counted, and there was not one payment from any source. The day can be saved with QR 0. If there were payments,
check that the bots and ours are still in the group (`/payments`), then have the owner delete the day and save it
again once the payments are there.

**"QR payments could not be counted"** on Daily Cash, in the group and in the report: the payments could not
be read when the day was saved, and its income is without them. Open the day and press "Count again"
(any save does it); if they still cannot be read it says so and the day stays not counted. A collected day has
to be reopened first, on Reports; closing a day that is not counted warns of it. A day that by the rule
above is typed by hand is never counted this way: the owner deletes the entry, and it is typed at the new save.

## Asking about a period

`/payments` in the bot's private chat takes a period, a club and a source in any order:
`/payments 02.12`, `/payments 1-25 декабря`, `/payments square декабрь`, `/payments click
2 месяца`, `/payments вчера`. Russian, Uzbek and English are read. A date without a
year is the most recent one; "2 месяца" is this month and the last one, up to now.
The answer has the exact moments it was counted from and to. `данные с 1 декабря`
means the source has no payment before that day here, not that there was none:
older ones have to be imported.

The club's group is told by the report bot (`TG-R69` to `TG-R72` in
`docs/modules/telegram-report.md`), and only when the club has a report target.

## Importing old payments

For what was announced before the bot was in the group. It is run on the owner's
Mac, after the deploy that contains migration 241 is live in production (the
migration alone is not enough: the older code would announce the imported
payments to the group) and all the groups are linked. A payment that is held in
a group nobody linked is reported as already there but is in no total until that
group is linked. The files have
customers' names in them: they stay on the Mac, outside every project folder, and
are deleted afterwards.

1. In **Telegram Desktop** (not the phone) open a payment group, then ⋮ →
   **Export chat history**. Take every tick off (no photos or files), choose the
   format **Machine-readable JSON**, the folder `Desktop/payments-export`, and **from
   30 November 2026** (1 December begins at the 30 November closing; from 31 October
   to have November too) to today. Repeat for each group. Each export makes
   its own `ChatExport_…` folder with a `result.json`.
2. Look at them. This reads the files and nothing else, no database either:

   ```bash
   npm run payments-bot:import -- ~/Desktop/payments-export/*/result.json
   ```

   Per file: the group, the first and last message, and per sender the count and
   total of each day. The payment service must be there under its own name. "Not
   read as payments" shows the other messages masked (`x` for letters, `#` for
   digits): refunds and new wordings are found there.
3. Those are normal business days, from the start hour. To see the days as
   `/payments` counts them, run this read-only query in the Supabase SQL editor
   with the club's id, save its one value as `closings-<club>.json` in the same
   folder, and add `--closings <that file>` for that club's exports:

   ```sql
   select json_build_object(
     'startHour', clubs.business_day_start_hour,
     'counts', (select coalesce(json_agg(json_build_object('date', date, 'counted_from', counted_from, 'counted_until', counted_until)), '[]')
       from payment_day_counts where club_id = clubs.id and saved_at is not null),
     'saves', (select coalesce(json_agg(json_build_object('date', date, 'created_at', created_at)), '[]')
       from daily_cash_entries where club_id = clubs.id)
   ) from clubs where clubs.id = '<club id>';
   ```

4. When the owner has agreed with the totals, save them:

   ```bash
   npm run payments-bot:import -- ~/Desktop/payments-export/*/result.json --apply
   ```

   It reads the address and the service key from the shell or `.env.local` and never
   prints the key. It prints the database, the club and source of each group, the
   days, and how many payments are new.
5. Check with `/payments` for a day, then delete the folder.

- It can be run again, and over days the bot has already saved: a payment is
  known by the sending bot and its id, is saved once, and a saved one is never
  changed. "With other facts or for another club" are payments whose id is there
  with another amount, time or club; the saved one stays.
- "Not linked to a club, or its service has not been seen yet": write `/start` in
  the group and wait for the service's first message. Nothing was saved.
- "Payments of other senders are left out": only the group's source is taken, by
  the id of its bot. When that is all of them, the group is linked to another bot.
- Nobody is told, for old days or the last seven. Refunds are not saved as
  "Сообщений на проверку": look for them in step 2.
- A file inside a project folder with git is refused, so it cannot be committed.

## When something is wrong

- **503**: the secret is missing or malformed, or the service-role environment
  is missing. **401**: the secret differs from the registered one; run `set`
  again. **500**: the database could not save a service's message or a group's new
  id; Telegram sends the update again and holds back the ones after it.
- **A wrong command** never stops the bot: it gets 👎 in the group, and the admin
  one private answer with an example. `update not read` or `command not handled`
  in the log names the error only; the command can be written again. In private:
  `private message not handled`, and a short "try again" answer. A failed
  `/payments` read is logged as `[telegram/owner-bot]`: both bots share that code.
- **`/start` in a group got no reaction**: the writer is not
  `TELEGRAM_PAYMENTS_ADMIN_USER_ID` or wrote as an anonymous admin, the command names
  another bot or was edited, or the log has `reaction not set` with Telegram's
  reason. `REACTION_INVALID`: the group allows only some reactions; allow 👍 and 👎
  in the group's settings, or go by the private answer. The link does not depend on it.
- **👎 and nothing in private**: the admin has not pressed Start in the chat with
  the bot, or blocked it (below). Open the chat and write `/start` in the group again.
- **`/payments` in a group got no reaction**: only the admin's own command in a payment group
  gets one. As for `/start` above, or the group is not linked (`command not handled` in the
  log: the link could not be read).
- **`/payments` in a group got no reply**: the writer is not an administrator of that group in
  Telegram; the same question was answered less than 30 seconds ago, or 6 were in the last
  minute; a payment group is not linked; or the log says why. `administrator not checked`:
  Telegram did not say who is one (make the bot an administrator of the group). `group not
  answered`: with `PGRST202` migration 242 is not there yet, otherwise Telegram refused the
  message (the bot may not write there). `the group is not set up for exactly one club`:
  two clubs have the same chat id in Vercel.
- **Daily Cash of a club has no `Посчитать` and no online payments**: no payment group is linked to
  it. After `/start` in its group they appear by themselves (CASH-R70). With the QR field on there is
  no `Посчитать` in any club: the amount is in the QR field.
- **The bot is silent in private**: the writer is not
  `TELEGRAM_PAYMENTS_ADMIN_USER_ID`, or the log has `private message not answered`
  (no `TELEGRAM_PAYMENTS_BOT_TOKEN`) or `answer not sent` with Telegram's reason
  (`403` or `chat not found`: they have not pressed Start in the chat, or blocked the
  bot). Groups are linked and payments saved all the same.
- **A page failed and the owner was not told**: the switch in Settings → Telegram is off; the page was
  told of before that business day (`select * from page_failure_notices`); or the log has
  `[telegram/page-failure]` with Telegram's reason (`owner not told`: as above, they have not pressed Start
  or blocked the bot). A message nobody got is tried again at the page's next failure. A chart that did not load is never announced.
- **`Посчитать` says to close another day first**: that day has no entry, see "Which day a
  payment belongs to". Close it, or type the amount by hand.
- **A terminal report photo got no reply**: the caption is not one of the forms above, it was a
  file or forwarded, or the group is not in `TELEGRAM_*_CHAT_ID`. "Сейчас не получается
  прочитать": `no model is configured` in the log (`GEMINI_API_KEY` is
  missing; a key of Groq does not help, as no photo goes to it) or `photo not handled` with the database's code.
  Otherwise `unsure_reason` of the photo's row says why: `no_report`, `readings_differ`,
  `no_answer` (the log names the models that failed), `not_confirmed`, `shift_open`, `no_amount`, `no_close_date` (it is not known
  whether the report was closed before the club's start, or its closing was seen but not read alike: then the log has `closing not read alike`), `no_file`
  (`photo not downloaded` in the log), `already_counted`, `before_start` (its reports are of the days typed by hand), `too_many`, `cut_off` when the run
  was cut off and the group was told so, or `not_finished` when it was cut off or failed and the message did not come again.
- **A button does nothing**: the webhook does not ask for `callback_query` yet; run `-- set`.
- **No payments at all**: `-- info` shows the address and Telegram's last error.
  Then check that the bot is an admin and Bot-to-Bot mode is on.
- **"Сообщений на проверку"**: the log line `[telegram/payments-bot] message to
  check` has the reason, bot id, chat id and message id. The `shape` of the flag
  shows how the message was built. A new wording of success or a new format is a
  change of `words.ts` or `read.ts` with a test; saved flags are not read again.
- **"разные номера сервиса"**: one group carries two numbers of one service, so
  one may be another club's place.
- **The report has no line**: nothing was announced that day, or the read failed
  (`online payments unavailable` in the log). To take the line out for good,
  remove the two `onlinePaymentsLines` calls in `dailyFinanceReport.ts`.
- **The group got no message about a day**: look for `[telegram/payment-day]` in
  the log. A waiting row of `payment_day_messages` goes with the next hourly
  run; one with `claimed_at` and no `settled_at` was perhaps sent and is left
  alone.
