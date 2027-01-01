import { formatCurrency } from '../formatters';
import { terminalPhotoCaption } from '../terminalField';
import type { ExchangeMethod } from '../calculations/moneyExchanges';
import { isTerminalMissing, type TerminalKindRow } from '../calculations/terminalReports';
import { isQrUncounted, qrIncomeOf, type QrIncomeRow, type ShownMethod } from '../calculations/qrMoney';
import type { CollectedDayMoney } from '../usecases/dayCollected';
import { targetChatId } from './clubChat';
import { exchangeAmounts, exchangeMethods, exchangeReserveNote } from './exchangeNotification';
import { RUSSIAN_EXPENSE_CATEGORY_LABELS } from './expenseCategoryLabels';
import { expenseDollars, expenseFigure, expenseFromReserve, expenseMethod, expenseSource, expenseSourceAndMethod } from './expenseNotification';
import { authorLine, commentLine, details, lines, method as methodLabel, noticeDate, sum } from './messageParts';
import { sendTelegramMessage } from './sendDailyFinanceReport';

/**
 * Club-group notices for entries that were deleted or corrected. A deleted
 * entry keeps its original announcement and the notice is posted as a reply
 * to it; a corrected one has its announcement edited, which makes no sound in
 * Telegram, so the change also posts its own message.
 */

const category = (value: string) => RUSSIAN_EXPENSE_CATEGORY_LABELS[value] ?? value;

export interface ExpenseNoticeRow {
  amount: number;
  category: string;
  comment: string | null;
  date: string;
  payment_method: string | null;
  payment_source: string | null;
  usd_amount?: number | string | null;
  usd_rate?: number | string | null;
  paid_from_reserve?: boolean | null;
}

const paymentLabel = (expense: ExpenseNoticeRow) => expenseMethod(expense.payment_method, expenseDollars(expense), expenseFromReserve(expense));

/** "$90" for a USD-account expense, whose sums the database set (184); otherwise its sums. */
const figure = (expense: ExpenseNoticeRow) => expenseFigure(Number(expense.amount), expenseDollars(expense));

const expenseDetails = (expense: ExpenseNoticeRow) => {
  const [paidFrom, paidWith] = expenseSourceAndMethod(
    expense.payment_source, expense.payment_method, expenseDollars(expense), expenseFromReserve(expense),
  );
  return details(paidFrom, category(expense.category), paidWith, noticeDate(expense.date));
};

export function buildExpenseDeletedNotice(expense: ExpenseNoticeRow, deletedBy: string): string {
  return lines(
    `🗑 Удалён расход${expenseFromReserve(expense) ? ' из резерва, деньги вернулись в резерв' : ''}: ${figure(expense)}`,
    expenseDetails(expense),
    commentLine(expense.comment),
    `Удалил(а) ${deletedBy}`,
  );
}

/** The current expense, then "Field: old → new" for each field that changed. */
export function buildExpenseChangedNotice(before: ExpenseNoticeRow, after: ExpenseNoticeRow, changedBy: string): string {
  const changes: Array<[string, string, string]> = [
    ['Сумма', figure(before), figure(after)],
    ['Источник', expenseSource(before.payment_source, expenseFromReserve(before)), expenseSource(after.payment_source, expenseFromReserve(after))],
    ['Категория', category(before.category), category(after.category)],
    ['Оплата', paymentLabel(before), paymentLabel(after)],
    ['Дата', noticeDate(before.date), noticeDate(after.date)],
  ];
  const commentChanged = (before.comment ?? '') !== (after.comment ?? '');
  return lines(
    `✏️ Изменён расход${expenseFromReserve(after) ? ' из резерва' : ''}: ${figure(after)}`,
    expenseDetails(after),
    ...changes.filter(([, old, now]) => old !== now).map(([label, old, now]) => `${label}: ${old} → ${now}`),
    commentChanged ? `Комментарий: ${before.comment || '—'} → ${after.comment || '—'}` : commentLine(after.comment),
    `Изменил(а) ${changedBy}`,
  );
}

export interface ExchangeNoticeRow {
  date: string;
  from_method: ExchangeMethod;
  to_method: ExchangeMethod;
  from_amount: number | string;
  to_amount: number | string;
  comment: string | null;
}

