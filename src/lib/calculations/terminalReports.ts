/**
 * Card terminal reports read from a photo of the terminal's screen or of its printed report
 * (docs/plans/terminal-report-photos.md). Pure: what a reading must have to be
 * used, when two readings of one photo agree, and the card money of a report.
 *
 * The screen shows a report in two ways, and neither has everything: the
 * list has card sales and returns but no counter, and the lower part of one
 * report has the lifetime counters but no card sales. The printed one
 * has the sales, and its counters are not read. `totalReceived` is cash
 * and card together, so it is never taken for the card amount.
 */

import { serverTodayIso, tashkentInstant } from '@/lib/utils';

export type TerminalReportKind = 'x' | 'z';

/** Where a daily cash row's Terminal comes from (265): the approved reports, none of them, or maintenance; null or absent where it is typed. */
export interface TerminalKindRow {
  terminal_kind?: 'report' | 'missing' | 'maintenance' | null;
}

/** A day saved without an approved report: its Terminal counts as 0, also once the day is closed, until a photo is approved (275). Said wherever the 0 is shown. */
export const isTerminalMissing = (row: TerminalKindRow): boolean => row.terminal_kind === 'missing';

/** One report as it was read. A field is null when it is not clearly on the photo. */
export interface TerminalReportReading {
  /** The terminal's serial number, the same in the header of its screens and after "Terminal S/R" on paper: a report sent both ways is one report. */
  terminalNumber: string | null;
  reportNumber: number | null;
  kind: TerminalReportKind | null;
  /** `2026-01-05T14:03:09` in the terminal's own time, or `14:03:09` when no date is on screen. */
  openedAt: string | null;
  closedAt: string | null;
  cardSales: number | null;
  cardReturns: number | null;
  cashSales: number | null;
  cashReturns: number | null;
  /** Cash and card together. */
  totalReceived: number | null;
  /** Lifetime counters of the terminal at the end of this report. */
  grossCash: number | null;
  grossCard: number | null;
}

export type AcceptedTerminalReport = TerminalReportReading & { terminalNumber: string; reportNumber: number };

export type ReadingRejection = 'no_terminal_number' | 'no_report_number' | 'no_card_figure' | 'bad_amount';

/** What was wrong with a report that was seen but not used, to be told to the people who sent its photo. */
export type ReportProblem = { reportNumber: number | null } & (
  | { cause: Exclude<ReadingRejection, 'bad_amount'> | 'no_cash_figure' | 'no_returns' | 'returns_above_sales' | 'counter' | 'paper_head' | 'paper_kind' | 'paper_unread' | 'two_papers' | 'unknown_layout' | 'times_differ' | 'closing_unclear' }
  | { cause: 'bad_amount'; amount: number }
  /** Cash and card together are not the total beside them: of sales or of returns. */
  | { cause: 'sums'; of: 'sales' | 'returns'; cash: number; card: number; total: number }
  /** Operations were counted without an amount, or an amount without operations. */
  | { cause: 'count'; of: 'sales' | 'returns'; count: number; total: number }
  /** All sales of a printed report are not its total received. */
  | { cause: 'total'; sales: number; total: number }
  /** Lines of this block of a printed report were not read. */
  | { cause: 'paper_lines'; block: 'sales' | 'returns' | 'total' }
  /** Two readings of one photo gave different figures. */
  | { cause: 'differs'; field: ReportAmountField; first: number; second: number }
  /** Two readings have the same figures but another closing. */
  | { cause: 'closings_differ'; first: string; second: string }
);

export type ReportAmountField = (typeof AMOUNTS)[number];

const AMOUNTS = ['cardSales', 'cardReturns', 'cashSales', 'cashReturns', 'totalReceived', 'grossCash', 'grossCard'] as const;

/** Only whole sums: the clubs take no tiyin, so a fraction is a misread digit or point, and it is refused, never rounded. */
const isWhole = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** The figure a report was refused for as `bad_amount`. */
export const badAmount = (reading: TerminalReportReading): number => AMOUNTS.map((field) => reading[field]).find((value) => value !== null && !isWhole(value)) ?? 0;

/** A terminal counts its reports one by one, so a longer number is a misread one (and may not fit the database's integer). */
const MAX_REPORT_NUMBER = 9_999_999;

