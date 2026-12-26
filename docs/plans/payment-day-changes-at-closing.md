# The payment day changes when Daily Cash is closed

## Goal

The owner, 26 Dec 2026: "Bot should change day once the daily cash in the app
closed by the admin. That marks a new date for the bot too."

Closed = the day's Daily Cash entry is saved for the first time (or saved with a
count from Посчитать), as in CASH-R60. Where payments are split already follows
it. Which day is **today** does not: it is the club's business date, which
changes at the start hour (06:00). So today:

- Closed at 23:30: until 06:00 `/payments` shows a finished "Сегодня, 26.12",
  the payments after 23:30 are nowhere, and `/payments 27.12` is "in the future".
- Not closed by 06:00: the bot starts the 27th by itself, and the payments since
  06:00 move back to the 26th when the admin closes it at 08:00.

## Rule

One function in `src/lib/calculations/paymentDays.ts` gives the club's current
payment day at a moment. Everything about online payments uses it.

1. The day the club is in stays current until it is closed. Closing it makes the
   next date current at once, also before 06:00.
2. A day not closed at its cutoff stays current, and takes the payments up to now,
   until it is closed, for at most `LATEST_CLOSE_HOURS` (12) after the cutoff.
   Then nobody will close it believably: it ends at its cutoff as now, and is
   marked so. The same when the day after it already has its entry.
3. A day with an entry that does not tell when it was closed (`later`) ends at its
   cutoff as now.
4. Closing never moves a day more than one date ahead of the business date.
5. Every payment stays in exactly one day at any moment asked for.

Only online payments change. The business date of every other figure, the Daily
Cash form, its date limits and the reports' dates stay as they are.

The database rule (`payment_day_end`, 239) decides about saved counts only and stays
as it is: for a closed day both rules give the same moments. Prove it with a test
over the cases in `paymentDays.test.ts`. If a count could be refused, or could
begin at another moment than what is shown, stop and report it instead of adding
a migration.

## Where it shows

- `/payments` without a period: today = the current payment day of each club,
  yesterday the day before it, the month up to it. Its line says since when it
  counts ("с закрытия 26.12, 23:30").
- `/payments` with a period: "сегодня", "вчера", open ends, "future" and the guess
  of a missing year or month count from the current payment day too.
- Clubs may be in different days: each has its own date, and the text for all clubs
  together must not present two dates as one day.
- The Daily Cash card (docs/plans/daily-cash-online-payments.md): when the picked day
  is closed and the next one is already current, a line under it gives the payments since
  the closing and the date they count for. The month list includes that day.
- The 08:00 report keeps its date. A day still open at 08:00 is counted up to that
  moment and still says that the day is not closed.

## Tests

Closed before midnight, between midnight and 06:00, after 06:00; not closed until 18:00
and after; two clubs in different days; closed with and without a count; an entry deleted
and saved again; month and year ends; the first day ever; payments at the exact closing
moment; the sum over days equals the total; the wrong-command cases still answer.

## Docs in the same commit

`docs/modules/daily-cash.md` (CASH-R60 and the card's requirements),
`docs/modules/telegram-report.md`, `docs/runbooks/payments-bot.md` ("Which day a
payment belongs to").

## Status (26 December 2026)

All five rules are built, without a migration. Two things follow from the database rule,
which stays as it is (`payment_day_count_fits`, 239):

- It takes a count of the 27th from 06:00 while the 26th is still open, where the app shows
  the payments since 06:00 in the 26th. So Посчитать refuses the 27th in that time and offers
  to open the 26th (CASH-R69). Saving by hand is never held up, and then the 26th ends at 06:00.
- It believes a first save of the 26th without looking at the 27th's. The app now does too: closed
  by hand at 09:00, the 26th ends there also when the 27th is entered at 09:30 (both used to end
  at their cutoffs). Only a 26th that was entered after the 27th ends at its cutoff in the app and
  not in the database, so the 27th is counted only once the 26th was counted and saved.

So every count begins and ends where the app shows its day at that moment. The one exception is
wanted (CASH-R56, R60): a day closed before its cutoff can be counted on up to now until then,
and saving that count closes it again. Proven over generated weeks, also at 06:00 and at the end of
the twelve hours, by `paymentDays.test.ts` and, against the database's own functions, by
`paymentDayMigration.test.ts`.
