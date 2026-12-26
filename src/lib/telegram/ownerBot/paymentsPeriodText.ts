import { addPaymentTotals } from '../../calculations/onlinePayments';
import { formatClubTime, formatDateOnly, formatPeriodName } from '../../formatters';
import type { BusinessDateRange, PaymentsPeriod, PeriodDay, ServicePayments } from '../../usecases/onlinePayments';
import { serverTodayIso } from '../../utils';
import { lines, noticeDate, sum } from '../messageParts';
import { allServicesLine, dayEndText, mixedNumbersLines, newServiceLines, paymentsCount, serviceTotalLine } from '../onlinePaymentsLines';
import { russianCount } from '../russianCount';
import { TELEGRAM_MESSAGE_MAX_LENGTH, truncateTelegramText } from '../sendDailyFinanceReport';
import { incomeLine, NOT_ALL_CLUBS, OTHER_DAYS, paymentsUnavailableText, togetherBySource } from './paymentsText';

/**
 * The owner bot's answer to /payments with a period: one message, the total
 * first, then each source, then each club with the moments it was counted from
 * and to, and its days when they are few. Russian, plain text, every line
 * starts with an emoji. What has no payments is "нет данных", never 0.
 */

/** One club's part, or `read` null when it could not be read. */
export interface ClubPeriod {
  club: string;
  read: { range: BusinessDateRange; period: PaymentsPeriod } | null;
}

/** A period of at most this many days shows each of them. */
export const MAX_LISTED_DAYS = 14;
/** At most this many days without a close are named, more are counted. */
const MAX_NAMED_DAYS = 5;

/** "24 декабря", with the year when it is not the period's last. */
const dayName = (date: string, { to }: BusinessDateRange) => (date.slice(0, 4) === to.slice(0, 4) ? noticeDate(date) : formatDateOnly(date, 'ru'));
const momentName = (moment: Date, range: BusinessDateRange) => `${formatClubTime(moment)}, ${dayName(serverTodayIso(moment, 0), range)}`;

/** The sources and their total; where the payments begin, when that is after the period does. */
function totalsLines(services: readonly ServicePayments[], range: BusinessDateRange, withTotal = true): string[] {
  return [
    ...(withTotal ? [allServicesLine(addPaymentTotals(services.map(({ totals }) => totals[0]))) ?? '📭 Нет данных'] : []),
    ...services.map(({ name, totals: [total], firstDate }, place) => {
      const line = serviceTotalLine(name, total, place);
      if (firstDate === null || firstDate <= range.from) return line;
      return `${line}, ${total.count > 0 ? 'данные' : 'они есть'} с ${dayName(firstDate, range)}`;
    }),
  ];
}

function dayLine({ date, close, count, total }: PeriodDay, range: BusinessDateRange, now: Date): string {
  const end = close.at <= now && (close.kind === 'open' || close.kind === 'later') ? ` (${dayEndText(close, date)})` : '';
  return `📅 ${dayName(date, range)}: ${count > 0 ? `${sum(total)} (${paymentsCount(count)})` : 'нет данных'}${end}`;
}

/** The days that ended at the start hour because nothing tells when they were closed. */
function unclosedLine({ unclosed, startTime }: PaymentsPeriod, range: BusinessDateRange): string | null {
  if (unclosed.length === 0) return null;
  const which = unclosed.length <= MAX_NAMED_DAYS ? unclosed.map((date) => dayName(date, range)).join('; ') : russianCount(unclosed.length, 'день', 'дня', 'дней');
  return `⏱ До ${startTime}, не по закрытию: ${which}`;
}