export const isReportNumber = (value: number | null): value is number => value !== null && isWhole(value) && value > 0 && value <= MAX_REPORT_NUMBER;

/** Whether a report can be used at all; a card cut off by the photo's edge usually cannot. */
export function acceptReading(reading: TerminalReportReading): { ok: true; report: AcceptedTerminalReport } | { ok: false; reason: ReadingRejection } {
  const { terminalNumber, reportNumber } = reading;
  if (!terminalNumber || !/^\d+$/.test(terminalNumber)) return { ok: false, reason: 'no_terminal_number' };
  if (!isReportNumber(reportNumber)) return { ok: false, reason: 'no_report_number' };
  if (AMOUNTS.some((field) => reading[field] !== null && !isWhole(reading[field]))) return { ok: false, reason: 'bad_amount' };
  if (reading.cardSales === null && reading.grossCard === null) return { ok: false, reason: 'no_card_figure' };
  return { ok: true, report: { ...reading, terminalNumber, reportNumber } };
}

/** The clock time of `2026-01-05T14:03:09` or `14:03:09`. */
const clockOf = (time: string) => time.slice(time.indexOf('T') + 1);

/** What both readings saw of a time: all of it, its clock time when only one saw the date, or undefined when they differ. */
function commonTime(first: string, second: string): string | undefined {
  if (first === second) return first;
  if (first.includes('T') && second.includes('T')) return undefined;
  return clockOf(first) === clockOf(second) ? clockOf(first) : undefined;
}

/** What two readings of one report have in common, or null when a field both have differs. A field only one has is not confirmed: null. */
function commonReport(first: TerminalReportReading, second: TerminalReportReading): TerminalReportReading | null {
  let differs = false;
  const same = <T>(a: T | null, b: T | null): T | null => {
    if (a === null || b === null) return null;
    if (a !== b) differs = true;
    return a;
  };
  const sameTime = (a: string | null, b: string | null) => {
    if (a === null || b === null) return null;
    const time = commonTime(a, b);
    if (time === undefined) differs = true;
    return time ?? null;
  };
  const common: TerminalReportReading = {
    terminalNumber: same(first.terminalNumber, second.terminalNumber),
    reportNumber: same(first.reportNumber, second.reportNumber),
    // One look that saw an X report is enough: such a report must not pass for a closed one.
    kind: same(first.kind, second.kind) ?? (first.kind === 'x' || second.kind === 'x' ? 'x' : null),
    openedAt: sameTime(first.openedAt, second.openedAt),
    closedAt: sameTime(first.closedAt, second.closedAt),
    cardSales: same(first.cardSales, second.cardSales),
    cardReturns: same(first.cardReturns, second.cardReturns),
    cashSales: same(first.cashSales, second.cashSales),
    cashReturns: same(first.cashReturns, second.cashReturns),
    totalReceived: same(first.totalReceived, second.totalReceived),
    grossCash: same(first.grossCash, second.grossCash),
    grossCard: same(first.grossCard, second.grossCard),
  };
  return differs ? null : common;
}

/** The reports of two readings paired by number, or null when they are not the same reports. */
function pairReports(first: readonly TerminalReportReading[], second: readonly TerminalReportReading[]) {
  const byNumber = new Map(second.map((report) => [report.reportNumber, report]));
  const numbers = new Set(first.map((report) => report.reportNumber));
  // A number read twice in one photo is a misread number.
  if (byNumber.size !== second.length || numbers.size !== first.length || first.length !== second.length) return null;
  const pairs: [TerminalReportReading, TerminalReportReading][] = [];
  for (const report of first) {
    const other = byNumber.get(report.reportNumber);
    if (!other) return null;
    pairs.push([report, other]);
  }
  return pairs;
}

/** Two readings of one photo: the same reports, and the same value in every field both have. */
export function sameReading(first: readonly TerminalReportReading[], second: readonly TerminalReportReading[]): boolean {
  return pairReports(first, second)?.every(([a, b]) => commonReport(a, b) !== null) ?? false;
}

/**
 * The screen shows both lifetime counters or none. One alone is a line that is
 * hard to read, and the card amount of the next report may be counted from it: a
 * wrong digit there would make that amount wrong, with no cash counter to show it.
 */
const withBothCounters = (report: TerminalReportReading): TerminalReportReading => (
  report.grossCash !== null && report.grossCard !== null ? report : { ...report, grossCash: null, grossCard: null }
);

