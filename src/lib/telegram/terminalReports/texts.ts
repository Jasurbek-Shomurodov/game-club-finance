import type { OtherDateShift, PhotoReportAmount, ReportAmountField, ReportProblem } from '@/lib/calculations/terminalReports';
import type { DayTerminal } from '@/lib/repositories/dailyCash';
import type { TerminalChange } from '@/lib/repositories/terminalReports';
import { formatClubTime, formatCurrency, formatDateDigits, formatUnitCurrency } from '@/lib/formatters';
import { isHighCardAmount, isInAmount, isTerminalMissing } from '@/lib/calculations/terminalReports';
import { serverTodayIso } from '@/lib/utils';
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

/** What else is on the photo, or is missing between it and the approved ones. */
export interface AmountNotes {
  /** Reports seen on it that are in no figure of the answer. */
  dropped?: readonly number[];
  /** Those of them beside a printed report, which is read alone; the others were cut off by the photo's edge. */
  besidePaper?: readonly number[];
  /** The first moment the club's Terminal comes from reports. */
  start?: Date | null;
  otherDates?: readonly OtherDateShift[];
  /** Ranges of numbers no approved photo has. */
  skipped?: ReadonlyArray<readonly [from: number, to: number]>;
}

const droppedLines = ({ dropped = [], besidePaper = [] }: AmountNotes) => dropped.map((number) => (besidePaper.includes(number)
  ? `⚠️ Отчёт № ${number} не посчитан, отправьте его отдельным фото`
  : `⚠️ Не посчитан отчёт № ${number}: виден не полностью`));

/** With the hour: a night shift of the last typed day closes on the start date itself. */
const momentText = (start: Date) => `${formatDateDigits(serverTodayIso(start))} ${formatClubTime(start)}`;

/** A time as the terminal shows it, without the seconds: `31.12.2026 16:30`, or `16:30` where no date is on screen. */
const screenTimeText = (time: string | null) => {
  const [clock, date] = (time ?? '').split('T').reverse();
  return [date && formatDateDigits(date), clock.slice(0, 5)].filter(Boolean).join(' ');
};

/** The report was counted with another number, its own or its terminal's: one of the two was misread. */
const sameClosingLine = (reportNumber: number, { reportNumber: countedNumber, businessDate }: { reportNumber: number; businessDate: string }) => `${
  countedNumber === reportNumber
    ? `♻️ Отчёт № ${reportNumber} уже подтверждён за ${formatDateDigits(businessDate)} с тем же временем закрытия, но с другим номером терминала`
    : `♻️ Отчёт № ${reportNumber} закрыт в то же время, что и отчёт № ${countedNumber}, подтверждённый за ${formatDateDigits(businessDate)}`
}: второй раз не считаю. Если это разные отчёты, напишите владельцу.`;

/** A report that is in no amount, and why; null for one that is counted. */
function leftOutLine({ report, countedBefore, atStart }: PhotoReportAmount, start: Date | null): string | null {
  if (countedBefore) {
    return countedBefore.terminalNumber === report.terminalNumber && countedBefore.reportNumber === report.reportNumber
      ? countedLine(report.reportNumber, countedBefore.businessDate)
      : sameClosingLine(report.reportNumber, countedBefore);
  }
  if (atStart === 'typed_shift') {
    return `✍️ Отчёт № ${report.reportNumber} не считаю: это смена дня, введённого вручную (открыта ${screenTimeText(report.openedAt)}, закрыта ${screenTimeText(report.closedAt)})`;
  }
  return start && atStart === 'before' ? `✍️ Отчёт № ${report.reportNumber} закрыт до ${momentText(start)}: Терминал за те дни введён вручную, не считаю` : null;
}

/** The first report of a club's first day can be of a shift that was open before it. */
function openedBeforeLine(reports: readonly PhotoReportAmount[], start: Date | null): string | null {
  const numbers = reports.filter(({ atStart }) => atStart === 'opened_unknown').map(({ report }) => report.reportNumber);
  return start && numbers.length > 0
    ? `⚠️ Смена могла начаться раньше ${momentText(start)}: ${numbersText(numbers)}. Если в ней есть продажи за дни, введённые вручную, нажмите «Неверно» и напишите владельцу.`
    : null;
}

