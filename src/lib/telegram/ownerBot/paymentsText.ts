import { addPaymentTotals } from '../../calculations/onlinePayments';
import { formatDateShort, formatYearMonth } from '../../formatters';
import type { BusinessDateRange, OnlinePayments, ServicePayments } from '../../usecases/onlinePayments';
import { clubCommands, type NamedClub } from '../clubWords';
import { lines } from '../messageParts';
import { allServicesLine, dayEndText, mixedNumbersLines, newServiceLines, serviceTotalLine } from '../onlinePaymentsLines';

/**
 * The owner bot's /payments messages (docs/plans/click-payments-bot.md).
 * Russian, every line starts with an emoji, plain text. A service without
 * payments has "нет данных", never 0.
 */

const FOR_CHECKING = 'ℹ️ Для сверки, в доход не входит';

/** Today, yesterday and the month so far, in this order everywhere below. */
export type PaymentsRanges = readonly [today: BusinessDateRange, yesterday: BusinessDateRange, month: BusinessDateRange];
const MONTH = 2;

const shortDate = (iso: string) => formatDateShort(iso, 'ru');

/** Where the day ended, in brackets: always for a day that is over, for the running one only once it is closed. */
function ended(close: OnlinePayments['closes'][number] | undefined, date: string, running: boolean): string {
  return close && (!running || close.kind === 'closed') ? ` (${dayEndText(close, date)})` : '';
}

function headings([today, yesterday, month]: PaymentsRanges, closes: OnlinePayments['closes']): string[] {
  const monthName = formatYearMonth(month.from.slice(0, 7), 'ru');
  return [
    `📅 Сегодня, ${shortDate(today.from)}${ended(closes[0], today.from, true)}`,
    `📅 Вчера, ${shortDate(yesterday.from)}${ended(closes[1], yesterday.from, false)}`,
    `🗓 ${monthName.charAt(0).toUpperCase()}${monthName.slice(1)}`,
  ];
}

function serviceLine({ name, totals, firstDate }: ServicePayments, place: number, range: number, monthStart: string): string {
  // Counting began inside this month, so the month is not whole.
  const since = totals[range].count > 0 && range === MONTH && firstDate !== null && firstDate >= monthStart ? `, данные с ${shortDate(firstDate)}` : '';
  return `${serviceTotalLine(name, totals[range], place)}${since}`;
}

function message(title: string, payments: OnlinePayments, ranges: PaymentsRanges, ...notes: Array<string | null>): string {
  const blocks = headings(ranges, payments.closes).map((heading, range) => {
    const all = addPaymentTotals(payments.services.map(({ totals }) => totals[range]));
    return lines(
      heading,
      ...payments.services.map((service, place) => serviceLine(service, place, range, ranges[MONTH].from)),
      payments.services.length === 0 ? '📭 Нет данных' : null,
      allServicesLine(all),
      ...newServiceLines(payments, range),
      payments.flags[range] > 0 ? `⚠️ Сообщений на проверку: ${payments.flags[range]}` : null,
    );
  });
  return [title, ...blocks, lines(...notes, FOR_CHECKING)].join('\n\n');
}

/** One club: its payments of today, yesterday and the month so far. */
export function clubPaymentsText(club: string, payments: OnlinePayments, ranges: PaymentsRanges): string {
  return message(`🏢 ${club} · онлайн-оплаты`, payments, ranges, ...mixedNumbersLines(payments));
}

/**
 * The payments of groups no club is linked to; `calendarDays` when the asker's clubs start their day at different hours.
 */
export function unlinkedPaymentsText({ unapproved, flags }: OnlinePayments, ranges: PaymentsRanges, calendarDays: boolean): string {
  return message(
    '🔓 Группа не привязана к клубу · онлайн-оплаты',
    { services: unapproved.map((held) => ({ ...held, firstDate: null, mixedNumbers: [] })), unapproved: [], flags, closes: [] },
    ranges,
    calendarDays ? '🕛 Дни считаются с полуночи' : null,
    '🔗 Привязать: напишите в группе платежей /start, клуб и источник',
  );
}

/** Every club together, or why that total is not shown. */
export function combinedPaymentsText(clubs: ReadonlyArray<{ payments: OnlinePayments; ranges: PaymentsRanges }>, clubCount: number): string {
  if (clubs.length < clubCount) return '🧮 Общий итог не показан: прочитаны не все клубы.';
  const [{ ranges }] = clubs;
  if (clubs.some((club) => club.ranges[0].from !== ranges[0].from)) return '🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.';

  const together = new Map<string, ServicePayments>();
  for (const service of clubs.flatMap(({ payments }) => payments.services)) {
    const same = together.get(service.name);
    together.set(service.name, same ? {
      ...same,
      totals: same.totals.map((total, range) => addPaymentTotals([total, service.totals[range]])),
      // The later first day: only from then on does the sum have both clubs.
      firstDate: [same.firstDate, service.firstDate].filter((date) => date !== null).sort().at(-1) ?? null,
    } : service);
  }
  return message(`🧮 Все клубы (${clubs.length}) · онлайн-оплаты`, { services: [...together.values()], unapproved: [], flags: [], closes: [] }, ranges);
}

/** One club whose payments could not be read; the other clubs still get their message. */
export function paymentsUnavailableText(club: string): string {
  return `⚠️ ${club}: не удалось прочитать онлайн-оплаты. Попробуйте /payments ещё раз через минуту.`;
}

/** The answer to a word that is no club of the asker's: another name, a date, a month. */
export function paymentsUnknownClubText(word: string, clubs: readonly NamedClub[]): string {
  return lines(
    `❓ Не понял «${word}»: после /payments пишется только клуб.`,
    `✏️ Можно так: ${clubCommands('payments', clubs)}, или /payments для всех.`,
    '📅 Ответ всегда за сегодня, вчера и этот месяц.',
  );
}