/**
 * The reports two readings of one photo agree on, with only the values both of
 * them saw, or null when they do not agree or too little is left of a report. A
 * lifetime counter stays only together with the other one.
 */
export function confirmedReports(first: readonly TerminalReportReading[], second: readonly TerminalReportReading[]): AcceptedTerminalReport[] | null {
  const pairs = pairReports(first, second);
  if (!pairs) return null;
  const reports: AcceptedTerminalReport[] = [];
  for (const [a, b] of pairs) {
    const common = commonReport(a, b);
    const accepted = common && acceptReading(withBothCounters(common));
    if (!accepted?.ok) return null;
    reports.push(accepted.report);
  }
  return reports;
}

/**
 * The first thing two readings of one photo differ in, where both saw it; null when they do not show the same reports, or one saw less.
 * The amounts of all reports come first and the closings last: a closing is named only when it is all that was seen to differ,
 * not when a kind or a terminal's number does too, which has no words of its own (null).
 */
export function readingDifference(first: readonly TerminalReportReading[], second: readonly TerminalReportReading[]): ReportProblem | null {
  const pairs = pairReports(first, second) ?? [];
  for (const [a, b] of pairs) {
    for (const field of AMOUNTS) {
      const [one, other] = [a[field], b[field]];
      if (one !== null && other !== null && one !== other) return { cause: 'differs', reportNumber: a.reportNumber, field, first: one, second: other };
    }
  }
  const opening = pairs.find(([a, b]) => a.openedAt !== null && b.openedAt !== null && commonTime(a.openedAt, b.openedAt) === undefined);
  if (opening) return { cause: 'times_differ', reportNumber: opening[0].reportNumber };
  if (pairs.some(([a, b]) => (['kind', 'terminalNumber'] as const).some((field) => a[field] !== null && b[field] !== null && a[field] !== b[field]))) return null;
  for (const [{ reportNumber, closedAt }, { closedAt: other }] of pairs) {
    if (closedAt !== null && other !== null && commonTime(closedAt, other) === undefined) return { cause: 'closings_differ', reportNumber, first: closedAt, second: other };
  }
  return null;
}

/** Which report it is: a terminal counts its own. */
export type ReportId = Pick<AcceptedTerminalReport, 'terminalNumber' | 'reportNumber'>;

const isSameReport = (one: ReportId, other: ReportId) => one.terminalNumber === other.terminalNumber && one.reportNumber === other.reportNumber;

/** To the minute: `2026-01-05T14:03`. */
const MINUTE_LENGTH = 16;

/**
 * Whether two readings with different numbers are one report, one of the numbers
 * misread: both closed in the same second, or in the same minute under the same report
 * number, as the seconds of a faint slip are misread too. Without the date of either
 * closing it cannot be told. Two terminals closed in the same second look the same and
 * are taken for one: the second is then refused, and never counted twice. The approval
 * has the same rule (272).
 */
function hasSameClosing(one: ReportToMatch, other: ReportToMatch): boolean {
  if (!one.closedAt || !other.closedAt || !FULL_TIME.test(one.closedAt) || !FULL_TIME.test(other.closedAt)) return false;
  return one.closedAt === other.closedAt
    || (one.reportNumber === other.reportNumber && one.closedAt.slice(0, MINUTE_LENGTH) === other.closedAt.slice(0, MINUTE_LENGTH));
}

/** What tells whether a report was counted already; the terminal's number is null in a row without one. */
export interface ReportToMatch {
  terminalNumber: string | null;
  reportNumber: number;
  closedAt: string | null;
}

/** The approved reading that counts this report already: by its numbers, else by its closing (`hasSameClosing`). */
export const countedReadingOf = (report: ReportToMatch, approved: readonly ApprovedReading[]): ApprovedReading | null => {
  const counted = approved.filter((reading) => reading.counted);
  return counted.find((reading) => reading.terminalNumber === report.terminalNumber && reading.reportNumber === report.reportNumber)
    ?? counted.find((reading) => hasSameClosing(reading, report)) ?? null;
};

