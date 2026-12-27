# QR on its own wherever income is split by payment method

The owner, 27 December 2026, about the 08:00 report's "Оплаты за день" with one card
"Терминал и QR" (898 500): "qr code is not separate here fix it."

Follows `daily-cash-qr-field.md`. No migration, no change of any total or of `QR_MONEY_METHOD`:
QR money stays part of Terminal's money left (what may be spent, collected, exchanged, withdrawn).

## Rule

Where a day's or period's money is listed by payment method, QR has its own line or card beside
Terminal, and Terminal is without it. Expenses, exchanges and debt payments of that method stay on
Terminal, so QR's "out" is 0 and Terminal may be below 0: shown as it is. Terminal + QR = the figure
shown until now. No QR amount (days before the field, a day not counted): exactly as before.
QR amount 0 on a day with the field: its card or line is there with 0 in the report.
The figures come from the shared calculations: one pure function in `calculations/qrMoney.ts` (or
beside it) splits a method's figures; no component or Telegram file subtracts by itself.

Stays shared, as it is money left: Reports' method cards and "Where the money is" (they already say
how much of the income is QR), MethodDaysModal, collecting and closing dialogs, the owner bot's
`/today` and its buttons, the reserve, exchanges, the month image's "Где деньги клуба" and its text
lines, the assistant.

## Changes (one slice)

1. 08:00 report, day image and text ("Оплаты за день"): cards/lines НАЛИЧНЫЕ, ТЕРМИНАЛ, QR-КОД, КАРТА,
   PLAYSTATION, QR right after Terminal, own colour and a QR glyph in the style of the others; each with
   its amount, приход, расход, (обмен) and percent of the day's income. The percents add up to exactly
   100 (largest remainder; ties to the earlier card), when there is income. Five cards must still fit:
   no overlapping or cut text with 8-digit amounts. The text line "из них QR" in a method's приход goes.
   A Terminal that the club does not use and that had nothing but QR has no card of its own.
2. Reports day header chips (`dayHeader`) and `DayBreakdownModal`: a Terminal chip and a QR chip, each
   opening its entries; the QR one the day's income entry with the QR amount. Method filter unchanged
   (Terminal keeps QR with it).
3. Reports entry sheet (`EntryDetailsSheet`): a Terminal row and a QR row with their own amounts and
   shares, instead of one row with the split under it. Collect, reserve and "to collect" work on the
   shared money exactly as now: no change of what is collected or how much; where such an action or
   offer covers both, its words name both ("Terminal + QR code"), so an offer of 898 500 never stands
   unexplained beside 120 000. Also right when Terminal itself is 0.
4. Financial analysis, `PaymentMethodFlow`: money in of the method holding QR as two bars, Terminal and
   QR code; "spent" and "left" shared under the shared name.
5. "День собран" notice (`buildDayCollectedNotice`): Терминал and QR-код on their own lines (it lists
   the day's money as the Reports day header does); the collected total line unchanged.
6. Search the rest once more for a combined figure and split it or note here why it is shared.

Skeletons follow any changed shape. New words in en, ru, uz together. Unit tests for the split (no QR,
QR 0, expenses above Terminal, Terminal not enabled), the percents (26 December Square: in 1 848 000 /
120 000 / 778 500; net 1 368 000 / 120 000 / 778 500), and each changed place; e2e only where a spec
asserts the old text.

Modules edited in the same commit: telegram-report (TG-R83 and the day section's row), reports (REP-R98,
the day header and entry sheet rows), financial-analysis (FA-R44), daily-cash (CASH-R73), the day
collected notice's row; `docs/agents/domain-finance.md` if it says otherwise.
