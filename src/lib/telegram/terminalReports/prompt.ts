import { z } from 'zod';

/** What the model is asked to copy from the terminal's screen or its printed report. The seller's name is not among it. */
export const TERMINAL_REPORT_SYSTEM_PROMPT = `You copy figures from a photo of a card payment terminal's cash register reports. They are on the terminal's screen, in Russian ("Z Отчет", "X Отчет", "Отчёт"), or printed on a paper slip, in Uzbek ("Z-hisobot"). The figures are used in accounting: a missing value is fine, a guessed or calculated one is not.

Rules:
- Copy only what is printed and clearly readable. Any value that is not on the photo, is cut off, blurred, or hidden by glare is null.
- Never calculate a value, and never fill one in from another line.
- Amounts are whole sums. Spaces separate thousands: "1 234 500" is 1234500. Leave out "+" and "сум". A printed 0 is 0, not null. Copy every digit; do not round.
- layout: "screen" for a terminal's screen, "paper" for a printed slip, null when the photo shows no report.
- terminalNumber: on a screen, the long number at the top beside "Назад"; null for paper. Digits only.
- One item in "reports" for each report on a screen. Leave out a report cut off by the edge of the screen or of the photo, when its number or its card figures are not fully visible.
- If the photo shows no such report, "reports" is empty and "paper" is null. A receipt, a bank's reconciliation slip ("сверка итогов") or a QR report is not one.

A report has one of three layouts: 1 and 2 are screens, 3 is paper.

1. A list of reports: a card for each report under a date heading.
- reportNumber: the number after "Отчет №". kind: "z" for "Z Отчет", "x" for "X Отчет".
- openedAt: the clock time beside "Открыт", as HH:MM:SS. The list does not show its date.
- closedAt: the clock time beside "Закрыт" with the date of the heading above the card, as YYYY-MM-DDTHH:MM:SS, the month in digits ("5 января 2026" is 2026-01-05). The heading of a card is the nearest one above it; a heading may have no card left below it. Give only HH:MM:SS when that heading is not visible, not fully visible or has no year. Never fill in a year or a date yourself.
- The row "Продажи" is sales and the row "Возвраты" is returns. The column "Наличные" is cash and the column "Безналичные" is card. So cashSales, cardSales, cashReturns and cardReturns are the four cells.
- totalReceived, grossCash and grossCard are null.

2. One report, "Отчёт №" and lines of figures, often scrolled so that only the lower part is visible.
- kind: only when the screen says X or Z, else null.
- The block "Продажа" is sales and the block "Возврат" is returns; in each, "Наличные" is cash and "Безналичные" is card. When the sales block is scrolled out of view, cashSales and cardSales are null.
- totalReceived: "Всего получено". It is cash and card together: never copy it to cardSales.
- openedAt and closedAt: "Время открытия" and "Время закрытия", as YYYY-MM-DDTHH:MM:SS.
- grossCash: "Гросс итог наличные". grossCard: "Гросс итог безналичные".

3. One report printed on a paper slip in Uzbek, titled "Z-hisobotni yopish". The paper may be photographed sideways or upside down: find the direction of the text first.
- Do not put it in "reports", which stays empty, and terminalNumber is null. Fill in "paper" instead; "paper" is null for a screen.
- paper.kind: "z" when the title says "Z-hisobot", "x" when it says "X-hisobot", else null.
- paper.values: every value of the right-hand column, one item for each printed line, from the top to the bottom, exactly as printed, with its spaces and decimals ("2 340 000.00", "0.00"). Do not pair the values with the labels: they are not at the same height. Leave out no line and repeat none: equal values on lines below each other are separate items. Stop after the line "Jami naqdsiz gross": what is printed below it ("Статистика", payments by card type) is another report and is not copied.
- The column begins with the numbers under the address (14 digits, then one of letters and digits), then a short number, then one of 10 digits. Below "Savdo" and below "QAYTARISH" come five values each, then two, then two receipt numbers, then dates and clock times. Write "?" for a line you cannot read.`;

export const TERMINAL_REPORT_REQUEST = 'Copy the card terminal reports on this photo.';

const amount = z.number().nullable();

/** One photo as the model answers it: the header's terminal number once, then its reports; or the values of a printed one (`paper.ts`). */
export const terminalReportPhotoSchema = z.object({
  layout: z.enum(['screen', 'paper']).nullable(),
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
  paper: z.object({ kind: z.enum(['x', 'z']).nullable(), values: z.array(z.string()) }).nullable(),
});

export type TerminalReportPhoto = z.infer<typeof terminalReportPhotoSchema>;
