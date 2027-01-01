import { qrIncomeOf } from '../calculations/qrMoney';
import { isTerminalMissing } from '../calculations/terminalReports';
import { addPaymentTotals, type InstantRange, type PaymentTotals } from '../calculations/onlinePayments';
import type { DayTerminal } from '../repositories/dailyCash';
import type { PaymentDayMessageRow, ServiceTotals } from '../repositories/paymentDays';
import { terminalPhotoCaption } from '../terminalField';
import { lines, noticeDate, sum } from './messageParts';
import { allServicesLine, momentText, paymentsCount, serviceTotalLine } from './onlinePaymentsLines';

/**
 * What the club's group is told about a day's online payments, and when
 * nothing is (docs/plans/click-payments-bot.md, slice 3). Pure: the rows of
 * one day in, one message or none out. Neutral words only: a difference
 * between Terminal and the online payments may be the bank card machine's.
 *
 * On a day whose QR field the app fills (243) the payments are income there and
 * Terminal is without them, so the two are never compared: the group is told
 * what went into QR, that it could not be counted, or what came too late for it.
 *
 * A Terminal that comes from the approved report photos (265) and has none is
 * said to be 0 without a report, and never compared. Its later changes are the
 * payments bot's to tell, with who made them (`terminalReports/intake.ts`).
 */

/** A day's totals and the time they cover. */
export interface DayTotals {
  services: ServiceTotals[];
  range: InstantRange;
  /** For a late update: what the time the group was last told about has now (`toldTotals`). */
  toldNow?: ServiceTotals[] | null;
}

export interface PaymentDayDecision {
  /** Null when there is nothing new to tell. */
  text: string | null;
  services: ServiceTotals[];
  /** Whether `services` is what the group knows from now on. */
  baseline: boolean;
  /** What `services` cover; null when they are the ones the group had before. */
  range: InstantRange | null;
}

const MARK = '🔄 Обновление';

/** The services in whole UZS, as the Terminal field takes them. */
export const wholeTotal = (services: readonly ServiceTotals[]) => Math.round(addPaymentTotals(services).total);

const totalsByName = (services: readonly ServiceTotals[]) => new Map(services.map(({ name, count, total }) => [name, { count, total }]));
const NONE: PaymentTotals = { count: 0, total: 0 };

/** What each service has now that it did not have before; nothing for one that has the same or less. */
export function addedPayments(before: readonly ServiceTotals[], after: readonly ServiceTotals[]): ServiceTotals[] {
  const had = totalsByName(before);
  return after.flatMap(({ name, count, total }) => {
    const { count: oldCount, total: oldTotal } = had.get(name) ?? NONE;
    const added = { name, count: count - oldCount, total: addPaymentTotals([{ count: 0, total }, { count: 0, total: -oldTotal }]).total };
    return added.count > 0 && added.total > 0 ? [added] : [];
  });
}

/** Whether both have the same payments; a service without any is the same as one that is not there. */
export function sameTotals(one: readonly ServiceTotals[], other: readonly ServiceTotals[]): boolean {
  const [a, b] = [totalsByName(one), totalsByName(other)];
  return [...new Set([...a.keys(), ...b.keys()])].every((name) => {
    const [left, right] = [a.get(name) ?? NONE, b.get(name) ?? NONE];
    return left.count === right.count && left.total === right.total;
  });
}

function fullText(date: string, { services, range }: DayTotals, updated: boolean, ...more: Array<string | null>): string {
  return dayText('💳 Онлайн-оплаты', date, { services, range }, updated, ...more);
}

function dayText(title: string, date: string, { services, range }: DayTotals, updated: boolean, ...more: Array<string | null>): string {
  return lines(
    updated && MARK,
    `${title} за ${noticeDate(date)}`,
    ...services.map(({ name, ...totals }, place) => serviceTotalLine(name, totals, place)),
    allServicesLine(addPaymentTotals(services)),
    `🕓 С ${momentText(range.start, date)} до ${momentText(range.end, date)}`,
    ...more,
  );
}

function terminalLines(terminal: number, online: number): string[] {
  const difference = terminal - online;
  const sign = difference > 0 ? '+' : difference < 0 ? '−' : '';
  return [`🏧 Терминал в кассе: ${sum(terminal)}`, `⚖️ Терминал − онлайн: ${sign}${sum(Math.abs(difference))}`];
}

const shortText = (date: string, terminal: number, online: number, updated: boolean) => (
  lines(updated && MARK, `📅 ${noticeDate(date)}`, ...terminalLines(terminal, online))
);

