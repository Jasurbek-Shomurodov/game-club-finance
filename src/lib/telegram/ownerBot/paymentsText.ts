import { addPaymentTotals } from '../../calculations/onlinePayments';
import { capitalizeFirst, formatDateOnly, formatDateShort, formatPeriodName, formatYearMonth } from '../../formatters';
import type { BusinessDateRange, OnlinePayments, RecentPayments, RecentRanges, ServicePayments } from '../../usecases/onlinePayments';
import { clubCommands, type NamedClub } from '../clubWords';
import { lines } from '../messageParts';
import { allServicesLine, dayEndText, daySinceText, mixedNumbersLines, newServiceLines, serviceTotalLine } from '../onlinePaymentsLines';

/**
 * The /payments messages of the payments bot and the owner bot
 * (docs/plans/click-payments-bot.md).
 * Russian, every line starts with an emoji, plain text. A service without
 * payments has "нет данных", never 0. The answer for a period is in
 * paymentsPeriodText.ts.
 */

const FOR_CHECKING = 'ℹ️ Для сверки, в доход не входит';
/** The club's days with the field are all typed: these payments are in none of them. */
const TYPED_QR = 'ℹ️ Для сверки: в доход входит QR, введённый вручную';
const EXCEPT_TYPED_QR = '✍️ Кроме дней, где QR вводят вручную: там в доход входит введённая сумма';

/** One club's payments in an answer: the dates it is about, from when they are income there, and whether its QR is typed. */
export type IncomePart = BusinessDateRange & Pick<OnlinePayments, 'qrIncomeFrom' | 'typedQr'>;

/**
 * Whether these payments are income (243): before a club's QR field, and on its
 * days whose QR is typed, they are for checking only; on every other day they go
 * into its QR amount when it is saved. One short line that is true of every day
 * and club in the answer, and one more when only some of its days are typed.
 */
export function incomeLine(parts: readonly IncomePart[]): string {
  const withField = parts.filter(({ to, qrIncomeFrom }) => qrIncomeFrom && to >= qrIncomeFrom);
  if (withField.length === 0) return FOR_CHECKING;
  if (withField.every(({ typedQr }) => typedQr === 'all')) return TYPED_QR;
  return lines(countedIncomeLine(parts), withField.some(({ typedQr }) => typedQr) && EXCEPT_TYPED_QR);
}

function countedIncomeLine(parts: readonly IncomePart[]): string {
  const starts = new Set(parts.map(({ qrIncomeFrom }) => qrIncomeFrom ?? null));
  if (parts.every(({ from, qrIncomeFrom }) => qrIncomeFrom && from >= qrIncomeFrom)) return 'ℹ️ Входит в доход как QR: сумма закрепляется при сохранении дня';
  if (starts.size === 1) return `ℹ️ С ${formatDateOnly([...starts][0]!, 'ru')} входит в доход как QR, раньше только для сверки`;
  return 'ℹ️ В доход входит только как QR, с даты его включения в клубе';
}

/** All the dates of an answer with several ranges. */
const spanOf = (ranges: readonly BusinessDateRange[]): BusinessDateRange => ({
  from: ranges.map(({ from }) => from).sort()[0],
  to: ranges.map(({ to }) => to).sort().at(-1)!,
});

/** The month's place in `RecentRanges`. */
const MONTH = 2;

/** Why there is no total of all clubs. */
export const NOT_ALL_CLUBS = '🧮 Общий итог не показан: прочитаны не все клубы.';
export const OTHER_DAYS = '🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.';

const shortDate = (iso: string) => formatDateShort(iso, 'ru');

const YESTERDAY = 1;

/** The usual three, or the name of the one period asked for. Since when today counts and where yesterday ended, in brackets, are one club's (`since`). */
function headings(ranges: RecentRanges | readonly [BusinessDateRange], closes: OnlinePayments['closes'], since: RecentPayments['since'] | null): string[] {
  if (ranges.length === 1) return [`🗓 ${capitalizeFirst(formatPeriodName(ranges[0].from, ranges[0].to, 'ru'), 'ru')}`];
  const [today, yesterday, month] = ranges;
  return [
    `📅 Сегодня, ${shortDate(today.from)}${since ? ` (${daySinceText(since, { dayBefore: yesterday.from, today: today.from })})` : ''}`,
    `📅 Вчера, ${shortDate(yesterday.from)}${closes[YESTERDAY] ? ` (${dayEndText(closes[YESTERDAY], yesterday.from)})` : ''}`,
    `🗓 ${capitalizeFirst(formatYearMonth(month.from.slice(0, 7), 'ru'), 'ru')}`,
  ];
}

function serviceLine({ name, totals, firstDate }: ServicePayments, place: number, range: number, monthStart: string): string {
  // Counting began inside this month, so the month is not whole.
  const since = totals[range].count > 0 && range === MONTH && firstDate !== null && firstDate >= monthStart ? `, данные с ${shortDate(firstDate)}` : '';
  return `${serviceTotalLine(name, totals[range], place)}${since}`;
}

