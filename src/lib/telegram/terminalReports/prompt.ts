import { z } from 'zod';

/** What the model is asked to copy from the terminal's screen or its printed report. The seller's name is not among it. */
export const TERMINAL_REPORT_SYSTEM_PROMPT = `You copy figures from a photo of a card payment terminal's cash register reports. They are on the terminal's screen, in Russian ("Z Отчет", "X Отчет", "Отчёт"), or printed on a paper slip, in Uzbek ("Z-hisobot"). The figures are used in accounting: a missing value is fine, a guessed or calculated one is not.

Rules:
- Copy only what is printed and clearly readable. Any value that is not on the photo, is cut off, blurred, or hidden by glare is null.
- Never calculate a value, and never fill one in from another line.
- Amounts are whole sums. Spaces separate thousands: "1 234 500" is 1234500. Leave out "+" and "сум". A printed 0 is 0, not null. Copy every digit; do not round.
- terminalNumber: on a screen, the long number at the top beside "Назад"; on paper, the number after "Terminal S/R". Digits only.
- One item in "reports" for each report on the photo. Leave out a report cut off by the edge of the screen or of the photo, when its number or its card figures are not fully visible.
- If the photo shows no such report, "reports" is empty. A receipt, a bank's reconciliation slip ("сверка итогов") or a QR report is not one.

A report has one of three layouts: 1 and 2 are screens, 3 is paper.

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
- grossCash: "Гросс итог наличные". grossCard: "Гросс итог безналичные".

3. One report printed on a paper slip in Uzbek. The paper may be photographed sideways or upside down: find the direction of the text first, then read each label with the value on its own line.
- Amounts are printed with two decimals, and the point can be faint: "2 340 000.00" and "2 340 000 00" are both 2340000, "0.00" is 0. When the decimals are not 00, keep them: "2 340 000.50" is 2340000.5.
- reportNumber: the number after "Z-Hisobot NO.". kind: "z" when the title says "Z-hisobot", "x" when it says "X-hisobot", else null.
- terminalNumber is only "Terminal S/R", never "STIR/JSHSHR" or "FM ID".
- The block "Savdo" is sales and the block "QAYTARISH" is returns; in each, "Naqd" is cash and "Naqdsiz" is card. "Operatsiyalar soni" is a count, not money. Never copy "Barcha savdolar" or "Jami qaytarishlar" to another field.
- totalReceived: "Jami olingan". It is cash and card together: never copy it to cardSales.
- openedAt and closedAt: "Vaqt ochilish" and "Vaqt yopilish", a date with the day first and a clock time, which may be on the next line. Copy them as printed, as DD-MM-YYYY HH:MM:SS; do not reorder the date.
- grossCash and grossCard are null for a paper report, also when "Jami naqd gross" and "Jami naqdsiz gross" are readable: these last lines are often faint or torn.`;

export const TERMINAL_REPORT_REQUEST = 'Copy the card terminal reports on this photo.';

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
