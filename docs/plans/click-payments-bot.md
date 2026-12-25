# Payments monitor bot: online payment totals per day

Consolidated on 25 December 2026 from seven rounds with the owner; this text
replaces every earlier revision. The owner's asks: a separate bot that only
monitors the payment bots' messages; both clubs, configurable with `/start
square` / `/start algoritm`; all three groups (Click, Payme, Beepul); "generic
reading"; a message to the club's group when the day is closed; a Calculate
button in the Terminal field.

# Slice 1: read, link, total, show

## The bot

`@hoggish_hisobchi_bot`, the owner's own. It only reads groups and never sends
anything, anywhere. Webhook `POST /api/telegram/payments-bot`. Environment:

- `TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET` and `TELEGRAM_PAYMENTS_ADMIN_USER_ID`
  (the one Telegram user who may link groups), read by the app.
- `TELEGRAM_PAYMENTS_BOT_TOKEN`, read only by the script.

No chat ids, sender ids or per-service variables.

## Example messages (three services, one reader)

```
🟢 PIXEL GAME CLUB (105179)      📍 PIXEL GAME CLUB               🔷 <merchant> - PIXEL GAME CLUB (11246)
🆔 5500000001                    🧾 1832                          👤 <customer name, sometimes>
📱 +998*****0001                 💳 000000******0002              📱 998*****0003
💳 000000******0001              🇺🇿 30 000,00 сум                💳 000000******0003
🇺🇿 400,000.00 сум               🕓 21:37:50 25.12.2026           🇺🇿 50 000.00 UZS
🕓 21:15:35 25.12.2026           🆔 6b0000000000000000000001      🕓 21:19:41 29.10.2026
✅ Успешно подтвержден           ✅ Успешно оплачен               🆔 01M00000000000000000000001
                                                                  ✅ Успешно оплачен
```

## Generic reader (pure, `src/lib/telegram/paymentsBot/read.ts`)

Finds facts by meaning in any line order; unknown lines are ignored.

- **Amount:** the number directly before a currency word (`сум`, `сўм`, `so'm`,
  `UZS`). Thousands by space, NBSP, narrow NBSP, comma or dot in groups of
  three; decimals only as a last separator with exactly two digits. Anything
  ambiguous is refused.
- **Time:** `HH:MM[:SS]` with `DD.MM.YYYY`, either order, Asia/Tashkent; never
  the arrival time.
- **Payment id:** the 🆔 line, 6 to 64 letters or digits. Never a phone, card or
  🧾 line.
- **Service number:** digits in brackets on the first line, optional.
- **Status:** one closed list of success phrases (`успешно оплачен`, `успешно
  подтвержден` and their feminine and neuter forms). Any negation or word of
  cancelling, refund, failure or waiting anywhere wins over it.
- **A payment needs exactly one amount, one time, one id and one success
  status.** Anything missing, doubled or conflicting is a flag, never a guess.
  No AI: the same text always gives the same answer.

## Services (the senders)

`payment_services`: the sending bot's Telegram id (primary key), `name`,
`approved_at`, `approved_by`. A service is its sender id, never its display name.