const QR_TITLE = '💳 QR-оплаты';
const terminalMissingText = (date: string) => `⚠️ Терминал: 0, нет отчёта. Отправьте фото с подписью ${terminalPhotoCaption(date)}`;
const qrRecorded = (income: number) => `✅ Записано в доход как QR: ${sum(income)}`;

/** A day without a payment from any source: most likely the bot heard nothing. */
const NONE_HEARD = '⚠️ За этот день в приложение не пришло ни одной онлайн-оплаты: проверьте бота';

/** What a counted QR amount was made of; Terminal beside it, as it no longer has these payments. */
const qrText = (date: string, totals: DayTotals, updated: boolean, income: number, terminal: number | null) => dayText(
  QR_TITLE, date, totals, updated,
  addPaymentTotals(totals.services).count === 0 ? NONE_HEARD : null,
  qrRecorded(income),
  terminal === null ? terminalMissingText(date) : `🏧 Терминал без QR: ${sum(terminal)}`,
);

const qrUncountedText = (date: string, isMissing: boolean) => lines(
  `⚠️ QR-оплаты за ${noticeDate(date)} не посчитаны, доход дня без них`,
  '🔁 Откройте этот день в кассе и нажмите «Посчитать ещё раз»',
  isMissing && terminalMissingText(date),
);

/** A day whose QR amount the app keeps: `qr` null while it is not counted. */
interface QrState {
  income: number | null;
}

/** Of the day's settled rows the last that says it. */
const lastQr = (history: readonly PaymentDayMessageRow[]): QrState | null => {
  const row = history.findLast(({ qr_kind: kind }) => kind === 'auto');
  return row ? { income: qrIncomeOf(row) } : null;
};

/** What the group already knows of the day, from its settled rows, oldest first. */
interface Known {
  /** Something about the day was posted, or perhaps posted. */
  told: boolean;
  /** The totals it was last given; null when it was given none. */
  services: ServiceTotals[] | null;
  /** The last saved Terminal amount it knows, with the online total it was compared with. */
  terminal: { amount: number; online: number } | null;
}

function knownFrom(history: readonly PaymentDayMessageRow[]): Known {
  const known: Known = { told: false, services: null, terminal: null };
  for (const row of history) {
    if (row.outcome === null || row.outcome === 'expired') continue;
    if (row.outcome === 'sent' || (row.outcome === 'failed' && row.baseline)) known.told = true;
    if (row.baseline && row.services) known.services = row.services;
    // A silent save is known too: its Terminal amount is the total the group has.
    if (row.terminal !== null && row.outcome !== 'failed') {
      known.terminal = { amount: Number(row.terminal), online: wholeTotal(row.services ?? known.services ?? []) };
    }
  }
  return known;
}

/** The time covered by the totals of a settled or counted row; null for one that never had any. */
const rowRange = (row: PaymentDayMessageRow): InstantRange | null => (
  row.services && row.counted_from && row.counted_until ? { start: new Date(row.counted_from), end: new Date(row.counted_until) } : null
);

/** Totals of some moment, and the range to read them again over for payments that came late. */
export interface AnnouncedTotals {
  services: ServiceTotals[];
  range: InstantRange & { importedBefore: Date };
}

/** The totals of a message are read a moment before its row, or later. */
const READ_BEFORE_ROW_MS = 2 * 60_000;

/**
 * An import of old messages (241) is never late news. So what was imported
 * after these totals were read is left out when they are compared with now. A
 * payment imported between that moment and the reading is left out too, although
 * the totals have it: the day then has less than was told, which is settled
 * without a message.
 */
function announced(row: PaymentDayMessageRow | undefined): AnnouncedTotals | null {
  const range = row ? rowRange(row) : null;
  return row?.services && range
    ? { services: row.services, range: { ...range, importedBefore: new Date(Date.parse(row.created_at) - READ_BEFORE_ROW_MS) } }
    : null;
}

/** The totals the group was last given, with the time they cover. */
export function toldTotals(history: readonly PaymentDayMessageRow[]): AnnouncedTotals | null {
  return announced(history.findLast((row) => row.settled_at !== null && row.baseline && row.services !== null));
}

/** The same of a row Telegram refused for good. */
export function refusedTotals(row: PaymentDayMessageRow): AnnouncedTotals | null {
  return announced(row.outcome === 'failed' && !row.baseline ? row : undefined);
}