/** Why `reportCardAmount` gives nothing for a report: the first of its rules that it does not keep. */
export function amountProblem({ reportNumber, cardSales, cardReturns, cashSales, cashReturns, totalReceived }: AcceptedTerminalReport): ReportProblem {
  if (cardSales === null) return { cause: 'no_card_figure', reportNumber };
  if (cashSales === null) return { cause: 'no_cash_figure', reportNumber };
  if (cardReturns === null) return { cause: 'no_returns', reportNumber };
  if (cardReturns > cardSales || (cashReturns ?? 0) > cashSales) return { cause: 'returns_above_sales', reportNumber };
  const sales = cardSales + cashSales;
  if (totalReceived !== null && totalReceived !== sales && totalReceived !== sales - cardReturns - (cashReturns ?? 0)) {
    return { cause: 'sums', of: 'sales', reportNumber, cash: cashSales, card: cardSales, total: totalReceived };
  }
  return { cause: 'counter', reportNumber };
}

/**
 * The reports of cancelled photos that are in no amount any more although an
 * approved photo of a date still shows them: it had left them to the cancelled
 * one. By date, each with its report numbers. `approved` is what the approved
 * photos have of these reports now (`fetchApprovedReadings`).
 */
export function uncountedReports(cancelled: readonly ReportId[], approved: readonly ApprovedReading[]): Array<{ businessDate: string; reportNumbers: number[] }> {
  const left = approved.filter((reading) => cancelled.some((report) => isSameReport(report, reading))
    && !approved.some((other) => other.counted && isSameReport(other, reading)));
  return [...new Set(left.map(({ businessDate }) => businessDate))].sort().map((businessDate) => ({
    businessDate,
    reportNumbers: [...new Set(left.filter((reading) => reading.businessDate === businessDate).map(({ reportNumber }) => reportNumber))].sort((a, b) => a - b),
  }));
}

/** A report whose figures are final. An X report is taken in the middle of a shift, and its figures still grow. */
export const isClosed = ({ kind, closedAt }: TerminalReportReading) => kind !== 'x' && closedAt !== null;

/**
 * Sales minus returns of one kind of money (cash or card): from the growth of
 * its lifetime counter, else from its two lines. Null when neither is known,
 * undefined when the counter fell or does not fit the lines.
 */
function netMoney(sales: number | null, returns: number | null, growth: number | null): number | null | undefined {
  const net = sales !== null && returns !== null ? sales - returns : null;
  if (growth === null) return net;
  if (growth < 0 || (net !== null && net !== growth) || (sales !== null && growth > sales)) return undefined;
  return growth;
}

/**
 * Card money of a report, or null when anything it needs is missing or two
 * figures of the report do not fit together. It comes from:
 *
 * - card sales minus card returns, only when cash sales were read too. The
 *   lower part of a report has neither sales line, so card sales read alone can
 *   be the total received, put in the wrong place;
 * - or the growth of the lifetime card counter since `previous`, only when that
 *   is the closed report right before this one: over a gap, or from the middle
 *   of a shift, the growth is not this report's money.
 *
 * When both are known they must agree, and cash and card together must be the
 * total received. It has not been seen yet whether the terminal prints that
 * total before or after returns, so either fits. Growth alone needs the total: a
 * misread digit of the counter has nothing else against it.
 */
export function reportCardAmount(report: AcceptedTerminalReport, previous: AcceptedTerminalReport | null): number | null {
  const { cardSales, cardReturns, cashSales, cashReturns, totalReceived } = report;
  const isRightBefore = previous !== null && previous.terminalNumber === report.terminalNumber
    && previous.reportNumber === report.reportNumber - 1 && isClosed(previous);
  const growthOf = (counter: 'grossCard' | 'grossCash') => {
    const [now, before] = [report[counter], isRightBefore ? previous[counter] : null];
    return now !== null && before !== null ? now - before : null;
  };
  const cardGrowth = growthOf('grossCard');
  const card = netMoney(cardSales, cardReturns, cardGrowth);
  const cash = netMoney(cashSales, cashReturns, growthOf('grossCash'));
  if (card === undefined || cash === undefined || card === null || card < 0 || (cash !== null && cash < 0)) return null;
  if (cardGrowth === null && cashSales === null) return null;
  if (totalReceived === null) return cardSales !== null && cardReturns !== null ? card : null;

  const afterReturns = cash !== null ? card + cash : null;
  let beforeReturns: number | null = null;
  if (cardSales !== null && cashSales !== null) beforeReturns = cardSales + cashSales;
  else if (afterReturns !== null && cardReturns !== null && cashReturns !== null) beforeReturns = afterReturns + cardReturns + cashReturns;
  // With no cash figure, all that is known is that the card money is a part of the total.
  const fits = afterReturns === null && beforeReturns === null
    ? card <= totalReceived
    : totalReceived === afterReturns || totalReceived === beforeReturns;
  return fits ? card : null;
}

