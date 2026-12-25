# Second push: /payments periods and past payments

On top of `docs/plans/click-payments-bot.md` (migrations 238 to 240, live). One
slice: it ships as a whole and changes nothing until a period is asked for or an
import is run.

## Goal

The owner asks his private bot about any day or period ("2 december", "1-25
december", "2 month") and gets the online payments, counted from closing to
closing. Payments announced before the bot was set up are brought in from
Telegram Desktop's exports, so December is complete from its first day.

## Placement

- `/payments` stays the one place for online payments. Without a period its
  answer is as before. No page, card or button is added.
- The import is a script on the owner's Mac (`npm run payments-bot:import`), run
  a few times in all. It has no route and no button.

## /payments periods

- Forms, in Russian, Uzbek (both scripts) and English, any order, with or without
  a club and a source: today, yesterday; a day (`02.12`, `2/12`, `02.12.2026`,
  `2026-12-02`, `2 декабря`, `2december`, `2-dekabr`); a range (`01.12-25.12`, `1-25
  december`, `с 1 по 25 декабря`, `1-dekabrdan 25-dekabrgacha`); from a day until now
  (`с 1 декабря`); a month (`12.2026`, `декабрь`) or a range of months; `2 месяца`
  (1 to 24), this and last month.
- **"2 месяца"** is this month and the one before it, up to now.
- **No year**: the most recent such day or month that has begun. Two ends out of
  the year's order either go over New Year or are written the wrong way round: the
  shorter period is taken. The answer always has the exact dates.
- **Reversed**: swapped. **Still running**: up to now. **No such date**, **not
  begun yet**, **anything else**: a short Russian help with examples and no read
  of payments. Nothing is guessed: a word that is no club, source or period of the
  asker's makes the whole command unknown, and so does a sentence with a gap (`до
  25 декабря` does not say from when).
- **One message**: the total and each source of all clubs together, then each
  club with its total, sources and the exact moments it was counted from and to.
  Days are listed for 2 to 14 days; longer periods name the days that ended at
  the start hour instead of a closing (more than five: only how many). Should it
  ever pass Telegram's 4096 characters, the days go first.
- **No data** is `нет данных`, never 0. When a source's first payment is after the
  period's first day, its line says from which day there are payments.
- No total of all clubs when one could not be read, or when "today" is another
  date in one of them.
- Source without a club: the clubs that have it. Held services, flagged messages
  and groups without a club have no source, so they are shown only without one.

## Data (migration 241, additive)

- `get_online_payment_totals(club, from[], to[], imported_before[])`: count and
  sum per range, source, group and service number, as one JSON value. The API's
  1000-row cut cannot reach it, and a period and its days come from one read, so
  the days add up to the period. Every figure of online payments now uses it (the
  report line, the count on Daily Cash and the group's message too).
- `monitored_payments.imported_at`: null for a payment the webhook saved.
- `payments_bot_import(chat, service, payments)`: the sibling of
  `payments_bot_save` for past payments. Same lock, same key, the club and source
  of the group's link. It only adds payments: a saved row, held or counted, is
  never touched, and no service, link, flag or message is written. Service role only.

## Import

- Exports start on 30 November 2026 (1 December begins at the 30 November closing),
  or 31 October if the owner wants November. Steps: `docs/runbooks/payments-bot.md`.
- The webhook's reader, over the export's messages. The sender is `from_id`
  (`user<id>`), the group is `id` with what bots see before it (`-100…` for a
  supergroup). A text in parts is joined first.
- **Dry run is the default and offline**: the database modules are loaded only
  after `--apply`. It prints totals per sender and day and the unread messages by
  masked shape. Days end where the club closed them only with a `--closings` file;
  otherwise they are normal business days, and it says so.
- `--apply` saves only the messages of the bot that is the group's source, and
  nothing for a group that is not linked or still waits for its bot.
- **Nobody is told.** The import queues nothing. The hourly check for late payments
  (last 7 days) compares what the group was told with what the same time has now;
  what was imported after the group was told is left out of that comparison.
- No names, phones or cards are printed or saved, and no error quotes the file. A
  file inside a git checkout is refused; `.gitignore` has the usual export names.
- Refunds and unread messages of an export are counted in the dry run, not saved
  as flags: a person has looked at them there.

## Also in this push

- A payer's surname such as "Кутилов", "Провалов" or "Возвратов" does not read as a
  refusal: after 👤 or a label (`Плательщик:`), and on a line that is nothing but a
  name. A whole refusal word ("Возврат") refuses there too.
- The two real sender ids are out of `docs/plans/click-payments-bot.md`: the
  services are known by what is saved in `payment_services`.

## Tests

`paymentsRequest.test.ts` (every form, wrong dates, no guessing, random text),
`payments.test.ts` (answers, two months within one message),
`paymentsHistoryMigration.test.ts` (4000 payments, days against the period on
generated weeks, import twice, over live payments, before and after linking,
nothing else written), `paymentDayDelivery.test.ts` (no late message),
`historyExport.test.ts`, `historyImport.test.ts`, `scripts/paymentsBotImport.test.ts`
(the script itself), `read.test.ts` (surnames). `e2e/`: unchanged.

Module requirements: TG-R62, R67 and R71 changed; TG-R73 to TG-R75 added.

## Risks and open points

- No real export has been read yet. The dry run is the check: the sender id it
  prints must be the one saved for the group, and its unread count close to none.
- A group that became a supergroup can have two histories; Telegram Desktop
  exports the older one under its old id, which is not linked. Such a file is
  refused by `--apply`.
- Changing the Terminal amount of an old day after the import tells the club's
  group about that day, as for any day with payments (TG-R70).
