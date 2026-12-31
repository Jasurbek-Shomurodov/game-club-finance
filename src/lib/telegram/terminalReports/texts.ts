import type { PhotoReportAmount } from '@/lib/calculations/terminalReports';
import { formatCurrency, formatDateDigits } from '@/lib/formatters';
import { lines } from '../messageParts';
import type { OwnerBotKeyboard } from '../ownerBot/keyboard';
import { MAX_DAYS_BACK, MAX_PHOTOS_A_DAY } from './config';

/**
 * What the payments bot says about a terminal report's photo, in the club's
 * own group. Russian, every line starts with an emoji, plain text (sent
 * without a parse mode, so names need no escaping).
 */

const sums = (value: number) => `${formatCurrency(value)} сум`;
const caption = (date: string) => `/terminal ${formatDateDigits(date)}`;

const headingText = (businessDate: string, amount: number) => `💳 Терминал за ${formatDateDigits(businessDate)}: ${sums(amount)}`;
const countedLine = (reportNumber: number, businessDate: string) => (
  `♻️ Отчёт № ${reportNumber} уже подтверждён за ${formatDateDigits(businessDate)}, второй раз не считаю`
);

/** Reports seen on the photo that are in no figure of the answer: a card cut off by its edge. */
const droppedLines = (reportNumbers: readonly number[]) => reportNumbers.map((number) => `⚠️ Не посчитан отчёт № ${number}: виден не полностью`);

/** What was read, what was seen but left out, and the question the two buttons answer. */
export function amountText(businessDate: string, amount: number, reports: readonly PhotoReportAmount[], dropped: readonly number[]): string {
  return lines(
    headingText(businessDate, amount),
    ...reports.map(({ report, amount: own, countedBefore }) => (
      countedBefore ? countedLine(report.reportNumber, countedBefore.businessDate) : own !== null && `🧾 Отчёт № ${report.reportNumber}: ${sums(own)}`
    )),
    ...droppedLines(dropped),
    '❓ Сумма верна?',
  );
}

/** ✅ and ❌ under `amountText`; the presses are read in `paymentsBot/update.ts`. */
export function decisionKeyboard(photoId: string): OwnerBotKeyboard {
  return {
    inline_keyboard: [[
      { text: '✅ Верно', callback_data: `tr:a:${photoId}` },
      { text: '❌ Неверно', callback_data: `tr:d:${photoId}` },
    ]],
  };
}

/** Every report on the photo was counted before, so there is no amount to ask about. */
export function nothingNewText(reports: readonly PhotoReportAmount[], dropped: readonly number[]): string {
  return lines(
    ...reports.map(({ report, countedBefore }) => countedBefore && countedLine(report.reportNumber, countedBefore.businessDate)),
    ...droppedLines(dropped),
    '📷 Если нужен другой отчёт, отправьте его фото.',
  );
}

export function unsureText(businessDate: string): string {
  return lines(
    '⚠️ Не удалось уверенно прочитать отчёт, сумма не записана.',
    '📷 Сфотографируйте весь экран ещё раз: резко и без бликов.',
    '🧾 Нужен экран со списком Z-отчётов, где у отчёта видны продажи наличными и безналичными.',
    `✏️ Подпись та же: ${caption(businessDate)}`,
  );
}

/** An X report, or one whose closing time is not on the photo: its figures may still grow, so it is not counted. */
export function shiftOpenText(businessDate: string, reportNumbers: readonly number[]): string {
  return lines(
    ...reportNumbers.map((number) => `🔓 Отчёт № ${number}: смена ещё открыта или не видно время закрытия.`),
    '⚠️ Сумма не записана.',
    '🧾 Закройте смену на терминале (Z-отчёт) и отправьте фото ещё раз.',
    `✏️ Подпись та же: ${caption(businessDate)}`,
  );
}

export function dateHelpText(today: string): string {
  return lines(
    '❓ Не понял дату, фото не читал.',
    `✏️ Подпишите фото так: ${caption(today)}`,
    `📅 Дата не позже сегодняшней и не раньше чем ${MAX_DAYS_BACK} дней назад. Без даты считаю за сегодня.`,
  );
}

export function limitText(): string {
  return lines(`🛑 За сегодня уже ${MAX_PHOTOS_A_DAY} фото, больше не читаю.`, '📅 Отправьте это фото завтра, с датой отчёта в подписи.');
}

export const soonText = () => '⏳ Отчёты терминала в этой группе пока не читаю, скоро начну.';

/** Not the photo's fault: the models are not set up, or the database failed. */
export const failedText = () => '⚠️ Сейчас не получается прочитать фото. Отправьте его ещё раз чуть позже.';

type Decided = 'approved' | 'denied';

/** The bot's message once somebody pressed a button: `shown` as it was, or its heading when Telegram did not send it, and who decided. */
export function decidedText(shown: string | null, photo: { businessDate: string; cardAmount: number | null }, status: Decided, name: string): string {
  return lines(
    shown ?? headingText(photo.businessDate, photo.cardAmount ?? 0),
    status === 'approved' ? `✅ Подтвердил(а): ${name}` : `❌ Отклонено: ${name}. Отправьте новое фото.`,
  );
}

/** To the person who pressed, at most 200 characters. */
export const PRESS_TEXTS = {
  saved: (status: Decided) => (status === 'approved' ? '✅ Подтверждено' : '❌ Отклонено. Отправьте новое фото.'),
  decidedBefore: (status: Decided, name: string) => (status === 'approved' ? `✅ Уже подтверждено: ${name}` : `❌ Уже отклонено: ${name}`),
  notAllowed: () => '🔒 Нажать может тот, кто отправил фото, или администратор группы.',
  countedMeanwhile: (counted: { reportNumber: number; businessDate: string } | null) => (counted
    ? `♻️ Отчёт № ${counted.reportNumber} уже подтверждён по другому фото за ${formatDateDigits(counted.businessDate)}. Нажмите «Неверно».`
    : '♻️ Отчёт с этого фото уже подтверждён по другому фото. Нажмите «Неверно».'),
  unknown: () => '❓ Этого фото больше нет, отправьте новое.',
  failed: () => '⚠️ Не получилось, нажмите ещё раз.',
};