/** More lines than this would hide the question under a photo of the list. */
const MAX_DATE_LINES = 3;

/** The reports whose shift was opened on another business date than the caption's, as when a photo is sent without a date after the day rolled over. */
function otherDateLines(shifts: readonly OtherDateShift[], businessDate: string): string[] {
  /** `01.01`; with the year when it is not the photo's, as it may have been misread. */
  const dayText = (date: string) => formatDateDigits(date).slice(0, date.slice(0, 4) === businessDate.slice(0, 4) ? 5 : undefined);
  const lineOf = ({ reportNumber, opened, isOpeningDated, closedAt }: OtherDateShift) => {
    const [openedDay, openedClock] = [dayText(serverTodayIso(opened)), formatClubTime(opened)];
    const [closedClock, closedDate] = (closedAt ?? '').split('T').reverse();
    return `⚠️ Отчёт № ${reportNumber}: смена открыта ${isOpeningDated ? `${openedDay} ${openedClock}` : `${openedClock} (вероятно, ${openedDay})`}, закрыта ${
      [closedDate && dayText(closedDate), closedClock.slice(0, 5)].filter(Boolean).join(' ')}, а фото за ${formatDateDigits(businessDate)}. Проверьте дату.`;
  };
  const more = shifts.length - MAX_DATE_LINES;
  return [...shifts.slice(0, MAX_DATE_LINES).map(lineOf), ...(more > 0 ? [`⚠️ И ещё отчётов с другой датой: ${more}`] : [])];
}

/** Numbers between the last approved report of the terminal and this one: a photo was forgotten, or a number misread. */
function skippedLine(ranges: ReadonlyArray<readonly [number, number]>): string | null {
  if (ranges.length === 0) return null;
  const isOne = ranges.length === 1 && ranges[0][0] === ranges[0][1];
  const numbers = ranges.map(([from, to]) => (from === to ? `№ ${from}` : `№ ${from}–${to}`)).join(', ');
  return isOne ? `⚠️ Отчёт ${numbers} не подтверждён` : `⚠️ Отчёты ${numbers} не подтверждены`;
}

/** The figures to compare with the report: also those that are not in the amount, so that cash read as card is seen. */
function reportLine({ report, amount }: PhotoReportAmount): string | null {
  if (amount === null) return null;
  const { cashSales, cardSales, cardReturns, totalReceived } = report;
  return `🧾 Отчёт № ${report.reportNumber}: ${[
    cashSales !== null && `наличные ${sums(cashSales)}`,
    // Without the sales line it is the growth of the counter.
    `безналичные ${sums(cardSales ?? amount)}`,
    cardSales !== null && cardReturns !== null && cardReturns > 0 && `возврат безналичных ${sums(cardReturns)}`,
    totalReceived !== null && `всего ${sums(totalReceived)}`,
  ].filter(Boolean).join(', ')}`;
}

/** An amount no shift has had: the decimals of a printed report may have been read as two more digits. */
function highAmountLine(reports: readonly PhotoReportAmount[]): string | null {
  const numbers = reports.filter((item) => isInAmount(item) && isHighCardAmount(item.amount)).map(({ report }) => report.reportNumber);
  return numbers.length > 0 ? `⚠️ Необычно большая сумма: ${numbersText(numbers)}. Сверьте с отчётом, нет ли лишних нулей, и только потом нажимайте «Верно».` : null;
}