function message(
  title: string,
  { payments, ranges, since }: { payments: OnlinePayments; ranges: RecentRanges | readonly [BusinessDateRange]; since: RecentPayments['since'] | null },
  clubs: ReadonlyArray<Pick<IncomePart, 'qrIncomeFrom' | 'typedQr'>>,
  ...notes: Array<string | null>
): string {
  const blocks = headings(ranges, payments.closes, since).map((heading, range) => {
    const all = addPaymentTotals(payments.services.map(({ totals }) => totals[range]));
    return lines(
      heading,
      ...payments.services.map((service, place) => serviceLine(service, place, range, ranges.at(-1)!.from)),
      payments.services.length === 0 ? '📭 Нет данных' : null,
      allServicesLine(all),
      ...newServiceLines(payments, range),
      payments.flags[range] > 0 ? `⚠️ Сообщений на проверку: ${payments.flags[range]}` : null,
    );
  });
  return [title, ...blocks, lines(...notes, incomeLine(clubs.map(({ qrIncomeFrom, typedQr }) => ({ ...spanOf(ranges), qrIncomeFrom, typedQr }))))].join('\n\n');
}

/** One club: its payments of today, yesterday and the month so far. */
export function clubPaymentsText(club: string, recent: RecentPayments): string {
  return message(`🏢 ${club} · онлайн-оплаты`, recent, [recent.payments], ...mixedNumbersLines(recent.payments));
}

/**
 * The payments of groups no club is linked to; `calendarDays` when the asker's clubs start their day at different hours.
 */
export function unlinkedPaymentsText({ unapproved, flags }: OnlinePayments, ranges: RecentRanges | readonly [BusinessDateRange], calendarDays: boolean): string {
  return message(
    '🔓 Группа не привязана к клубу · онлайн-оплаты',
    { payments: { services: unapproved.map((held) => ({ ...held, firstDate: null, mixedNumbers: [] })), unapproved: [], flags, closes: [] }, ranges, since: null },
    [{}],
    calendarDays ? '🕛 Дни считаются с полуночи' : null,
    '🔗 Привязать: напишите в группе платежей /start, клуб и источник',
  );
}

/** The clubs' payments added up per source, range by range. */
export function togetherBySource(clubs: readonly OnlinePayments[]): ServicePayments[] {
  const together = new Map<string, ServicePayments>();
  for (const service of clubs.flatMap(({ services }) => services)) {
    const same = together.get(service.name);
    together.set(service.name, same ? {
      ...same,
      totals: same.totals.map((total, range) => addPaymentTotals([total, service.totals[range]])),
      // The later first day: only from then on does the sum have both clubs.
      firstDate: [same.firstDate, service.firstDate].filter((date) => date !== null).sort().at(-1) ?? null,
    } : service);
  }
  return [...together.values()];
}

/** Every club together, or why that total is not shown. */
export function combinedPaymentsText(clubs: readonly RecentPayments[], clubCount: number): string {
  if (clubs.length < clubCount) return NOT_ALL_CLUBS;
  const [{ ranges }] = clubs;
  if (clubs.some((club) => club.ranges[0].from !== ranges[0].from)) return OTHER_DAYS;
  const services = togetherBySource(clubs.map(({ payments }) => payments));
  return message(`🧮 Все клубы (${clubs.length}) · онлайн-оплаты`, { payments: { services, unapproved: [], flags: [], closes: [] }, ranges, since: null }, clubs.map(({ payments }) => payments));
}

/** One club whose payments could not be read; the other clubs still get their message. */
export function paymentsUnavailableText(club: string): string {
  return `⚠️ ${club}: не удалось прочитать онлайн-оплаты. Попробуйте /payments ещё раз через минуту.`;
}

export const HELP_REASONS = {
  unknown: 'Не понял',
  impossible: 'Такой даты нет',
  future: 'Это ещё не наступило',
} as const;

/** The days and periods that can be asked for. */
export const PERIOD_FORMS = [
  '📅 День: /payments вчера, /payments 02.12',
  '🗓 Период: /payments 01.12-25.12, /payments декабрь, /payments 2 месяца',
] as const;

/** The answer to words that name no club, source or period of the asker's, or a day that cannot be shown. */
export function paymentsHelpText(words: string, reason: keyof typeof HELP_REASONS, clubs: readonly NamedClub[]): string {
  return lines(
    `❓ ${HELP_REASONS[reason]}${reason === 'unknown' ? '' : ':'} «${words}».`,
    `✏️ Можно так: ${clubCommands('payments', clubs)}, или /payments для всех.`,
    ...PERIOD_FORMS,
    `🔎 Всё вместе: /payments ${clubs[0]?.command ?? ''} click 1-25 декабря`,
  );
}