- Messages count only from bots, in a linked group, from an approved service.
- A new sender's readable payments are saved but **not counted**, and shown as
  `⚠️ Новый сервис «<name>»: N платежей на X, не учтено`. The admin's `/start
  <club> <source>` in that group approves it, so a fourth service needs no code.
  Approving counts its saved payments.
  The first time a new service is seen, the owner bot tells the admin once,
  privately, what to send (an outbox row, sent after the save, never failing it).
- No sender ids in code, environment or migrations: the admin's command names the
  service (below).
- Messages from people are never stored, nor other bots' chatter: only the group's
  source or awaited bot, one named like the source, or a bot that has sent a payment
  there can raise a flag.

## Linking a group

`/start square` in the group (also `/start@hoggish_hisobchi_bot square`; a
command for another bot is ignored).

- Only `TELEGRAM_PAYMENTS_ADMIN_USER_ID`, and only when that account is linked to
  an owner of that club (190). Not anonymous admins, channels, bots or forwarded
  messages; nobody else gets an answer. Unset id: nobody can link; payments still
  save.
- The word is matched among that owner's clubs against every name a club has: each
  word of the club's name (`Pixel Gaming (Square)`), its public address slug
  (`algoritm`) and its branch name in any language and script, with `algorithm`
  and `алгоритм` as spellings of `algoritm`. A word two clubs share (`pixel`,
  `gaming`) matches neither. Exactly one match, or no change. Same in `/payments`.
  (Migration 178 named the branches "Амир Темур" and "Чиланзар", so the branch name
  alone is not enough.)
- **A second word names the source** (the owner: "to know where the money is
  coming from"): `/start@hoggish_hisobchi_bot square beepul`, in either order. Any
  new word of 2 to 20 letters or digits, no fixed list, escaped in messages. It
  is the label in every total, message and the form.
  - One source per group (`payment_groups.source`). Each payment stores the
    label it was counted under; a changed club or source is for new payments
    only. Held payments get both when they are approved.
  - It approves the bot in that group whose display name or username contains
    the word, case aside (`CLICKUZ`, `PaymeBusinessNotifier`, `Beepul Info`),
    already seen or posting later, and then only by a readable payment. The admin
    is told privately which bot it was (name, username), as it was only picked by
    a word. From then on its id counts, not its name.
    Another bot in the group stays held. Two matching: nothing changes.
  - A word contradicting a payment bot already seen there (`payme` in CLICKUZ's
    group) links nothing, and the answer explains.
  - Left out: the one payment bot already seen there gives the label, otherwise
    nothing is linked and the answer asks for the source.
  - Duplicates are told by sender id and payment id, never by the label.
  - The answer names group, club and source, and `✅ бот найден` or `⏳ жду
    первое сообщение`.
- The answer goes through the owner bot to the admin's private chat.
- `payment_groups`: chat id, club, who, when. One club per group, many groups per
  club. First link: rows of that group with no club get it, in the same function.
  Another club later: new payments only; a payment's club never changes again.
  A save and a link at the same moment must not lose the club (lock; test).
- A supergroup migration moves the link and the held payments to the new chat id,
  also when that id was already linked by hand.
- A group without a club stores at most 1000 messages, then one flag: strangers
  can add the bot to their own groups. "Allow Groups" is turned off in BotFather
  once the bot is in the payment groups.

## Data (migration 238, additive, re-runnable, style of 190)

`payment_groups`, `payment_services`, `monitored_payments` (club null until
linked, service id, payment id, amount, paid at, service number, chat and message
ids, received at; unique on service and payment id) and `payment_message_flags`
(reason `unparsed`, `not_successful`, `payment_conflict`; recognised facts;
masked shape; unique per message and edit).

- RLS: owners read their own club's rows; browsers write nothing; the service
  role inserts. A database rule allows one change to a payment: no club to a club.
- The same payment again with other facts or in another club's group: flag, keep
  the first.
- **No customer data anywhere** (tables, logs, script output): no name, phone or
  card. The shape keeps only punctuation, emoji, currency words and known status
  words; every other letter becomes `x` and every digit `#`. Logs carry reasons
  and ids only.

## Webhook

503 missing or malformed configuration, 401 wrong secret (one shared
constant-time check with the owner bot), 500 when a save failed so Telegram
retries, otherwise 200. Reads `message` and `edited_message`; saving is
idempotent.

## Wrong commands

The owner (26 December 2026): a wrong command must not make the bot fail or crash.

- Both webhooks answer every update 200; 500 only when the database could not save a
  service's message or a group's new id. Telegram holds back the updates after a
  failed one, so nothing else may fail: what cannot be parsed is logged without its
  text, a service's message the reader fails on is kept as a flag, and a `/start` that
  fails is answered privately with a request to write it again.
- In a payment group the bot is always silent. The admin's wrong `/start` gets one
  short private answer with an example; anyone else's, an edited one, a photo, a
  sticker or a service message gets none.
