import { z } from 'zod';

/** What the model is asked to copy from the terminal's screen. The seller's name is not among it. */
export const TERMINAL_REPORT_SYSTEM_PROMPT = `You copy figures from a photo of a card payment terminal's screen. The screen is in Russian and shows cash register reports ("Z Отчет", "X Отчет", "Отчёт"). The figures are used in accounting: a missing value is fine, a guessed or calculated one is not.

Rules:
- Copy only what is printed and clearly readable. Any value that is not on the screen, is cut off, blurred, or hidden by glare is null.
- Never calculate a value, and never fill one in from another line.
- Amounts are whole sums. Spaces separate thousands: "1 234 500" is 1234500. Leave out "+" and "сум". A printed 0 is 0, not null. Copy every digit; do not round.
- terminalNumber: the long number at the top of the screen beside "Назад". Digits only.
- One item in "reports" for each report on the screen. Leave out a report cut off by the edge of the screen or of the photo, when its number or its card figures are not fully visible.
- If the photo shows no such report, "reports" is empty.

The screen has one of two layouts.

1. A list of reports: a card for each report under a date heading.
- reportNumber: the number after "Отчет №". kind: "z" for "Z Отчет", "x" for "X Отчет".
- openedAt: the clock time beside "Открыт", as HH:MM:SS. The list does not show its date.
- closedAt: the clock time beside "Закрыт" with the date of the heading above the card, as YYYY-MM-DDTHH:MM:SS; only HH:MM:SS when that heading is not visible, not fully visible or has no year. Never fill in a year or a date yourself.
- The row "Продажи" is sales and the row "Возвраты" is returns. The column "Наличные" is cash and the column "Безналичные" is card. So cashSales, cardSales, cashReturns and cardReturns are the four cells.
- totalReceived, grossCash and grossCard are null.

2. One report, "Отчёт №" and lines of figures, often scrolled so that only the lower part is visible.
- kind: only when the screen says X or Z, else null.
- The block "Продажа" is sales and the block "Возврат" is returns; in each, "Наличные" is cash and "Безналичные" is card. When the sales block is scrolled out of view, cashSales and cardSales are null.
- totalReceived: "Всего получено". It is cash and card together: never copy it to cardSales.
- openedAt and closedAt: "Время открытия" and "Время закрытия", as YYYY-MM-DDTHH:MM:SS.
- grossCash: "Гросс итог наличные". grossCard: "Гросс итог безналичные".`;

export const TERMINAL_REPORT_REQUEST = 'Copy the reports on this terminal screen.';

const amount = z.number().nullable();

/** One photo as the model answers it: the header's terminal number once, then its reports. */
export const terminalReportPhotoSchema = z.object({
  terminalNumber: z.string().nullable(),
  reports: z.array(z.object({
    reportNumber: z.number().nullable(),
    kind: z.enum(['x', 'z']).nullable(),
    openedAt: z.string().nullable(),
    closedAt: z.string().nullable(),
    cashSales: amount,
    cardSales: amount,
    cashReturns: amount,
    cardReturns: amount,
    totalReceived: amount,
    grossCash: amount,
    grossCard: amount,
  })),
});

export type TerminalReportPhoto = z.infer<typeof terminalReportPhotoSchema>;