/** What was read, what was seen but left out, what to check, and the question the two buttons answer. What stays once one is pressed: `decidedText`. */
export function amountText(businessDate: string, amount: number, reports: readonly PhotoReportAmount[], notes: AmountNotes = {}): string {
  const { start = null, otherDates = [], skipped = [] } = notes;
  return lines(
    headingText(businessDate, amount),
    ...reports.map((item) => leftOutLine(item, start) ?? reportLine(item)),
    ...droppedLines(notes),
    skippedLine(skipped),
    openedBeforeLine(reports, start),
    highAmountLine(reports),
    ...otherDateLines(otherDates, businessDate),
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

/** Every report on the photo was counted before or is of the typed days, so there is no amount to ask about. */
export function nothingNewText(reports: readonly PhotoReportAmount[], notes: Pick<AmountNotes, 'dropped' | 'besidePaper' | 'start'> = {}): string {
  return lines(
    ...reports.map((item) => leftOutLine(item, notes.start ?? null)),
    ...droppedLines(notes),
    '📷 Если нужен другой отчёт, отправьте его фото.',
  );
}

/** Why the photo has no amount, and what to send instead. The reasons with a text of their own are not among them. */
export type AskAgainReason = Exclude<PhotoUnsureReason, 'not_finished' | 'cut_off' | 'shift_open' | 'already_counted' | 'before_start' | 'too_many'>;

/** A terminal shows its reports on the screen or only prints them; the labels in brackets are those of the paper, which is in Uzbek. */
const Z_REPORT = 'список Z-отчётов на экране или бумажный Z-отчёт';
const SALES = 'наличные (Naqd), безналичные (Naqdsiz) и время';

const ASK_AGAIN: Readonly<Record<AskAgainReason, readonly [what: string, fix: string]>> = {
  no_report: ['На фото не видно отчёта терминала', `Отправьте новое фото: ${Z_REPORT}, где видны ${SALES}.`],
  readings_differ: ['Цифры на фото читаются неуверенно', `Отправьте новое фото ближе, резко и без бликов: ${Z_REPORT}, где видны ${SALES}.`],
  not_confirmed: ['Виден не весь отчёт или его номер', `Отправьте новое фото: ${Z_REPORT}, где видны номер, ${SALES}.`],
  no_amount: ['На фото не видно, сколько оплатили безналичными', `Отправьте новое фото: ${Z_REPORT}, где видны ${SALES}.`],
  no_close_date: ['Непонятно, когда закрыт отчёт', 'Отправьте новое фото: список Z-отчётов, где над отчётом видна дата, а в нём время закрытия, или бумажный Z-отчёт с датой и временем «Vaqt yopilish».'],
  no_file: ['Telegram не отдал фото', 'Отправьте его ещё раз, как фото, а не файлом.'],
  no_answer: ['Сейчас не получилось прочитать фото', 'Отправьте его ещё раз через пару минут.'],
};

/** The photo itself is not understood; a terminal whose reports look different cannot be helped by another photo. */
const MAY_FAIL_AGAIN: ReadonlySet<AskAgainReason> = new Set(['no_report', 'readings_differ', 'not_confirmed', 'no_amount', 'no_close_date']);

const FIELD_NAMES: Readonly<Record<ReportAmountField, string>> = {
  cardSales: 'безналичные', cardReturns: 'возврат безналичных', cashSales: 'наличные', cashReturns: 'возврат наличных', totalReceived: 'всего',
  grossCash: 'гросс итог наличные', grossCard: 'гросс итог безналичные',
};
const PAPER_BLOCKS = { sales: 'продаж (Savdo)', returns: 'возвратов (QAYTARISH)', total: 'итога (Jami olingan)' };

/** With the seconds, as two closings can differ in them alone. */
const closingText = (time: string) => time.split('T').map((part) => (part.includes(':') ? part : formatDateDigits(part))).join(' ');

/** What was wrong with a report, with the figures that show it; never the terminal's number. */
function problemText(problem: ReportProblem): string {
  switch (problem.cause) {
    case 'no_terminal_number': return 'не виден номер терминала';
    case 'no_report_number': return 'не виден номер отчёта';
    case 'paper_head': return 'не видны номер отчёта и номер терминала вверху чека';
    case 'paper_kind': return 'не видно название отчёта вверху чека (Z-hisobot), а X-отчёт не считаю';
    case 'paper_unread': return 'строки отчёта прочитаны не по порядку';
    case 'two_papers': return 'на фото два бумажных отчёта, отправьте каждый отдельно';
    case 'unknown_layout': return 'непонятно, экран это или бумажный отчёт';
    case 'no_card_figure': return 'не видна сумма безналичных';
    case 'no_cash_figure': return 'не видна сумма наличных';
    case 'no_returns': return 'не видны возвраты';
    case 'returns_above_sales': return 'возвратов больше, чем продаж';
    case 'counter': return 'сумма не сходится со счётчиком прошлого отчёта';
    case 'times_differ': return 'время читается то так, то иначе';
    case 'closings_differ': return `закрытие читается то как ${closingText(problem.first)}, то как ${closingText(problem.second)}`;
    case 'closing_unclear': return 'дата и время закрытия читаются неуверенно. Если смена ещё открыта, сначала закройте её (Z-отчёт)';
    case 'paper_lines': return `не все строки ${PAPER_BLOCKS[problem.block]} читаются`;
    case 'bad_amount': return `сумма прочитана как ${formatUnitCurrency(problem.amount)}, а должна быть целой`;
    case 'sums': return `${problem.of === 'returns' ? 'возвраты: ' : ''}наличные ${formatUnitCurrency(problem.cash)} + безналичные ${formatUnitCurrency(problem.card)} ≠ всего ${formatUnitCurrency(problem.total)}, суммы не сходятся`;
    case 'count': return `${problem.of === 'returns' ? 'возвратов' : 'продаж'} ${problem.count}, а сумма ${formatUnitCurrency(problem.total)}, это не сходится`;
    case 'total': return `продажи ${formatUnitCurrency(problem.sales)} ≠ получено (Jami olingan) ${formatUnitCurrency(problem.total)}, суммы не сходятся`;
    case 'differs': return `сумма «${FIELD_NAMES[problem.field]}» читается то как ${formatCurrency(problem.first)}, то как ${formatCurrency(problem.second)}`;
  }
}

/** More would hide what to do. */
const MAX_PROBLEM_LINES = 3;

/** `problems`: what was wrong with the reports that were seen, a line for each. Without them no report was seen at all. */
export function unsureText(businessDate: string, reason: AskAgainReason, problems: readonly ReportProblem[] = []): string {
  const [what, fix] = reason === 'no_report' && problems.length > 0 ? ['Отчёт на фото виден, но прочитан не полностью', ASK_AGAIN.no_report[1]] : ASK_AGAIN[reason];
  const shown = problems.slice(0, MAX_PROBLEM_LINES);
  return lines(`⚠️ ${what}, сумма не записана.`, ...shown.map((problem) => `🧾 Отчёт${problem.reportNumber === null ? '' : ` № ${problem.reportNumber}`}: ${problemText(problem)}`),
    problems.length > shown.length && `🧾 И ещё отчётов: ${problems.length - shown.length}`, `📷 ${fix}`, sameCaption(businessDate), MAY_FAIL_AGAIN.has(reason) && '🆘 Если и второе фото не получится, напишите владельцу.');
}

/** An X report, or one no reading saw a closing time of: its figures may still grow, so it is not counted. */
export function shiftOpenText(businessDate: string, reportNumbers: readonly number[]): string {
  return lines(
    ...reportNumbers.map((number) => `🔓 Отчёт № ${number}: смена ещё открыта или не видно время закрытия.`),
    '⚠️ Сумма не записана.',
    '🧾 Закройте смену на терминале (Z-отчёт) и отправьте фото ещё раз.',
    '📷 Если она уже закрыта, отправьте фото, где видны дата и время закрытия (на бумаге «Vaqt yopilish»).',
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

/** A photo for a day before the club's Terminal began to come from reports. */
export function beforeStartText(businessDate: string, startsOn: string, today: string): string {
  return lines(
    `✍️ Терминал за ${formatDateDigits(businessDate)} вводится вручную, фото за этот день не считаю.`,
    // A caption of a day that has not come yet is refused, so none is given then.
    startsOn > today
      ? `📅 До ${formatDateDigits(startsOn)} Терминал вводится вручную. Отправляйте фото отчётов начиная с этого дня.`
      : `📅 По фото считаю только с ${formatDateDigits(startsOn)}. Подпись к фото: ${terminalPhotoCaption(startsOn)} или позже.`,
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
  /** The day had been closed without a report. Whether the amount is collected since, or by that very closing, is not known here. */
  closed: () => '🔒 День был закрыт без отчёта. Если эта сумма ещё не собрана, владелец собирает её за этот день в Отчётах: «Дневной доход клуба», затем «Забрать деньги».',
  waiting: () => '📝 Сумма попадёт в кассу при сохранении дня',
  kept: () => '🛠 Терминал за этот день записан вручную, сумма не изменена',
};

/** What a saved day of the reports has since a photo was taken back; null for a day without them. */
export function dayAfterCancelLine(businessDate: string, day: DayTerminal | null): string | null {
  if (day?.terminal_kind === 'report') return `📥 Терминал за ${formatDateDigits(businessDate)} теперь: ${sums(day.amount)}`;
  return day && isTerminalMissing(day) ? `⚠️ Терминал за ${formatDateDigits(businessDate)}: 0, нет отчёта. Отправьте фото` : null;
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

const CANCELLED_HEAD = '↩️ Отменено, сумма не считается';

/** The bot's message under a photo that was taken back together with the one whose button was pressed. */
export function cancelledTogetherText(photo: { businessDate: string; cardAmount: number | null }, dayLine: string | null, name: string): string {
  return lines(
    CANCELLED_HEAD,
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
/** The lines the bot added to its message itself once it was decided: they are written anew, not kept. */
const FATE_LINES = [APPROVED, '❌', '↩️', '📥', '📝', '🛠', '🔒', '⚠️ Терминал за', '📷 С ним отменены', '⚠️ На подтверждённом фото'];
/** What only helped to decide: the question, and a caution that names one of the two buttons, which are gone. */
const isForDecision = (line: string) => line.startsWith('❓') || /«(Верно|Неверно)»/.test(line);

/**
 * The bot's message once somebody pressed a button: what it showed without what was for
 * the decision, or its heading when Telegram did not send it, then what became of the
 * photo. An amount that does not count says so above it. It is made from the text as it
 * stands in the group, which may have been written by an earlier version of the bot.
 */
export function decidedText(shown: string | null, photo: { businessDate: string; cardAmount: number | null }, { status, name, day = [], cancelledBy }: PhotoFate): string {
  return lines(
    status === 'denied' ? '❌ Отклонено, в кассу не записано' : cancelledBy !== undefined && CANCELLED_HEAD,
    ...(shown?.split('\n').filter((line) => !isForDecision(line) && !FATE_LINES.some((start) => line.startsWith(start))) ?? [headingText(photo.businessDate, photo.cardAmount ?? 0)]),
    status === 'approved' ? `${APPROVED}${name}` : `❌ Отклонил(а): ${name}. Отправьте новое фото.`,
    ...day,
    cancelledBy !== undefined && `↩️ Отменил(а): ${cancelledBy}`,
  );
}

/** The group's notice of a saved day whose Terminal is another one now: an edited message tells nobody. Without the amounts (null) when they could not be read. */
export function terminalChangedText(businessDate: string, change: TerminalChange | null, name: string, again: ReadonlyArray<string | null> = []): string {
  const said = (day: DayTerminal) => (isTerminalMissing(day) ? '0 (нет отчёта)' : sums(day.amount));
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
  monthClosed: () => '🔒 Месяц закрыт, его суммы не меняются. Владелец может открыть месяц в приложении: «Прибыль владельца». Затем нажмите ещё раз.',
  dayCollected: () => '🔒 День закрыт. Владелец должен открыть его, затем нажмите ещё раз.',
  moneySpent: () => '⛔ Деньги терминала за этот день уже потрачены или собраны, отменить нельзя.',
  unknown: () => '❓ Этого фото больше нет, отправьте новое.',
  failed: () => '⚠️ Не получилось, нажмите ещё раз.',
};
