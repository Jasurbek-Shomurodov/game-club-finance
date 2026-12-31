import type { PhotoReportAmount } from '@/lib/calculations/terminalReports';
import type { DayTerminal } from '@/lib/repositories/dailyCash';
import type { TerminalChange } from '@/lib/repositories/terminalReports';
import { formatCurrency, formatDateDigits } from '@/lib/formatters';
import { isTerminalMissing } from '@/lib/calculations/terminalReports';
import { terminalPhotoCaption } from '@/lib/terminalField';
import { lines } from '../messageParts';
import type { OwnerBotKeyboard } from '../ownerBot/keyboard';
import { MAX_DAYS_BACK, MAX_PHOTOS_A_DAY } from './config';
import type { PhotoUnsureReason } from './save';

/**
 * What the payments bot says about a terminal report's photo, in the club's
 * own group. Russian, every line starts with an emoji, plain text (sent
 * without a parse mode, so names need no escaping).
 */

const sums = (value: number) => `${formatCurrency(value)} сум`;
const sameCaption = (businessDate: string) => `✏️ Подпись та же: ${terminalPhotoCaption(businessDate)}`;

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

/** ↩️ under an approved photo's text; anyone in the group may press it. */
export function cancelKeyboard(photoId: string): OwnerBotKeyboard {
  return { inline_keyboard: [[{ text: '↩️ Отменить', callback_data: `tr:w:${photoId}` }]] };
}

/** Every report on the photo was counted before, so there is no amount to ask about. */
export function nothingNewText(reports: readonly PhotoReportAmount[], dropped: readonly number[]): string {
  return lines(
    ...reports.map(({ report, countedBefore }) => countedBefore && countedLine(report.reportNumber, countedBefore.businessDate)),
    ...droppedLines(dropped),
    '📷 Если нужен другой отчёт, отправьте его фото.',
  );
}

/** Why the photo has no amount, and what to send instead. The reasons with a text of their own are not among them. */
export type AskAgainReason = Exclude<PhotoUnsureReason, 'not_finished' | 'shift_open' | 'already_counted' | 'too_many'>;

const ASK_AGAIN: Readonly<Record<AskAgainReason, readonly [what: string, fix: string]>> = {
  no_report: ['На фото не видно отчёта терминала', 'Отправьте новое фото: весь отчёт целиком, экран или чек.'],
  readings_differ: ['Цифры на фото читаются неуверенно', 'Отправьте новое фото: ближе, резко и без бликов.'],
  not_confirmed: ['Виден не весь отчёт или его номер', 'Отправьте новое фото: чтобы у каждого отчёта был виден номер и все суммы.'],
  no_amount: ['На фото не видно, сколько оплатили безналичными', 'Отправьте новое фото: список Z-отчётов, где видны продажи наличными и безналичными.'],
  no_file: ['Telegram не отдал фото', 'Отправьте его ещё раз, как фото, а не файлом.'],
  no_answer: ['Сейчас не получилось прочитать фото', 'Отправьте его ещё раз через пару минут.'],
};

export function unsureText(businessDate: string, reason: AskAgainReason): string {
  const [what, fix] = ASK_AGAIN[reason];
  return lines(`⚠️ ${what}, сумма не записана.`, `📷 ${fix}`, sameCaption(businessDate));
}

/** An X report, or one whose closing time is not on the photo: its figures may still grow, so it is not counted. */
export function shiftOpenText(businessDate: string, reportNumbers: readonly number[]): string {
  return lines(
    ...reportNumbers.map((number) => `🔓 Отчёт № ${number}: смена ещё открыта или не видно время закрытия.`),
    '⚠️ Сумма не записана.',
    '🧾 Закройте смену на терминале (Z-отчёт) и отправьте фото ещё раз.',
    sameCaption(businessDate),
  );
}

export function dateHelpText(today: string): string {
  return lines(
    '❓ Не понял дату, фото не читал.',
    `✏️ Подпишите фото так: ${terminalPhotoCaption(today)}`,
    `📅 Дата не позже сегодняшней и не раньше чем ${MAX_DAYS_BACK} дней назад. Без даты считаю за сегодня.`,
  );
}

export function limitText(): string {
  return lines(`🛑 За сегодня уже ${MAX_PHOTOS_A_DAY} фото, больше не читаю.`, '📅 Отправьте это фото завтра, с датой отчёта в подписи.');
}

export const soonText = () => '⏳ Отчёты терминала в этой группе пока не читаю, скоро начну.';

/** Not the photo's fault: the models are not set up, or the database failed. */
export const failedText = () => '⚠️ Сейчас не получается прочитать фото. Отправьте его ещё раз чуть позже.';

/** What an approval did to the saved day; nothing is said while Terminal of the date is typed. */
export const DAY_LINES = {
  filled: (businessDate: string, amount: number) => `📥 В кассу за ${formatDateDigits(businessDate)} записано: Терминал ${sums(amount)}`,
  /** The day is saved with it, but its amount could not be read just now. */
  filledUnread: (businessDate: string) => `📥 Записано в кассу за ${formatDateDigits(businessDate)}`,
  waiting: () => '📝 Сумма попадёт в кассу при сохранении дня',
  kept: () => '🛠 Терминал за этот день записан вручную, сумма не изменена',
};