/**
 * A card amount from here on is shown with a caution: well above any report seen so
 * far, and what a small report becomes with two zeros too many, the decimals of a
 * printed report whose point is faint.
 */
const HIGH_CARD_AMOUNT = 5_000_000;

/** Whether a report's card money is too much to be believed without a second look. */
export const isHighCardAmount = (amount: number | null): boolean => amount !== null && amount >= HIGH_CARD_AMOUNT;

/** A reading of a report on a photo a person approved. */
export type ApprovedReading = AcceptedTerminalReport & {
  /** Whether that photo's amount has this report; false when an earlier photo's had it already. */
  counted: boolean;
  /** The business date that photo is for. */
  businessDate: string;
};

/**
 * Where a report stands to the moment a club's Terminal began to come from
 * reports; the days before it were typed by hand, with their reports' money.
 */
export type ReportAtStart =
  /** Closed before it: that money is in the typed days. */
  | 'before'
  /** Closed at or after it, but most of the shift was before it: the last typed day's, closed late. */
  | 'typed_shift'
  /** It is not known on which side it was closed. */
  | 'unknown'
  /** Closed at or after it and counted, but it was opened before, or that cannot be told: it can hold sales of the typed days. */
  | 'opened_unknown'
  /** All of it is after the start; or the club has none, or another photo counted the report. */
  | 'after';

/** Whether the report's money is in the days typed by hand, so that no photo may count it. */
export const isOfTypedDays = (atStart: ReportAtStart): boolean => atStart === 'before' || atStart === 'typed_shift';

export interface PhotoReportAmount {
  report: AcceptedTerminalReport;
  /** `reportCardAmount`, null when it is not certain. */
  amount: number | null;
  /** The approved reading that already counted this report; the photo's amount is then without it. */
  countedBefore: ApprovedReading | null;
  atStart: ReportAtStart;
}

/** From when a club's Terminal comes from reports, and the moment its photo is judged at. */
export interface ReportsSince {
  start: Date;
  now: Date;
}

/** The terminal's clock may be this much ahead. */
const CLOCK_DRIFT_MS = 5 * 60 * 1_000;

const FULL_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const CLOCK_TIME = /^\d{2}:\d{2}:\d{2}$/;

/** The instant of a time on the terminal's screen or paper, which have Tashkent time; null unless both its date and its clock time were read. */
function screenInstant(time: string | null): Date | null {
  const [, date, ...clock] = FULL_TIME.exec(time ?? '') ?? [];
  if (!date) return null;
  const [hour, minute, second] = clock.map(Number);
  return tashkentInstant(date, hour, minute, second);
}

/**
 * The latest moment a report closed at `closed` can have been opened. The list
 * shows only the clock time of the opening: that time last passed on the closing
 * date, or on the day before when the shift went over midnight. A longer shift was
 * opened earlier still. Null when no time was read, or one after the closing.
 */
function latestOpening(openedAt: string | null, closed: Date): Date | null {
  const dated = screenInstant(openedAt);
  if (dated !== null) return dated <= closed ? dated : null;
  if (openedAt === null || !CLOCK_TIME.test(openedAt)) return null;
  const [hour, minute, second] = openedAt.split(':').map(Number);
  const sameDay = tashkentInstant(serverTodayIso(closed), hour, minute, second);
  return sameDay <= closed ? sameDay : new Date(sameDay.getTime() - 24 * 60 * 60 * 1_000);
}

/**
 * A shift closed at or after the start belongs to the side where most of it was.
 * Without the date of its opening it may have been open for days, so it is never
 * sure to be all after the start.
 */
function placeByShift(openedAt: string | null, closed: Date, start: Date): ReportAtStart {
  const opened = latestOpening(openedAt, closed);
  if (opened === null) return 'opened_unknown';
  if (opened >= start) return screenInstant(openedAt) === null ? 'opened_unknown' : 'after';
  return opened.getTime() + closed.getTime() < 2 * start.getTime() ? 'typed_shift' : 'opened_unknown';
}

