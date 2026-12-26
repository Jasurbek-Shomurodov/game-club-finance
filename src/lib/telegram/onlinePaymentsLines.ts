import { addPaymentTotals, type PaymentTotals } from '../calculations/onlinePayments';
import type { DayClose } from '../calculations/paymentDays';
import { formatClubTime, formatCurrency } from '../formatters';
import type { OnlinePayments } from '../usecases/onlinePayments';
import { serverTodayIso } from '../utils';
import { noticeDate, sum } from './messageParts';
import { russianCount } from './russianCount';

/**
 * How the online payments are worded (docs/plans/click-payments-bot.md): the
 * 08:00 report's lines, and what the owner bot's /payments and the club
 * group's message about a day share with them.
 * What the bots announced: no figure of the report uses them, also where the
 * club's QR field puts them into its income (243). To take them out of
 * the report, remove `onlinePaymentsLines` and `captionWithOnlinePayments` from
 * its text and its caption.
 */

export const paymentsCount = (count: number) => russianCount(count, 'платёж', 'платежа', 'платежей');

/** A service's colour by its place in the list; the list keeps its order (when each group was linked). */
const SERVICE_EMOJI = ['🔵', '🟢', '🟣', '🟠', '🟡', '🟤', '🔴'];

/** "23:40", with the date when the moment is on another calendar day than the business date. */
export function momentText(moment: Date, date: string): string {
  const day = serverTodayIso(moment, 0);
  return `${formatClubTime(moment)}${day === date ? '' : `, ${noticeDate(day)}`}`;
}

/** Where a day that is over ended: "по 23:40", or why it is only its cutoff. */
export function dayEndText({ at, kind }: DayClose, date: string): string {
  if (kind === 'closed') return `по ${momentText(at, date)}`;
  return `по ${formatClubTime(at)}, ${kind === 'later' ? 'закрыто позже' : 'закрытия нет'}`;
}

/** Since when the current day counts: "с закрытия 25 декабря в 23:40", or the bare moment when nothing tells when the day before it was closed. */
export function daySinceText({ at, kind }: DayClose, { dayBefore, today }: { dayBefore: string; today: string }): string {
  return kind === 'closed' ? `с закрытия ${noticeDate(dayBefore)} в ${momentText(at, dayBefore)}` : `с ${momentText(at, today)}`;
}

/** One service: "🔵 Click: 470 000 UZS (3 платежа)". Without payments it has no data, never 0. */
export function serviceTotalLine(name: string, { count, total }: PaymentTotals, place: number): string {
  const head = `${SERVICE_EMOJI[place % SERVICE_EMOJI.length]} ${name}`;
  return count === 0 ? `${head}: нет данных` : `${head}: ${sum(total)} (${paymentsCount(count)})`;
}

/** The services together, or nothing when none has payments. */
export function allServicesLine({ count, total }: PaymentTotals): string | null {
  return count > 0 ? `💰 Всего: ${sum(total)} (${paymentsCount(count)})` : null;
}

/** The bots nobody approved in their group that have payments in this range. */
export function newServiceLines({ unapproved }: OnlinePayments, range: number): string[] {
  return unapproved
    .filter(({ totals }) => totals[range].count > 0)
    .map(({ name, totals }) => `⚠️ Новый сервис «${name}»: ${paymentsCount(totals[range].count)} на ${sum(totals[range].total)}, не учтено`);
}

/** Services that print two numbers in one group: the second may be another club's. */
export function mixedNumbersLines({ services }: OnlinePayments): string[] {
  return services
    .filter(({ mixedNumbers }) => mixedNumbers.length > 0)
    .map(({ name, mixedNumbers }) => `⚠️ ${name}: в одной группе разные номера сервиса (${mixedNumbers.join(', ')}), один может быть другого клуба`);
}

/** The report date's payments: the club's, and those of groups no club is linked to. */
export interface ReportOnlinePayments {
  club: OnlinePayments;
  unlinked: OnlinePayments | null;
}

/** The report has one range. */
const DAY = 0;
const dayTotal = (services: ReadonlyArray<{ totals: PaymentTotals[] }>) => addPaymentTotals(services.map(({ totals }) => totals[DAY]));

/** The club's total, with its services and without them, or null when there are no payments. */
function totalLine(club: OnlinePayments): { full: string; short: string } | null {
  const all = dayTotal(club.services);
  if (all.count === 0) return null;
  const close = club.closes.at(DAY);
  // Only when the day has no close to go by: the total is up to its cutoff, or to the report's own moment while the day can still be closed, and may change.
  const until = close && close.kind !== 'closed' ? `по ${formatClubTime(close.at)}, ${close.kind === 'later' ? 'закрыто позже' : 'день не закрыт'}` : 'за день';
  const short = `📲 Онлайн-оплаты ${until}: ${sum(all.total)}`;
  const parts = club.services.map(({ name, totals: [day] }) => (day.count > 0 ? `${name} ${formatCurrency(day.total)}` : `${name}: нет данных`));
  return { full: `${short} (${parts.join(', ')})`, short };
}

/** Everything `onlinePaymentsLines` warns about, in one line for the caption. */
const CAPTION_WARNING = '⚠️ Онлайн-оплаты: есть что проверить, /payments';

/**
 * The report's photo caption with the online payments in it: the total between
 * its first lines and the others, and one short line at the very end when
 * something needs a look (what exactly is in the report's text and /payments).
 * `last` are lines that go below even that one: the review digest's.
 * Telegram cuts a caption at `maxLength`, so each of the two is there only when
 * it fits: it never pushes out a line the caption had without it.
 */
export function captionWithOnlinePayments(first: string[], others: string[], payments: ReportOnlinePayments | undefined, maxLength: number, last: string[] = []): string {
  const build = (total: string[], warning: string[]) => [...first, ...total, ...others, ...warning, ...last].join('\n');
  const fits = (total: string[], warning: string[]) => build(total, warning).length <= maxLength;
  const line = payments ? totalLine(payments.club) : null;
  const total = line ? [[line.full], [line.short]].find((option) => fits(option, [])) ?? [] : [];
  const warns = onlinePaymentsLines(payments).length > (line ? 1 : 0);
  return build(total, warns && fits(total, [CAPTION_WARNING]) ? [CAPTION_WARNING] : []);
}

/** Nothing when there is nothing to say; a service without payments that day has no data, never 0. */
export function onlinePaymentsLines(payments: ReportOnlinePayments | undefined): string[] {
  if (!payments) return [];
  const { club, unlinked } = payments;
  const lines: string[] = [];
  const total = totalLine(club);
  if (total) lines.push(total.full);
  lines.push(...newServiceLines(club, DAY), ...mixedNumbersLines(club));
  if (unlinked) {
    const apart = dayTotal(unlinked.unapproved);
    if (apart.count > 0) lines.push(`⚠️ Онлайн-оплаты, группа не привязана к клубу: ${paymentsCount(apart.count)} на ${sum(apart.total)}, не учтено`);
  }
  if (club.flags[DAY] > 0) lines.push(`⚠️ Онлайн-оплаты, сообщений на проверку: ${club.flags[DAY]}`);
  if (unlinked && unlinked.flags[DAY] > 0) lines.push(`⚠️ Онлайн-оплаты, сообщений на проверку в непривязанной группе: ${unlinked.flags[DAY]}`);
  return lines;
}