- `/payments` with words that are no club of the asker's, a date or a month too for
  now, answers with the forms that work.

## Totals: one use case for everything

`src/lib/usecases/onlinePayments.ts` over a repository and pure sums in
`src/lib/calculations`: per service, total, flags, unapproved, and (only for the
clubs in `TELEGRAM_REPORT_TARGET_ENV`) unlinked groups. One calendar
(`paymentCalendar`, slice 2) gives a day's range.
Never part of income, profit or any other figure.

- **Owner bot `/payments [square|algoritm]`**, linked owners, own clubs: today,
  yesterday, month so far (`данные с <date>` when they begin inside it), each
  service and the total; a combined total with two or more clubs. One failing
  club does not hide the others, and then there is no combined total.
- Each day follows slice 2's rule. `/payments` shows where a day ended (`Вчера, 24
  декабря (по 09:00, 25 декабря)`) or the mark of rule 3.
- **The 08:00 report** normally waits for the day's entry. Sent without one, it counts
  to the cutoff, as `/payments` does at that moment, and says so: `📲 Онлайн-оплаты по
  06:00, день не закрыт: …`. Up to now would put the morning in two days at once.
- **08:00 report line**, caption (after the money whereabouts lines) and text, not
  the image: `📲 Онлайн-оплаты за день: 666 000 UZS (Click 470 000, Payme
  146 000, Beepul 50 000)`. Removable in one step (one getter, one optional
  field, one line file). A failed read or an older database: logged, left out.
  In the caption the `⚠️` lines collapse to one short line placed last, before the
  review digest's line, for which room is kept, and the
  sources give way first when Telegram's 1024 characters are short; the text and
  `/payments` keep the details.
- Approved services linked to the club with nothing that day: `нет данных`, never
  0. No rows at all: no report line. `⚠️` lines for flags, new services, unlinked
  groups, and a group whose service sends more than one service number.

## Script

`npm run payments-bot:webhook -- info | peek | set`; `peek` is `getUpdates`
without an offset, prints ids, types and masked shapes, refuses while a webhook
is set; `set` refuses to replace another URL without `--replace`.

## Tests and docs

Reader (all three examples, every separator, refund and negation words, two
amounts, missing facts, a customer name never leaking; only invented names in fixtures), webhook, linking and
approving, permissions, every alias, race, totals, report line, `/payments`,
script, migration text, architecture guard. `docs/modules/telegram-report.md`
(TG-R61 on), `docs/runbooks/payments-bot.md`, `AGENTS.md` row, `.env.example`.
`docs/agents/database.md` lists the four tables.

Live test, 25 December 2026: a real Payme message (sender id 990944997,
`PaymeBusinessNotifierBot`, `is_bot`) reached the bot as an admin with
Bot-to-Bot mode on and privacy off, all fields readable. A real Click
message (sender id 118365835, `@clickuz`, successful) followed the same day at
22:32:50, all fields readable too. Beepul is known from its example only.

Click was the condition for committing, applying and registering; it is met. The
rest goes by the review and push rules.

---

# Slice 2: counting a day, and the Посчитать button

## How closing works today

"Closing" is saving the day's one `daily_cash_entries` row (cash, terminal, card,
PlayStation, comment; the bar is separate). The first save is a browser insert
(CASH-R26), edits go through `PATCH /api/daily-cash`. It may be saved before the
business day ends or the next morning. Owners edit until the day is collected
(097) and may delete; admins edit for 15 minutes.

## One boundary per club and day

The owner's rule (26 December 2026, replaces the earlier one): day D runs from the
close of D - 1 to the close of D, also when that is after the morning cutoff. "2
December is from the club cash closed on 1 December till 2 December's closing."

`close(D)` is the first of these that applies:

1. **A saved count.** Where the saved count of D + 1 began (`counted_from`), else
   D's own saved `counted_until`.
2. **The first save of D's entry** (`daily_cash_entries.created_at`), when it is a
   believable close.
3. **The normal cutoff**, D + 1 at the club's start hour. The day is then marked:
   `по 06:00, закрытия нет` without an entry, `по 06:00, закрыто позже` with one.

A close is **believable** when it is after D's own normal start and at most
`LATEST_CLOSE_HOURS` (12) after D's cutoff. A first save must also be at least
`SHORTEST_DAY_HOURS` (1) after the close of D - 1 and before that of D + 1, whenever
those have one. Two days entered one after the other therefore both fall back to
their cutoffs; so does a day entered days later. Saved counts are never moved by a
first save: the save gives way.

D's payments are `[close(D-1), close(D))` by payment time, so each payment is in
exactly one day, whatever order days are closed, deleted, moved or saved again in.
Every reader gets this from the one calendar (`calculations/paymentDays.ts`), the
database the same from `payment_day_end`. A day's close depends only on the entries
and counts from D - 1 to D + 2, so a long range is one read of each.

- **A saved count is never touched.** What D + 1's saved count began from still ends
  D, whatever is counted, deleted, moved or saved again on D. The database refuses a
  count that overlaps any other day's saved one, under one lock per club, when it is
  made and when it is saved.
- A new count begins at the close of D - 1. D's own first save plays no part in
  that, or a count could be refused by the very save that names it.
- **A tap ends at the tap**, also after the cutoff while D has no entry. After the
  cutoff, a day that has its entry is closed already: a new count of it ends at that
  close, so an edit the next day takes nothing from the next day. A tap too late to
  be a believable close ends at the cutoff.
- Table `payment_day_counts` (next free migration, additive): club, date,
  `counted_from`, `counted_until`, who, when, the totals per service, `saved_at` null until final.
  No browser writes.
- An unsaved count changes nothing for any other reader.
- What `created_at` is: the database's `now()` at the insert. Edits and a changed
  date keep it (`keep_daily_cash_entry_origin`, 084), so a moved entry brings its
  first save along. Deleting and saving again gives a new one. A hand-made browser
  insert can set it (084 fixes only updates); the app never does, and the limits
  above bound what it could move.
- A first save takes no lock and names no new column. When it moves the close of D,
  a count of D + 1 that is not saved yet is refused at its save and taken again; a
  saved one stays, and D ends where it began.
- An entry saved in the evening as a draft closes the day at that moment: later
  payments are the next day's, unless the day is counted again before the cutoff.

## The button

- Beside the Terminal field, `Посчитать` (uz, en too), only where Terminal shows
  (CASH-R22), disabled while saving or locked.
- `POST /api/daily-cash/online-payments` `{clubId, date}`: `auth.getUser()`, a
  member of that club with the `daily_cash` feature, a date not after business
  today. Returns the count's id, each service's total and number, the moments
  counted from and up to. No payment rows. Another club: refused, nothing revealed.
- The total goes into the field as if typed, rounded to whole UZS; the breakdown
  and both moments show under it. Nothing is saved until Save Entry. The field stays
  editable (bank card machine money).
- An amount already there is never lost silently: Replace, Add to it, or Cancel;
  nothing is asked when it equals the total.
- What Terminal already holds of the online payments is kept apart from the count:
  the total the form filled in, or after a reload that of the count the entry names.
- **One rule for Add** (`withOnlinePayments`), and unknown means no Add:
  - the known part is not above Terminal: Terminal - that part + the new total
    (616 000 + 34 000 saved, new total 700 000: 734 000);
  - no count was used for the day, in this form or in the entry: Terminal + total;
  - anything else: only Replace or Cancel, with the online total shown. That is an
    amount below its count, cleared and typed anew after a count, changed by hand
    after it, saved without a count although the day had been counted before, or
    left from a refused count.
- A collected day, or an entry this role may not edit, is refused as the save would.
- No payments, no linked group, or any service unreadable: the field stays, the
  reason is shown, no count is kept. Never fill 0.
- Not counted things (flags, a new service) are mentioned under the field.
- An answer that arrives after the date or club changed is dropped.

## The save names its count

- Nullable `payment_count_id` on `daily_cash_entries`, sent with the insert or the
  PATCH only when a count is in use, so other saves are today's write and work on
  a database without the column. Only a named count becomes final, in the save's
  transaction. Nothing is matched by person or time, so an abandoned tap can never
  attach to a hand-typed save.
- While Terminal holds a count's money the save names that count, or those payments
  would be the next day's too. The form drops the id only on Reset, a change of date
  or club, or a cleared Terminal; editing the amount keeps it.
- The database checks that it is this club's, this date's and unsaved; otherwise
  the save is refused with its own error. Save then stays blocked until a new count
  succeeds or the person types an amount of their own.
- A count that cannot be taken again at Save stays in use: nothing is saved the first
  time, and the next Save names it as it is.
- A save that changes Terminal without a count makes the entry name none (a trigger);
  the next count then offers no Add. A save sent again with the count the entry
  already names, but another amount, loses the name too; only Add is lost by it.
- A count older than 15 minutes is taken again before Save: same total goes on, a
  different one is shown and confirmed. A Terminal typed below the earlier total is
  saved as typed, without a count, and the person is told.
- Payments between tap and save go to the next day. An edit naming no count keeps
  the boundary. Deleting the entry, or moving it to another date, removes the
  count of the date it leaves.
- Nothing ever writes the terminal amount except the person's save.

Tests: exact edges, double tap, two closes in a row, out of order, tap after
cutoff, a close at 09:00 the next morning, days entered together or days later,
missing days, random weeks of all of it in SQL and TypeScript alike (every payment
in one day, nothing refused that should not be), save without the button, edit, delete and save again, another person
saving, a save hours later, an abandoned tap then a hand-typed save, a count of
another club, date or already used, replace, add, cancel, empty, failed, stale
answer, access. `docs/modules/daily-cash.md` gets new requirement IDs.
`src/messages/*.json` hold someone else's edits: only add keys, in the Daily Cash
section.

---

# Slice 3: the message to the club's group

Sent by the report bot to `targetChatId(clubId)`, so Square's goes to Square's
group and Algoritm's to Algoritm's. The owner: tapping Посчитать sends it.

| When | What is sent |
|---|---|
| First count of a day | The full message |
| Counted again, same totals | Nothing |
| Counted again, other totals (also the automatic recount) | The full message, marked `🔄 Обновление` |
| Saved, Terminal equals the count | Nothing more |
| Saved with another Terminal amount | One short message: saved Terminal and the difference |
| Saved without a count | The full message plus Terminal and the difference |
| Edited later so that Terminal or the date changes | The short message, marked `🔄 Обновление` |
| Payments arrive later that were made in the time the group was told about | One `🔄 Обновление` once the business day has ended, with what was added; not one per payment |
| Only a boundary moved | Nothing |
| No linked group, or nothing to count | Nothing in the group; at the button the form says so |

```
💳 Онлайн-оплаты за 25 декабря
🔵 Click: 470 000 UZS (3 платежа)
🟢 Payme: 146 000 UZS (4 платежа)
🟣 Beepul: нет данных
💰 Всего: 616 000 UZS (7 платежей)
🕓 С 06:00 до 23:40
```

Short: `🏧 Терминал в кассе: 650 000 UZS` and `⚖️ Терминал − онлайн: +34 000 UZS`,
neutral words only: the rest may be bank card machine money. No customer data.

- An outbox: a row per message, written in the same transaction as the count, or
  by the trigger on `daily_cash_entries`. It never fails or slows the tap or the
  save. The two-tap race makes one message.
- What came late is found in the very range the group was told (`counted_from`,
  `counted_until` of its message), so a close that moves is never taken for payments.
- Totals Telegram refused for good are not asked for again every hour.
- Sent at once after the answer (`after`; for a browser insert the page asks for
  it like `announceActivity`), retried by the hourly report run. Claimed first,
  released only on a certain failure, never resent when its fate is unknown.
  Reuse the 183 mechanism where it fits.
- `telegram-report.md` requirements. Tests: every row of the table, both clubs'
  groups, races, failures and retry.