/** What a saved day of the reports has since a photo was taken back; null for a day without them. */
export function dayAfterCancelLine(businessDate: string, day: DayTerminal | null): string | null {
  if (day?.terminal_kind === 'report') return `📥 Терминал за ${formatDateDigits(businessDate)} теперь: ${sums(day.amount)}`;
  return day && isTerminalMissing(day) ? `⚠️ Терминал за ${formatDateDigits(businessDate)}: нет отчёта, отправьте фото` : null;
}

const numbersText = (reportNumbers: readonly number[]) => reportNumbers.map((number) => `№ ${number}`).join(', ');

/** Photos of the date that had left a report to the cancelled one went with it. */
export const sendAgainLine = (reportNumbers: readonly number[]) => (
  `📷 С ним отменены другие фото этого дня. Отправьте ещё раз отчёты: ${numbersText([...new Set(reportNumbers)])}`
);

/**
 * Reports that the cancelled photos counted and an approved photo of another date
 * shows without counting them. That photo stays as it is; whose day the report is,
 * only people know.
 */
export const uncountedLine = ({ businessDate, reportNumbers }: { businessDate: string; reportNumbers: readonly number[] }) => (
  `⚠️ На подтверждённом фото за ${formatDateDigits(businessDate)} есть ${reportNumbers.length === 1 ? 'отчёт' : 'отчёты'} ${numbersText(reportNumbers)}: теперь это не посчитано ни за один день. `
  + `Если относится к ${formatDateDigits(businessDate)}, отправьте то фото ещё раз: ${terminalPhotoCaption(businessDate)}`
);

/** The bot's message under a photo that was taken back together with the one whose button was pressed. */
export function cancelledTogetherText(photo: { businessDate: string; cardAmount: number | null }, dayLine: string | null, name: string): string {
  return lines(
    headingText(photo.businessDate, photo.cardAmount ?? 0),
    '♻️ Отменено вместе с другим фото этого дня: у них был общий отчёт',
    dayLine,
    `↩️ Отменил(а): ${name}`,
  );
}

/** What became of a photo, for the bot's message under it. */
export interface PhotoFate {
  status: 'approved' | 'denied';
  /** Who approved or denied it. */
  name: string;
  /** Lines about the day, between who approved and who cancelled. */
  day?: ReadonlyArray<string | null>;
  /** Who took it back. */
  cancelledBy?: string;
}

const APPROVED = '✅ Подтвердил(а): ';
/** The lines the bot added to its message itself: they are written anew, not kept. */
const FATE_LINES = [APPROVED, '📥', '📝', '🛠'];

/** The bot's message once somebody pressed a button: `shown` as it was, or its heading when Telegram did not send it, then what became of the photo. */
export function decidedText(shown: string | null, photo: { businessDate: string; cardAmount: number | null }, { status, name, day = [], cancelledBy }: PhotoFate): string {
  return lines(
    ...(shown?.split('\n').filter((line) => !FATE_LINES.some((start) => line.startsWith(start))) ?? [headingText(photo.businessDate, photo.cardAmount ?? 0)]),
    status === 'approved' ? `${APPROVED}${name}` : `❌ Отклонено: ${name}. Отправьте новое фото.`,
    ...day,
    cancelledBy !== undefined && `↩️ Отменил(а): ${cancelledBy}`,
  );
}

/** The group's notice of a saved day whose Terminal is another one now: an edited message tells nobody. Without the amounts (null) when they could not be read. */
export function terminalChangedText(businessDate: string, change: TerminalChange | null, name: string, again: ReadonlyArray<string | null> = []): string {
  const said = (day: DayTerminal) => (isTerminalMissing(day) ? 'нет отчёта' : sums(day.amount));
  return lines(
    `💳 Терминал за ${formatDateDigits(businessDate)} изменён`,
    change && `↔️ Было: ${said(change.before)}, стало: ${said(change.after)}`,
    `👤 ${name}`,
    ...again,
  );
}

/** To the person who pressed, at most 200 characters. */
export const PRESS_TEXTS = {
  saved: (decision: 'approved' | 'denied' | 'withdrawn') => (
    { approved: '✅ Подтверждено', denied: '❌ Отклонено. Отправьте новое фото.', withdrawn: '↩️ Отменено' }[decision]
  ),
  decidedBefore: (decision: 'approved' | 'denied' | 'withdrawn', name: string) => (
    `${{ approved: '✅ Уже подтверждено', denied: '❌ Уже отклонено', withdrawn: '↩️ Уже отменено' }[decision]}: ${name}`
  ),
  notAllowed: () => '🔒 Нажать может тот, кто отправил фото, или администратор группы.',
  countedMeanwhile: (counted: { reportNumber: number; businessDate: string } | null) => (counted
    ? `♻️ Отчёт № ${counted.reportNumber} уже подтверждён по другому фото за ${formatDateDigits(counted.businessDate)}. Нажмите «Неверно».`
    : '♻️ Отчёт с этого фото уже подтверждён по другому фото. Нажмите «Неверно».'),
  needsReread: () => '♻️ Один из отчётов был посчитан по другому фото, а его отменили. Нажмите «Неверно» и отправьте это фото ещё раз.',
  dayCollected: () => '🔒 День закрыт. Владелец должен открыть его, затем нажмите ещё раз.',
  moneySpent: () => '⛔ Деньги терминала за этот день уже потрачены или собраны, отменить нельзя.',
  unknown: () => '❓ Этого фото больше нет, отправьте новое.',
  failed: () => '⚠️ Не получилось, нажмите ещё раз.',
};