/** `ownDates`: the clubs are on different dates, so each says which ones are its own. `withTotal`: also the sources together. */
function clubBlock({ club, read }: ClubPeriod, withDays: boolean, ownDates: boolean, now: Date, withTotal = true): string {
  if (!read) return paymentsUnavailableText(club);
  const { range, period } = read;
  const { payments, start, end, days, waitingFor } = period;
  const listed = withDays ? days : [];
  return lines(
    `🏢 ${club}${ownDates ? ` · ${formatPeriodName(range.from, range.to, 'ru')}` : ''}`,
    ...totalsLines(payments.services, range, withTotal),
    start >= now ? `⏳ Этот день здесь ещё не начался${waitingFor ? `: ${dayName(waitingFor, range)} не закрыто` : ''}` : `🕓 С ${momentName(start, range)}, ${end >= now ? 'до этой минуты' : `до ${momentName(end, range)}`}`,
    listed.length === 0 && unclosedLine(period, range),
    ...listed.map((day) => dayLine(day, range, now)),
    ...newServiceLines(payments, 0),
    ...mixedNumbersLines(payments),
    payments.flags[0] > 0 && `⚠️ Сообщений на проверку: ${payments.flags[0]}`,
  );
}

const incomePart = ({ range, period }: NonNullable<ClubPeriod['read']>) => ({ ...range, qrIncomeFrom: period.payments.qrIncomeFrom, typedQr: period.payments.typedQr });
const readClubs = (clubs: readonly ClubPeriod[]) => clubs.flatMap((item) => (item.read ? [item.read] : []));
const onDifferentDates = (clubs: readonly ClubPeriod[]) => new Set(readClubs(clubs).map(({ range }) => `${range.from} ${range.to}`)).size > 1;

function togetherBlock(clubs: readonly ClubPeriod[]): string {
  const read = readClubs(clubs);
  if (read.length < clubs.length) return NOT_ALL_CLUBS;
  if (onDifferentDates(clubs)) return OTHER_DAYS;
  const [{ range }] = read;
  return lines(`🧮 Все клубы (${clubs.length})`, ...totalsLines(togetherBySource(read.map(({ period }) => period.payments)), range));
}

/** The clubs' own dates name the period, unless they differ: then each club names its own. `asked` names it when no club could be read. */
export function periodPaymentsText(clubs: readonly ClubPeriod[], asked: BusinessDateRange, now: Date): string {
  const ownDates = onDifferentDates(clubs);
  const range = readClubs(clubs)[0]?.range ?? asked;
  return fitted((withDays) => [
    `📲 Онлайн-оплаты${ownDates ? '' : ` · ${formatPeriodName(range.from, range.to, 'ru')}`}`,
    clubs.length > 1 && togetherBlock(clubs),
    ...clubs.map((club) => clubBlock(club, withDays, ownDates, now)),
    incomeLine(readClubs(clubs).map(incomePart)),
  ]);
}

/** The blocks as one message: without the days when they make it too long. */
function fitted(blocks: (withDays: boolean) => Array<string | false>): string {
  const build = (withDays: boolean) => blocks(withDays).filter(Boolean).join('\n\n');
  const full = build(true);
  return full.length <= TELEGRAM_MESSAGE_MAX_LENGTH ? full : truncateTelegramText(build(false));
}

/**
 * The answer in a group, about its one club: never the held payments, the
 * messages to check or the services' numbers. With `onlySource`, for a payment
 * group, where people from outside the club read along: that source's number,
 * total and moments and nothing else, not even how the club closes its days.
 */
export function groupPeriodText(club: string, { range, period }: NonNullable<ClubPeriod['read']>, onlySource: string | null, now: Date): string {
  const { services } = period.payments;
  const counted = services.filter(({ name }) => onlySource === null || name.toLowerCase() === onlySource.toLowerCase()).map((service) => ({ ...service, mixedNumbers: [] }));
  const none: ServicePayments = { name: onlySource ?? '', totals: [{ count: 0, total: 0 }], firstDate: null, mixedNumbers: [] };
  const shown: PaymentsPeriod = {
    ...period,
    payments: { services: onlySource !== null && counted.length === 0 ? [none] : counted, unapproved: [], flags: [0], closes: [] },
    ...(onlySource === null ? {} : { days: [], unclosed: [], waitingFor: null }),
  };
  return fitted((withDays) => [
    `📲 Онлайн-оплаты · ${formatPeriodName(range.from, range.to, 'ru')}`,
    clubBlock({ club, read: { range, period: shown } }, withDays, false, now, onlySource === null),
    onlySource === null && incomeLine([incomePart({ range, period })]),
  ]);
}