export function buildExchangeDeletedNotice(exchange: ExchangeNoticeRow, deletedBy: string): string {
  return lines(
    `🗑 Удалён обмен: ${exchangeAmounts(exchange.from_method, Number(exchange.from_amount), exchange.to_method, Number(exchange.to_amount))}`,
    details(
      exchangeMethods(exchange.from_method, exchange.to_method),
      // Undoing it reverses the reserve move it made (143).
      exchangeReserveNote(exchange.from_method, exchange.to_method)
        && (exchange.to_method === 'usd' ? 'доллары вышли из резерва' : 'доллары вернулись в резерв'),
      noticeDate(exchange.date),
    ),
    commentLine(exchange.comment),
    `Удалил(а) ${deletedBy}`,
  );
}

export interface IncomeNoticeRow extends QrIncomeRow, TerminalKindRow {
  date: string;
  cash_income: number | null;
  terminal_income: number | null;
  card_income: number | null;
  playstation_income: number | null;
}

const incomeParts = (entry: IncomeNoticeRow): Array<[string, number]> => [
  ['Наличные', Number(entry.cash_income ?? 0)],
  ['Терминал', Number(entry.terminal_income ?? 0)],
  ['QR', qrIncomeOf(entry) ?? 0],
  ['Карта', Number(entry.card_income ?? 0)],
  ['PlayStation', Number(entry.playstation_income ?? 0)],
];
const incomeTotal = (entry: IncomeNoticeRow) => incomeParts(entry).reduce((total, [, amount]) => total + amount, 0);
const incomeDetails = (entry: IncomeNoticeRow) => details(
  ...incomeParts(entry).filter(([, amount]) => amount !== 0).map(([label, amount]) => `${label} ${formatCurrency(amount)}`),
  // Said, never left to read as an amount of 0.
  isTerminalMissing(entry) && 'Терминал: 0, нет отчёта',
  isQrUncounted(entry) && 'QR не посчитано',
  noticeDate(entry.date),
);

export function buildIncomeDeletedNotice(entry: IncomeNoticeRow, deletedBy: string): string {
  return lines(
    `🗑 Удалена выручка: ${sum(incomeTotal(entry))}`,
    incomeDetails(entry),
    `Удалил(а) ${deletedBy}`,
  );
}

/** The QR amount as a change says it: one the app could not count yet is not 0. */
const qrText = (entry: IncomeNoticeRow) => (isQrUncounted(entry) ? 'не посчитано' : formatCurrency(qrIncomeOf(entry) ?? 0));

/** The same of Terminal on a day without an approved report. */
const terminalText = (entry: IncomeNoticeRow) => (isTerminalMissing(entry) ? '0 (нет отчёта)' : formatCurrency(Number(entry.terminal_income ?? 0)));

/** The corrected income entry, then "Field: old → new" for each field that changed. */
export function buildIncomeChangedNotice(
  before: IncomeNoticeRow & { comment?: string | null },
  after: IncomeNoticeRow & { comment?: string | null },
  changedBy: string,
): string {
  const afterParts = incomeParts(after);
  // Both amounts can be 0 and still say something new: a report was approved, or taken back.
  const terminalFound = isTerminalMissing(before) !== isTerminalMissing(after);
  const changes = incomeParts(before)
    .map(([label, old], index) => [label, old, afterParts[index][1]] as const)
    .filter(([label, old, now]) => (old !== now || (terminalFound && label === 'Терминал')) && label !== 'QR')
    .map(([label, old, now]) => (label === 'Терминал' ? `${label}: ${terminalText(before)} → ${terminalText(after)}` : `${label}: ${formatCurrency(old)} → ${formatCurrency(now)}`))
    .concat(qrText(before) === qrText(after) ? [] : [`QR: ${qrText(before)} → ${qrText(after)}`]);
  const commentChanged = (before.comment ?? '') !== (after.comment ?? '');
  return lines(
    `✏️ Изменена выручка: ${sum(incomeTotal(after))}`,
    incomeDetails(after),
    ...changes,
    before.date !== after.date && `Дата: ${noticeDate(before.date)} → ${noticeDate(after.date)}`,
    commentChanged ? `Комментарий: ${before.comment || '—'} → ${after.comment || '—'}` : commentLine(after.comment),
    `Изменил(а) ${changedBy}`,
  );
}

const DAY_METHOD_LINES: Record<ShownMethod, string> = {
  cash: '💵 Наличные',
  terminal: '🏧 Терминал',
  qr: '📱 QR-код',
  card: '💳 Карта',
  playstation: '🕹 PlayStation',
};