/**
 * Where each report stands to `start`. A terminal closes its reports one after
 * another, so one with only a clock time is after the start when a report of the
 * same terminal with a lower number is known to be: on this photo, or counted
 * from an approved one. The last typed day's shift, closed late, shows that as
 * well as any other: what comes after it was opened after it was closed. A date
 * that cannot be was misread and says nothing: a closing in the future, or a closing
 * or an opening before the start after such a report. One that is only long
 * ago is taken as it is, as old reports stay in the terminal's list.
 */
function placeAtStart({ start, now }: ReportsSince, reports: readonly AcceptedTerminalReport[], approved: readonly ApprovedReading[]) {
  const latest = now.getTime() + CLOCK_DRIFT_MS;
  const isSince = (time: string | null) => { const at = screenInstant(time); return at !== null && at >= start && at.getTime() <= latest; };
  const closedSince = [...reports, ...approved.filter(({ counted }) => counted)].filter((report) => isClosed(report) && isSince(report.closedAt));
  return (report: AcceptedTerminalReport): ReportAtStart => {
    const followsOne = closedSince.some(({ terminalNumber, reportNumber }) => terminalNumber === report.terminalNumber && reportNumber < report.reportNumber);
    const closed = screenInstant(report.closedAt);
    if (closed !== null && closed < start) return followsOne ? 'unknown' : 'before';
    if (closed === null) return followsOne && CLOCK_TIME.test(report.closedAt ?? '') ? 'after' : 'unknown';
    if (!isSince(report.closedAt)) return 'unknown';
    if (!followsOne) return placeByShift(report.openedAt, closed, start);
    const opened = latestOpening(report.openedAt, closed);
    return opened !== null && opened < start ? 'unknown' : 'after';
  };
}

/**
 * The card money of one photo: the sum of its reports, but for those an
 * approved photo already counted. Null when the amount of any report on it is
 * not certain: a sum without one of them would look complete. With `since`, whose
 * start is the first moment of the club's first day of reports, one of the days typed by hand is left
 * out as well, and one that may have been makes the amount unknown. The caller
 * refuses a photo with a report that is not closed (`isClosed`): its figures
 * still grow, and once counted it would keep the final ones out. `approved` are
 * the club's approved readings of these reports and of the ones right before
 * them, the newest first, those closed at the same moment, and with `since` also the last dated one before those.
 */
export function photoCardAmount(
  reports: readonly AcceptedTerminalReport[], approved: readonly ApprovedReading[], since: ReportsSince | null = null,
): { amount: number | null; reports: PhotoReportAmount[] } {
  const placeOf = since && placeAtStart(since, reports, approved);
  const amounts = reports.map((report): PhotoReportAmount => {
    const readingsOf = (reportNumber: number) => approved.filter((reading) => reading.terminalNumber === report.terminalNumber && reading.reportNumber === reportNumber);
    // Only the lower part of a report has the counter, so not every reading of the one before will do.
    const previous = readingsOf(report.reportNumber - 1).find((reading) => isClosed(reading) && reading.grossCard !== null) ?? null;
    const countedBefore = countedReadingOf(report, approved);
    return { report, amount: reportCardAmount(report, previous), countedBefore, atStart: placeOf && !countedBefore ? placeOf(report) : 'after' };
  });
  const amount = amounts.reduce<number | null>((sum, item) => {
    if (isOfTypedDays(item.atStart)) return sum;
    return sum === null || item.amount === null || item.atStart === 'unknown' ? null : sum + (item.countedBefore ? 0 : item.amount);
  }, 0);
  return { amount, reports: amounts };
}

/** Whether the photo's amount has this report. */
export const isInAmount = ({ countedBefore, atStart }: PhotoReportAmount): boolean => countedBefore === null && !isOfTypedDays(atStart);

/** A report in a photo's amount whose shift was opened on another business date than the photo is for. */
export interface OtherDateShift {
  reportNumber: number;
  opened: Date;
  /** False when only the clock time of the opening was read: it can have been opened earlier still. */
  isOpeningDated: boolean;
  closedAt: string | null;
}

/**
 * The reports in the amount whose shift does not belong to `businessDate`: a shift is
 * of the business date it was opened on, as it closes the next morning. Without the date of
 * the opening it is the last time it was that o'clock before the closing; when that is
 * not known either, nothing is said. Only to be asked about: a shift opened after
 * midnight or open for days can be meant for another date.
 */