/**
 * What to say about this row. `history` is the day's settled rows before it,
 * oldest first; `live` the day's totals for a row that carries none of its
 * own (null when the day has not started). `saved` is the Terminal of the day's
 * entry as it is now, for a row of a save or an edit.
 */
export function decidePaymentDayMessage(
  row: PaymentDayMessageRow, history: readonly PaymentDayMessageRow[], live: DayTotals | null, saved: DayTerminal | null = null,
): PaymentDayDecision {
  const known = knownFrom(history);
  const own = rowRange(row);
  const at = new Date(row.created_at);
  const totals: DayTotals = row.services && own ? { services: row.services, range: own } : live ?? { services: [], range: { start: at, end: at } };
  const { services, range } = totals;
  const nothing = (baseline: boolean): PaymentDayDecision => ({ text: null, services, baseline, range });

  if (row.kind === 'count') {
    // The same totals, but over a longer time: from now on that is what the group knows.
    if (known.services && sameTotals(known.services, services)) return nothing(true);
    return { text: fullText(row.date, totals, known.told), services, baseline: true, range };
  }

  if (row.kind === 'late') {
    // What arrived since, not what a moved close brought along.
    const added = addedPayments(known.services ?? [], live?.toldNow ?? services);
    if (added.length === 0) return nothing(true);
    const more = added.map(({ name, count, total }) => `➕ ${name}: ${sum(total)} (${paymentsCount(count)})`);
    const income = lastQr(history)?.income ?? null;
    return {
      text: income === null
        ? fullText(row.date, totals, true, ...more)
        : dayText(QR_TITLE, row.date, totals, true, ...more, qrRecorded(income), '⚠️ Поступило после сохранения дня: в доход не вошло'),
      services,
      baseline: true,
      range,
    };
  }

  const isFromReports = saved?.terminal_kind === 'report' || saved?.terminal_kind === 'missing';
  const isMissing = saved !== null && isTerminalMissing(saved);
  // A photo approved between the save and its message is in it.
  const terminal = isFromReports ? saved.amount : Number(row.terminal ?? 0);
  if (row.qr_kind === 'auto') {
    const income = qrIncomeOf(row);
    // Counted by this very save. Anything else about the day the correction's own notice says.
    if (row.services && income !== null) return { text: qrText(row.date, totals, known.told, income, isMissing ? null : terminal), services, baseline: true, range };
    const before = lastQr(history);
    return { text: income === null && (before === null || before.income !== null) ? qrUncountedText(row.date, isMissing) : null, services: known.services ?? [], baseline: false, range: null };
  }
  if (isFromReports && row.kind === 'edit') return { text: null, services: known.services ?? services, baseline: false, range: null };
  if (isMissing) {
    const text = addPaymentTotals(services).count === 0
      ? lines(`📅 ${noticeDate(row.date)}`, terminalMissingText(row.date))
      : fullText(row.date, totals, known.told, terminalMissingText(row.date));
    return { text, services, baseline: true, range };
  }
  const compared = (online: number) => known.terminal?.amount === terminal && known.terminal.online === online;

  // Saved with a count. The group has it, unless its message never went out.
  if (row.services) {
    const online = wholeTotal(services);
    const updated = row.kind === 'edit' || known.terminal !== null;
    if (!known.services || !sameTotals(known.services, services)) {
      return { text: fullText(row.date, totals, known.told, ...terminalLines(terminal, online)), services, baseline: true, range };
    }
    // Equal needs no words, unless the group was last given a Terminal amount that was not.
    const equalSoFar = known.terminal === null || known.terminal.amount === known.terminal.online;
    if (compared(online) || (terminal === online && equalSoFar)) return nothing(false);
    return { text: shortText(row.date, terminal, online, updated), services, baseline: false, range };
  }

  if (row.kind === 'save') {
    const online = wholeTotal(services);
    if (addPaymentTotals(services).count === 0) return nothing(true);
    if (known.services && sameTotals(known.services, services) && compared(online)) return nothing(true);
    return { text: fullText(row.date, totals, known.told, ...terminalLines(terminal, online)), services, baseline: true, range };
  }

  // An edit: against what the group was told, or, when it was told nothing, the day's payments as they are.
  const base = known.services ?? services;
  const online = wholeTotal(base);
  const baseline = known.services === null;
  const covered = baseline ? range : null;
  if (addPaymentTotals(base).count === 0 || compared(online)) return { text: null, services: base, baseline, range: covered };
  return { text: shortText(row.date, terminal, online, true), services: base, baseline, range: covered };
}