/**
 * A business date was ticked as collected in Reports, which closes the day.
 * Kept short (owner's ask, 19 Dec 2026): each method's money for the day as
 * Reports' day header shows it (what is left after the till paid the day's
 * expenses, `loadCollectedDayMoney`), the bar's money for the day ("В кассу
 * бара за день"), then the total collected. A line whose amount is 0 is left
 * out. QR payments have their own line beside Terminal, as in the header.
 * Without the day's money (the read failed) the total line names its methods. The total line is the Game Club money closing the day collected
 * (`taken`, `collectClosedDay`), and "Собрано из бара" the bar cash it
 * collected, never added in. Both are that day's own money only (owner, 26 Dec
 * 2026), less when part of it was collected or spent before. So a close sends
 * one message (owner's ask, 14 Dec 2026). `terminalMissing`: no terminal report
 * of the day was approved, so its Terminal is 0 (275), which the last line says.
 */
export function buildDayCollectedNotice(
  isoDate: string,
  collectedBy: string,
  money?: CollectedDayMoney | null,
  taken?: Partial<Record<string, number>> | null,
  terminalMissing = false,
): string {
  const title = `✅ День собран: ${noticeDate(isoDate)} · ${collectedBy}`;
  const missingLine = terminalMissing && `⚠️ Терминал: 0, нет отчёта. Фото можно подтвердить и после закрытия: ${terminalPhotoCaption(isoDate)}`;
  if (!money) return lines(title, ...(taken ? collectedLines(taken, true) : []), missingLine);
  const takenLines = taken ? collectedLines(taken, false) : [];
  return lines(
    title,
    ...money.methods.filter((line) => line.amount !== 0).map((line) => `${DAY_METHOD_LINES[line.method]}: ${sum(line.amount)}`),
    money.barLeft !== 0 && `🍺 Бар: ${sum(money.barLeft)}`,
    ...takenLines,
    missingLine,
  );
}

/** What a collect took, by method, without zeros; the bar's cash on its own line, never in the Game Club sum. */
function collectedParts(amounts: Partial<Record<string, number>>) {
  const parts = Object.entries(amounts).filter(([method, amount]) => method !== 'bar' && Number(amount) > 0);
  return {
    parts,
    total: parts.reduce((total, [, amount]) => total + Number(amount), 0),
    bar: Number(amounts.bar ?? 0),
    methods: parts.map(([method, amount]) => `${methodLabel(method)} ${formatCurrency(Number(amount))}`),
  };
}

/** The collect folded into the day-closed notice (owner's ask, 14 Dec 2026): one message per close, not two; its total only, the methods are listed above it (19 Dec 2026). */
function collectedLines(amounts: Partial<Record<string, number>>, withMethods: boolean): string[] {
  const { parts, total, bar, methods } = collectedParts(amounts);
  return [
    parts.length > 0 ? `💼 Собрано: ${sum(total)}${withMethods ? ` (${methods.join(' · ')})` : ''}` : '',
    bar > 0 ? `💼 Собрано из бара: ${sum(bar)}` : '',
  ].filter(Boolean);
}

/**
 * A collector took money out of the admin's till (169). The bar's cash (`bar`,
 * 201) is a line of its own and never part of the Game Club sum.
 */
export function buildMoneyCollectedNotice(
  isoDate: string,
  amounts: Partial<Record<string, number>>,
  collectedBy: string,
  comment?: string | null,
): string {
  const { parts, total, bar, methods } = collectedParts(amounts);
  return lines(
    parts.length > 0 ? `💼 Деньги собраны: ${sum(total)}` : '💼 Деньги собраны',
    bar > 0 && `🍺 Бар: ${sum(bar)}`,
    details(...methods, noticeDate(isoDate)),
    authorLine(collectedBy, comment),
  );
}

/** An owner removed a collected tick, which reopens the day for changes. */
export function buildDayUncollectedNotice(isoDate: string, removedBy: string): string {
  return `↩️ День снова открыт: ${noticeDate(isoDate)} · ${removedBy}`;
}

/**
 * Posts `text` to the club's own configured group, as a reply to
 * `replyToMessageId` when given (from `clubMessageToReplyTo`, which only
 * accepts a message in that group). Best-effort: a missing group or bot
 * token, or a Telegram failure, is logged and never thrown, so an already
 * committed change is never reported as failed.
 */
export async function sendClubNotice(
  clubId: string,
  text: string,
  context: Record<string, unknown>,
  replyToMessageId?: number | null,
): Promise<boolean> {
  const chatId = targetChatId(clubId);
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!chatId || !botToken) return false;
  try {
    await sendTelegramMessage({ botToken, chatId, text, ...(replyToMessageId ? { replyToMessageId } : {}) });
    return true;
  } catch (error) {
    console.error('[telegram/entry-change] notice failed', {
      clubId, ...context, error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