export function otherDateShifts(reports: readonly PhotoReportAmount[], businessDate: string, businessDayStartHour: number): OtherDateShift[] {
  return reports.filter(isInAmount).flatMap(({ report: { reportNumber, openedAt, closedAt } }) => {
    const closed = screenInstant(closedAt);
    const opened = closed ? latestOpening(openedAt, closed) : screenInstant(openedAt);
    return opened && serverTodayIso(opened, businessDayStartHour) !== businessDate
      ? [{ reportNumber, opened, isOpeningDated: screenInstant(openedAt) !== null, closedAt }]
      : [];
  });
}

/**
 * The numbers between the terminal's latest counted report and the ones in this
 * photo's amount that are not on the photo, as ranges: a terminal numbers its reports one by
 * one, so their photos were not approved. `seen`: the numbers on the photo that are
 * in no figure of it. Empty when this photo is of an older report.
 */
export function skippedReports(reports: readonly PhotoReportAmount[], seen: readonly number[], latestCounted: number | null): Array<[from: number, to: number]> {
  if (latestCounted === null) return [];
  const last = Math.max(...reports.filter(isInAmount).map(({ report }) => report.reportNumber));
  const shown = [...new Set([...reports.map(({ report }) => report.reportNumber), ...seen])].filter((number) => number > latestCounted && number <= last).sort((a, b) => a - b);
  return shown.flatMap((number, index): Array<[number, number]> => {
    const before = index === 0 ? latestCounted : shown[index - 1];
    return number - before > 1 ? [[before + 1, number - 1]] : [];
  });
}

export interface CounterChainBreak {
  terminalNumber: string;
  reportNumber: number;
  /** The figure two photos of this closed report differ in; not set when the report does not follow from the one before. */
  differs?: (typeof AMOUNTS)[number];
  /** The previous report's card counter plus this report's card sales minus its card returns; with `differs`, the figure on the earlier photo. */
  expected: number;
  /** This report's card counter; with `differs`, the figure on the later photo. */
  actual: number;
}

/**
 * Where the reports of a terminal do not add up: a wrong digit in one of them.
 * The counter and the card sales of a report are on different screens, so
 * several readings of one closed report are put together first. When two of
 * them have different figures that is a break of its own, and the report is not
 * compared with its neighbours, as it is not known which figure is right.
 *
 * An X report, or one without a closing time, can be from the middle of the
 * shift: it is neither put together with other readings of its number nor
 * compared with them, and no report is counted on from it. Only its own figures
 * are checked against the closed report before it. Reports with a gap between
 * them, or without the figures, are not compared either.
 */
export function counterChainBreaks(reports: readonly AcceptedTerminalReport[]): CounterChainBreak[] {
  const breaks: CounterChainBreak[] = [];
  const closed = new Map<string, AcceptedTerminalReport>();
  const unclear = new Set<string>();
  const keyOf = (terminalNumber: string, reportNumber: number) => `${terminalNumber}/${reportNumber}`;
  for (const report of reports.filter(isClosed)) {
    const { terminalNumber, reportNumber } = report;
    const key = keyOf(terminalNumber, reportNumber);
    const known = closed.get(key);
    if (!known) {
      closed.set(key, { ...report });
      continue;
    }
    for (const field of AMOUNTS) {
      const [earlier, later] = [known[field], report[field]];
      if (earlier === null) known[field] = later;
      else if (later !== null && later !== earlier) {
        breaks.push({ terminalNumber, reportNumber, differs: field, expected: earlier, actual: later });
        unclear.add(key);
      }
    }
  }
  for (const key of unclear) closed.delete(key);
  for (const { terminalNumber, reportNumber, cardSales, cardReturns, grossCard } of [...closed.values(), ...reports.filter((report) => !isClosed(report))]) {
    const before = closed.get(keyOf(terminalNumber, reportNumber - 1))?.grossCard ?? null;
    if (before === null || grossCard === null || cardSales === null || cardReturns === null) continue;
    const expected = before + cardSales - cardReturns;
    if (expected !== grossCard) breaks.push({ terminalNumber, reportNumber, expected, actual: grossCard });
  }
  return breaks.sort((a, b) => a.terminalNumber.localeCompare(b.terminalNumber) || a.reportNumber - b.reportNumber);
}
