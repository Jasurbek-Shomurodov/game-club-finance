import { describe, expect, it } from 'vitest';
import { businessRangeInstants } from '@/lib/utils';
import {
  acceptReading,
  amountProblem,
  confirmedReports,
  counterChainBreaks,
  isClosed,
  isHighCardAmount,
  otherDateShifts,
  photoCardAmount,
  reportCardAmount,
  sameReading,
  skippedReports,
  uncountedReports,
  type AcceptedTerminalReport,
  type ApprovedReading,
  type PhotoReportAmount,
  type TerminalReportReading,
} from './terminalReports';

const NOTHING: TerminalReportReading = {
  terminalNumber: null, reportNumber: null, kind: null, openedAt: null, closedAt: null,
  cardSales: null, cardReturns: null, cashSales: null, cashReturns: null,
  totalReceived: null, grossCash: null, grossCard: null,
};

const report = (fields: Partial<AcceptedTerminalReport> = {}): AcceptedTerminalReport => ({
  ...NOTHING, terminalNumber: '1000000001', reportNumber: 12, ...fields,
});
/** Each report was closed at a moment of its own: two closed in the same second are one report. */
const closingOf = (reportNumber: number) => `2026-01-06T03:10:${String(reportNumber % 60).padStart(2, '0')}`;
/** A card of the list screen. */
const listed = (reportNumber: number, cardSales: number, fields: Partial<AcceptedTerminalReport> = {}) => report({
  reportNumber, kind: 'z', openedAt: '14:00:05', closedAt: closingOf(reportNumber), cardSales, cardReturns: 0, cashSales: 0, cashReturns: 0, ...fields,
});
/** The lower part of one report's screen. By default each report has 40 000 by card and 50 000 in cash, so the card counter should grow by 40 000. */
const lower = (reportNumber: number, grossCard: number, fields: Partial<AcceptedTerminalReport> = {}) => report({
  reportNumber, openedAt: '2026-01-05T14:00:05', closedAt: closingOf(reportNumber), cardReturns: 0, cashReturns: 0, totalReceived: 90_000, grossCash: 50_000 * reportNumber, grossCard, ...fields,
});

describe('acceptReading', () => {
  it('takes a report with card sales, or with only the card counter', () => {
    expect(acceptReading(listed(12, 40_000))).toEqual({ ok: true, report: listed(12, 40_000) });
    expect(acceptReading(lower(12, 5_000_000)).ok).toBe(true);
    expect(acceptReading(listed(12, 0)).ok).toBe(true);
    expect(acceptReading(listed(9_999_999, 40_000)).ok).toBe(true);
  });

  it.each([
    ['no_terminal_number', { terminalNumber: null }],
    ['no_terminal_number', { terminalNumber: '10OO1' }],
    ['no_report_number', { reportNumber: null }],
    ['no_report_number', { reportNumber: 0 }],
    ['no_report_number', { reportNumber: 1.5 }],
    ['no_report_number', { reportNumber: 10_000_000 }],
    ['no_report_number', { reportNumber: 3_000_000_000 }],
    ['no_card_figure', { cardSales: null }],
    ['bad_amount', { cardSales: -40_000 }],
    ['bad_amount', { cashSales: 100.5 }],
    ['bad_amount', { grossCard: Number.NaN }],
  ] as const)('refuses a report: %s %o', (reason, fields) => {
    expect(acceptReading({ ...listed(12, 40_000), ...fields })).toEqual({ ok: false, reason });
  });

  it('does not take the total received for a card figure', () => {
    expect(acceptReading(report({ totalReceived: 90_000 }))).toEqual({ ok: false, reason: 'no_card_figure' });
  });
});

describe('sameReading and confirmedReports', () => {
  it('agree on equal readings in any order', () => {
    const [a, b] = [listed(12, 40_000), listed(11, 25_000)];
    expect(sameReading([a, b], [b, a])).toBe(true);
    expect(confirmedReports([a, b], [b, a])).toEqual([a, b]);
  });

  it('differ on one amount, on a time, or on the terminal', () => {
    for (const other of [listed(12, 46_000), listed(12, 40_000, { openedAt: '14:00:06' }), listed(12, 40_000, { terminalNumber: '1000000007' })]) {
      expect(sameReading([listed(12, 40_000)], [other])).toBe(false);
      expect(confirmedReports([listed(12, 40_000)], [other])).toBeNull();
    }
  });

  it('differ when the reports are not the same ones', () => {
    expect(sameReading([listed(12, 40_000)], [listed(13, 40_000)])).toBe(false);
    expect(sameReading([listed(12, 40_000)], [listed(12, 40_000), listed(11, 25_000)])).toBe(false);
    expect(sameReading([listed(12, 40_000), listed(12, 40_000)], [listed(12, 40_000), listed(11, 25_000)])).toBe(false);
  });

  it('keep only what both readings saw', () => {
    const one = listed(12, 40_000, { closedAt: '03:10:12', cashSales: null });
    expect(sameReading([one], [listed(12, 40_000)])).toBe(true);
    expect(confirmedReports([listed(12, 40_000)], [one])).toEqual([one]);
  });

  it('keep an X report one when only one reading saw that it is', () => {
    const [x, unknown] = [listed(12, 40_000, { kind: 'x' }), listed(12, 40_000, { kind: null })];
    for (const [a, b] of [[x, unknown], [unknown, x]]) {
      const [report] = confirmedReports([a], [b])!;
      expect([report.kind, isClosed(report)]).toEqual(['x', false]);
    }
    expect(confirmedReports([x], [listed(12, 40_000)])).toBeNull();
    expect([listed(12, 40_000), unknown, listed(12, 40_000, { closedAt: null })].map(isClosed)).toEqual([true, true, false]);
  });

  it('keep a lifetime counter only together with the other one', () => {
    const both = lower(12, 900_000);
    expect(confirmedReports([both], [both])).toEqual([both]);
    for (const one of [{ grossCash: null }, { grossCard: null }]) {
      const slip = listed(12, 40_000, { grossCash: 5_000, grossCard: 900_000, ...one });
      expect(confirmedReports([slip], [slip])).toEqual([{ ...slip, grossCash: null, grossCard: null }]);
      // Also when only one of the readings saw the other counter.
      expect(confirmedReports([slip], [{ ...slip, grossCash: 5_000, grossCard: 900_000 }])).toEqual([{ ...slip, grossCash: null, grossCard: null }]);
    }
    // Without the sales lines nothing is left of it.
    expect(confirmedReports([lower(12, 900_000, { grossCash: null })], [lower(12, 900_000)])).toBeNull();
  });

  it('do not let a misread counter of a printed report into the amount of the next one', () => {
    // Its counter is 900 000, and the cash one beside it was not read.
    const slip = listed(12, 40_000, { totalReceived: 40_000, grossCard: 840_000 });
    const screen = lower(13, 1_000_000, { totalReceived: 180_000 });
    const approved = (report: AcceptedTerminalReport): ApprovedReading => ({ ...report, counted: true, businessDate: '2026-01-05' });
    expect(photoCardAmount([screen], [approved(slip)]).amount).toBe(160_000);
    expect(photoCardAmount([screen], confirmedReports([slip], [slip])!.map(approved)).amount).toBeNull();
  });

  it('do not confirm a report when its card figure was seen only once', () => {
    const [one, two] = [report({ cardSales: 40_000 }), report({ grossCard: 5_000_000 })];
    expect(sameReading([one], [two])).toBe(true);
    expect(confirmedReports([one], [two])).toBeNull();
  });
});

describe('reportCardAmount', () => {
  it('is card sales minus card returns', () => {
    expect(reportCardAmount(listed(12, 40_000, { cardReturns: 15_000, cashSales: 9_000 }), null)).toBe(25_000);
  });

  it('is the counter growth when card sales are not on the photo', () => {
    expect(reportCardAmount(lower(12, 5_040_000), lower(11, 5_000_000))).toBe(40_000);
  });

  it('uses the counter when the returns are not on the photo, and the total is', () => {
    expect(reportCardAmount(report({ cardSales: 40_000 }), null)).toBeNull();
    expect(reportCardAmount(report({ cardSales: 40_000, grossCard: 5_030_000, totalReceived: 30_000 }), lower(11, 5_000_000))).toBe(30_000);
  });

  it('does not go by the counter alone without the total, as a misread digit of it would not be seen', () => {
    const before = lower(11, 5_000_000);
    const grown = { grossCard: 5_040_000, totalReceived: null };
    for (const fields of [{}, { cardSales: 40_000 }, { cardReturns: 0 }, { cardSales: 40_000, cashSales: 0 }]) {
      expect(reportCardAmount(report({ ...grown, ...fields }), before), JSON.stringify(fields)).toBeNull();
    }
    // Both lines were read, and the counter agrees with them.
    expect(reportCardAmount(report({ ...grown, cardSales: 45_000, cardReturns: 5_000 }), before)).toBe(40_000);
    expect(reportCardAmount(lower(12, 5_040_000), before)).toBe(40_000);
  });

  it('is unknown without an earlier counter, never the total received', () => {
    expect(reportCardAmount(lower(12, 5_040_000), null)).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000), listed(11, 20_000))).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000), lower(12, 5_000_000))).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000), lower(11, 5_000_000, { terminalNumber: '1000000002' }))).toBeNull();
  });

  it('is unknown when the counter fell', () => {
    expect(reportCardAmount(lower(12, 4_000_000), lower(11, 5_000_000))).toBeNull();
    expect(reportCardAmount(lower(12, 4_990_000, { cardReturns: 10_000 }), lower(11, 5_000_000))).toBeNull();
  });

  it('is unknown when card sales and the counter differ, as with the total received read as card sales', () => {
    expect(reportCardAmount(lower(12, 5_040_000, { cardSales: 90_000 }), lower(11, 5_000_000))).toBeNull();
    expect(reportCardAmount(listed(12, 46_000, { grossCard: 5_040_000 }), lower(11, 5_000_000))).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000, { cardSales: 40_000 }), lower(11, 5_000_000))).toBe(40_000);
  });

  it('does not trust card sales from the lower part of a report without the counter before it', () => {
    const filledIn = lower(12, 5_040_000, { cardSales: 90_000 });
    for (const previous of [null, listed(11, 20_000), lower(10, 4_950_000)]) expect(reportCardAmount(filledIn, previous)).toBeNull();
    expect(reportCardAmount(report({ cardSales: 90_000, cardReturns: 0, totalReceived: 90_000 }), lower(11, 5_000_000))).toBeNull();
    // With the cash sales line it is the full report.
    expect(reportCardAmount(lower(12, 5_040_000, { cardSales: 40_000, cashSales: 50_000 }), null)).toBe(40_000);
  });

  it('is unknown when it is above the total received', () => {
    // Without a cash figure this is all that can be checked.
    expect(reportCardAmount(lower(12, 8_040_000, { grossCash: null }), lower(11, 5_000_000))).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000, { grossCash: null }), lower(11, 5_000_000))).toBe(40_000);
    expect(reportCardAmount(lower(12, 5_040_000), lower(11, 5_000_000, { grossCash: null }))).toBe(40_000);
    expect(reportCardAmount(listed(12, 900_000, { totalReceived: 90_000 }), null)).toBeNull();
    // A cash refund above the cash sales reads like a card refund put in the cash column.
    expect(reportCardAmount(listed(12, 400_000, { cashReturns: 50_000 }), null)).toBeNull();
    expect(reportCardAmount(listed(12, 90_000, { totalReceived: 90_000 }), null)).toBe(90_000);
  });

  it('does not take the growth over a gap in the numbers for one report', () => {
    expect(reportCardAmount(lower(12, 5_040_000), lower(10, 5_000_000))).toBeNull();
    expect(reportCardAmount(lower(12, 5_040_000), lower(13, 5_000_000))).toBeNull();
    expect(reportCardAmount(listed(12, 40_000), lower(10, 5_000_000))).toBe(40_000);
  });

  it('does not take card sales read without cash sales, whatever else is missing', () => {
    expect(reportCardAmount(report({ cardSales: 90_000, cardReturns: 0, cashReturns: 0 }), null)).toBeNull();
    const [filledIn, otherwise] = [lower(12, 5_040_000, { cardSales: 90_000 }), report({ cardSales: 90_000, cardReturns: 0, cashReturns: 0 })];
    const [common] = confirmedReports([filledIn], [otherwise])!;
    expect(common).toMatchObject({ cardSales: 90_000, totalReceived: null, grossCard: null });
    for (const previous of [null, lower(11, 5_000_000)]) expect(reportCardAmount(common, previous)).toBeNull();
  });

  it('counts on only from a closed report', () => {
    const next = lower(12, 5_070_000, { grossCash: null });
    expect(reportCardAmount(next, lower(11, 5_000_000, { kind: 'x' }))).toBeNull();
    expect(reportCardAmount(next, lower(11, 5_000_000, { kind: 'x', closedAt: null }))).toBeNull();
    expect(reportCardAmount(next, lower(11, 5_000_000, { closedAt: null }))).toBeNull();
    expect(reportCardAmount(next, lower(11, 5_000_000, { kind: 'z' }))).toBe(70_000);
    // The report itself may be an X report, and its own lines do not need the one before.
    expect(reportCardAmount({ ...next, kind: 'x', closedAt: null }, lower(11, 5_000_000))).toBe(70_000);
    expect(reportCardAmount(listed(12, 40_000), lower(11, 5_000_000, { kind: 'x' }))).toBe(40_000);
  });

  it('is unknown when the cash and card lines are not the total received, before or after returns', () => {
    const lines = (totalReceived: number, fields: Partial<AcceptedTerminalReport> = {}) => reportCardAmount(listed(12, 90_000, { cashSales: 50_000, totalReceived, ...fields }), null);
    expect(lines(90_000)).toBeNull();
    expect(lines(140_000)).toBe(90_000);
    const returned = { cardReturns: 10_000, cashReturns: 5_000 };
    expect(lines(140_000, returned)).toBe(80_000);
    expect(lines(125_000, returned)).toBe(80_000);
    expect(lines(130_000, returned)).toBeNull();
    // Cash returns not read: only the total before returns can be checked.
    expect(lines(140_000, { ...returned, cashReturns: null })).toBe(80_000);
    expect(lines(125_000, { ...returned, cashReturns: null })).toBeNull();
  });

  it('is unknown when the growth of both counters is not the total received, before or after returns', () => {
    const grown = (totalReceived: number, fields: Partial<AcceptedTerminalReport> = {}) => reportCardAmount(
      lower(12, 5_060_000, { grossCash: 57_000, totalReceived, ...fields }), lower(11, 5_000_000, { grossCash: 7_000 }),
    );
    expect(grown(90_000)).toBeNull();
    expect(grown(110_000)).toBe(60_000);
    const returned = { cardReturns: 10_000, cashReturns: 5_000 };
    expect(grown(125_000, returned)).toBe(60_000);
    expect(grown(110_000, returned)).toBe(60_000);
    expect(grown(120_000, returned)).toBeNull();
    expect(grown(125_000, { ...returned, cashReturns: null })).toBeNull();
    expect(grown(110_000, { grossCash: 6_000 })).toBeNull();
  });

  it('is unknown when the cash lines and the cash counter differ', () => {
    const full = { cardSales: 40_000, cashSales: 50_000 };
    expect(reportCardAmount(lower(12, 5_040_000, full), lower(11, 5_000_000))).toBe(40_000);
    expect(reportCardAmount(lower(12, 5_040_000, { ...full, grossCash: 650_000 }), lower(11, 5_000_000))).toBeNull();
  });

  it('is unknown when returns are more than sales, or the counter grew by more than the sales', () => {
    expect(reportCardAmount(listed(12, 10_000, { cardReturns: 15_000 }), null)).toBeNull();
    expect(reportCardAmount(report({ cardSales: 20_000, grossCard: 5_030_000 }), lower(11, 5_000_000))).toBeNull();
  });
});

const approved = (reading: AcceptedTerminalReport, over: Partial<ApprovedReading> = {}): ApprovedReading => ({ ...reading, counted: true, businessDate: '2026-01-05', ...over });

describe('photoCardAmount', () => {
  it('is the sum of the photo\'s reports, and nothing when one of them is not certain', () => {
    expect(photoCardAmount([listed(12, 40_000), listed(11, 30_000, { cardReturns: 5_000 })], [])).toMatchObject({
      amount: 65_000, reports: [{ amount: 40_000, countedBefore: null }, { amount: 25_000, countedBefore: null }],
    });
    expect(photoCardAmount([listed(12, 40_000), lower(13, 520_000)], [])).toMatchObject({ amount: null, reports: [{ amount: 40_000 }, { amount: null }] });
  });

  it('leaves out a report an approved photo counted, on the same terminal only', () => {
    const before = approved(listed(11, 30_000));
    expect(photoCardAmount([listed(12, 40_000), listed(11, 30_000)], [before])).toMatchObject({ amount: 40_000, reports: [{ countedBefore: null }, { countedBefore: before }] });
    expect(photoCardAmount([listed(11, 30_000)], [before]).amount).toBe(0);
    expect(photoCardAmount([listed(11, 30_000)], [{ ...before, terminalNumber: '2', closedAt: '2026-01-06T05:00:00' }]).amount).toBe(30_000);
    expect(photoCardAmount([listed(11, 30_000)], [{ ...before, counted: false }, before]).reports[0].countedBefore).toBe(before);
  });

  it('leaves out a report that is counted with another number when both were closed at the same moment', () => {
    const closed = (closedAt: string | null, fields: Partial<AcceptedTerminalReport> = {}) => listed(11, 30_000, { closedAt, ...fields });
    const other = { terminalNumber: '2' };
    const before = approved(closed('2026-01-06T03:10:18', other));
    const isLeftOut = (report: AcceptedTerminalReport, known = before) => photoCardAmount([report], [known]).reports[0].countedBefore === known;
    expect(isLeftOut(closed('2026-01-06T03:10:18'))).toBe(true);
    // The report's own number misread: the second has to be the same.
    expect(isLeftOut(closed('2026-01-06T03:10:18', { reportNumber: 17 }))).toBe(true);
    expect(isLeftOut(closed('2026-01-06T03:10:16', { reportNumber: 17 }))).toBe(false);
    // The seconds as well as the terminal: the same number in the same minute.
    expect(isLeftOut(closed('2026-01-06T03:10:16'))).toBe(true);
    for (const closedAt of ['2026-01-06T03:11:18', '2026-01-07T03:10:18', '03:10:18', null]) expect(isLeftOut(closed(closedAt)), String(closedAt)).toBe(false);
    expect(isLeftOut(closed('03:10:18'), approved(closed('03:10:18', other)))).toBe(false);
    expect(isLeftOut(closed('2026-01-06T03:10:18'), { ...before, counted: false })).toBe(false);
    // The one with its own numbers comes first, wherever it stands.
    const own = approved(closed('03:10:18'));
    expect(photoCardAmount([closed('2026-01-06T03:10:18')], [before, own]).reports[0].countedBefore).toBe(own);
  });

  it('counts on from whichever approved reading of the report before has the counter of its end', () => {
    const list = approved(listed(12, 40_000));
    const counter = approved(lower(12, 480_000), { counted: false });
    expect(photoCardAmount([lower(13, 520_000)], [list, counter]).amount).toBe(40_000);
    // An X report's counter is from the middle of the shift.
    expect(photoCardAmount([lower(13, 520_000)], [{ ...counter, kind: 'x' }, counter]).amount).toBe(40_000);
    expect(photoCardAmount([lower(13, 520_000)], [list, { ...counter, kind: 'x' }]).amount).toBeNull();
    expect(photoCardAmount([lower(13, 520_000)], [{ ...counter, terminalNumber: '2' }]).amount).toBeNull();
  });

  describe('from a club\'s first day of reports on', () => {
    // The business day of 6 January begins at 06:00 in Tashkent.
    const START = businessRangeInstants({ from: '2026-01-06', to: '2026-01-06' }, 6).start;
    const NOW = new Date('2026-01-07T05:00:00+05:00');
    const closing = (reportNumber: number, closedAt: string | null, fields: Partial<AcceptedTerminalReport> = {}) => listed(reportNumber, 1_000 * reportNumber, { openedAt: null, closedAt, ...fields });
    const judged = (reports: AcceptedTerminalReport[], known: ApprovedReading[] = [], start: Date | null = START) => {
      const { amount, reports: places } = photoCardAmount(reports, known, start && { start, now: NOW });
      return [amount, ...places.map(({ atStart }) => atStart)];
    };

    it('compares with the start hour, not the calendar date: a night shift of the last typed day closes on the start date', () => {
      for (const closedAt of ['2026-01-05T23:50:00', '2026-01-06T00:00:00', '2026-01-06T03:10:20', '2026-01-06T05:59:59']) {
        expect(judged([closing(11, closedAt)]), closedAt).toEqual([0, 'before']);
      }
      for (const closedAt of ['2026-01-06T06:00:00', '2026-01-06T06:00:01', '2026-01-07T02:00:00']) {
        expect(judged([closing(11, closedAt)]), closedAt).toEqual([11_000, 'opened_unknown']);
      }
      // Its figures are not needed, so they do not have to be certain.
      expect(judged([closing(12, '2026-01-07T02:00:00'), closing(11, '2026-01-06T03:10:20', { cardReturns: null })])).toEqual([12_000, 'opened_unknown', 'before']);
    });

    it('without a start leaves nothing out and doubts nothing', () => {
      const reports = [closing(12, '03:10:20'), closing(11, '2020-01-01T00:00:00')];
      expect(judged(reports, [], null)).toEqual([23_000, 'after', 'after']);
      expect(photoCardAmount(reports, [])).toEqual(photoCardAmount(reports, [], null));
    });

    it('takes a closing time without its date only after a report known to be closed since the start', () => {
      const clock = closing(13, '03:10:20');
      expect(judged([clock])).toEqual([null, 'unknown']);
      // On this photo.
      expect(judged([clock, closing(12, '2026-01-06T23:00:00')])).toEqual([25_000, 'after', 'opened_unknown']);
      expect(judged([clock, closing(12, '2026-01-06T03:00:00')])).toEqual([null, 'unknown', 'before']);
      expect(judged([closing(14, '2026-01-06T23:00:00'), clock])).toEqual([null, 'opened_unknown', 'unknown']);
      // From an approved one, however far back.
      const known = approved(closing(10, '2026-01-06T23:00:00'));
      expect(judged([clock], [known])).toEqual([13_000, 'after']);
      for (const over of [{ counted: false }, { terminalNumber: '2' }, { closedAt: '23:00:00' }, { closedAt: '2026-01-06T05:00:00' }, { kind: 'x' }, { reportNumber: 14 }] as const) {
        expect(judged([clock], [{ ...known, ...over }]), JSON.stringify(over)).toEqual([null, 'unknown']);
      }
    });

    it('never guesses from a closing date without a time, or from none', () => {
      const known = approved(closing(10, '2026-01-06T23:00:00'));
      for (const closedAt of ['2026-01-05', '2026-01-06', '2026-01-07', '', null]) expect(judged([closing(11, closedAt)], [known]), String(closedAt)).toEqual([null, 'unknown']);
    });

    it('does not believe a closing date in the future, but for a clock that is a little ahead', () => {
      for (const closedAt of ['2026-01-07T05:00:00', '2026-01-07T05:05:00']) expect(judged([closing(11, closedAt)]), closedAt).toEqual([11_000, 'opened_unknown']);
      for (const closedAt of ['2026-01-07T05:05:01', '2026-02-06T04:00:00', '2027-01-06T04:00:00']) {
        expect(judged([closing(11, closedAt)]), closedAt).toEqual([null, 'unknown']);
        // Nor does it show anything about the next report.
        expect(judged([closing(12, '04:00:00'), closing(11, closedAt)]), closedAt).toEqual([null, 'unknown', 'unknown']);
      }
      expect(judged([closing(11, '2027-01-06T04:00:00')], [], null)).toEqual([11_000, 'after']);
    });

    it('does not believe a date before the start after a report closed since it', () => {
      const wrong = closing(12, '2026-01-05T23:00:00');
      expect(judged([wrong, closing(11, '2026-01-06T20:00:00')])).toEqual([null, 'unknown', 'opened_unknown']);
      expect(judged([wrong], [approved(closing(9, '2026-01-06T20:00:00'))])).toEqual([null, 'unknown']);
      expect(judged([wrong], [approved(closing(13, '2026-01-06T20:00:00'))])).toEqual([0, 'before']);
    });

    it('leaves out a report however old it is, next to a new one', () => {
      expect(judged([closing(12, '2026-01-06T20:00:00'), closing(11, '2025-10-01T20:00:00')])).toEqual([12_000, 'opened_unknown', 'before']);
    });

    it('doubts when a report was opened only while nothing shows that it was after the start', () => {
      const late = '2026-01-06T23:00:00';
      expect(judged([closing(12, late, { openedAt: '2026-01-06T05:59:59' })])).toEqual([12_000, 'opened_unknown']);
      expect(judged([closing(12, late, { openedAt: '2026-01-06T06:00:00' })])).toEqual([12_000, 'after']);
      expect(judged([closing(12, late, { openedAt: null })])).toEqual([12_000, 'opened_unknown']);
      expect(judged([closing(12, late)], [approved(closing(11, '2026-01-06T06:00:00'))])).toEqual([12_000, 'after']);
      expect(judged([closing(12, late)], [approved(closing(11, '2026-01-06T05:59:59'))])).toEqual([12_000, 'opened_unknown']);
    });

    describe('a shift closed after the start hour belongs to the side most of it was on', () => {
      // The business day of 1 January begins at 08:00; shifts open at about 16:30 and close the next morning.
      const NEW_YEAR = { start: businessRangeInstants({ from: '2027-01-01', to: '2027-01-01' }, 8).start, now: new Date('2027-01-03T12:00:00+05:00') };
      const shift = (reportNumber: number, openedAt: string | null, closedAt: string) => closing(reportNumber, closedAt, { openedAt });
      const placed = (reports: AcceptedTerminalReport[], known: ApprovedReading[] = []) => {
        const { amount, reports: places } = photoCardAmount(reports, known, NEW_YEAR);
        return [amount, ...places.map(({ atStart }) => atStart)];
      };
      const LAST_TYPED = shift(12, '16:30:00', '2027-01-01T08:06:00');

      it.each([
        ['the last typed day\'s, closed a little late', '2026-12-31', '16:30:00', '2027-01-01T08:06:00', [0, 'typed_shift']],
        ['the first day\'s, opened an hour before the start', '2027-01-01', '07:00:00', '2027-01-02T05:00:00', [12_000, 'opened_unknown']],
        ['one half before and half after', '2027-01-01', '06:00:00', '2027-01-01T10:00:00', [12_000, 'opened_unknown']],
        ['one a second more before', '2027-01-01', '05:59:59', '2027-01-01T10:00:00', [0, 'typed_shift']],
        ['one closed exactly at the start', '2026-12-31', '16:30:00', '2027-01-01T08:00:00', [0, 'typed_shift']],
      ] as const)('%s, by the clock time of its opening or with its date', (_case, date, clock, closedAt, expected) => {
        expect(placed([shift(12, clock, closedAt)])).toEqual(expected);
        expect(placed([shift(12, `${date}T${clock}`, closedAt)])).toEqual(expected);
      });

      it.each([['the evening', '16:30:00', '2027-01-02T05:00:00'], ['the start itself', '08:00:00', '2027-01-01T20:00:00']])('opened after the start, at %s, is free of doubt only with the date of its opening or after a report closed since the start', (_case, clock, closedAt) => {
        expect(placed([shift(12, `2027-01-01T${clock}`, closedAt)])).toEqual([12_000, 'after']);
        // By its clock time alone it may have been open for days.
        expect(placed([shift(12, clock, closedAt)])).toEqual([12_000, 'opened_unknown']);
        const before = shift(11, '16:30:00', '2027-01-01T07:50:00');
        expect(placed([shift(12, clock, closedAt), before])).toEqual([12_000, 'opened_unknown', 'before']);
        const since = shift(11, '16:30:00', '2027-01-01T08:00:00');
        expect(placed([shift(12, clock, closedAt), since])).toEqual([12_000, 'after', 'typed_shift']);
        expect(placed([shift(12, clock, closedAt)], [approved(since)])).toEqual([12_000, 'after']);
        expect(placed([shift(12, clock, closedAt)], [approved(since, { counted: false })])).toEqual([12_000, 'opened_unknown']);
      });

      it('goes by the date of the opening when a shift was longer than a day', () => {
        expect(placed([shift(12, '2026-12-28T16:30:00', '2027-01-02T05:00:00')])).toEqual([0, 'typed_shift']);
      });

      it('is counted with a doubt when no opening was read, or one after the closing', () => {
        for (const openedAt of [null, '2027-01-02T16:30:00', '2026-12-31']) expect(placed([shift(12, openedAt, '2027-01-02T05:00:00')]), String(openedAt)).toEqual([12_000, 'opened_unknown']);
      });

      it('leaves only the next report in the amount, also when its own date is not on the photo', () => {
        expect(placed([shift(13, '16:30:00', '2027-01-02T05:00:00'), LAST_TYPED])).toEqual([13_000, 'after', 'typed_shift']);
        // It was closed after the start, so what follows it was opened after the start.
        expect(placed([shift(13, '16:30:00', '05:00:00'), LAST_TYPED])).toEqual([13_000, 'after', 'typed_shift']);
        expect(placed([shift(13, '16:30:00', '05:00:00')])).toEqual([null, 'unknown']);
        expect(placed([shift(13, '16:30:00', '05:00:00')], [approved(shift(11, '16:30:00', '2027-01-01T08:02:00'))])).toEqual([13_000, 'after']);
      });

      it('does not believe one that overlaps a report closed since the start', () => {
        expect(placed([shift(13, '16:30:00', '2027-01-01T08:07:00'), LAST_TYPED])).toEqual([null, 'unknown', 'typed_shift']);
      });
    });

    it('a report that an approved photo counted is left out as that, whenever it was closed', () => {
      for (const closedAt of ['2026-01-05T20:00:00', '20:00:00']) {
        const report = closing(11, closedAt);
        expect(judged([report], [approved(report)]), closedAt).toEqual([0, 'after']);
      }
    });
  });
});

describe('what to check about a photo\'s reports', () => {
  const item = (report: AcceptedTerminalReport, over: Partial<PhotoReportAmount> = {}): PhotoReportAmount => ({ report, amount: 1, countedBefore: null, atStart: 'after', ...over });
  const shift = (openedAt: string | null, closedAt: string | null) => listed(12, 1, { openedAt, closedAt });

  it('is a shift that was opened on another business date than the photo is for', () => {
    const dated = shift('2027-01-01T16:30:00', '2027-01-02T09:00:00');
    expect(otherDateShifts([item(dated)], '2027-01-01', 8)).toEqual([]);
    expect(otherDateShifts([item(dated)], '2027-01-02', 8)).toEqual([
      { reportNumber: 12, opened: new Date('2027-01-01T16:30:00+05:00'), isOpeningDated: true, closedAt: '2027-01-02T09:00:00' },
    ]);
    // The list: the last time it was 16:30 before the closing.
    const clock = shift('16:30:00', '2027-01-02T09:00:00');
    expect(otherDateShifts([item(clock)], '2027-01-01', 8)).toEqual([]);
    expect(otherDateShifts([item(clock)], '2027-01-02', 8)).toMatchObject([{ opened: new Date('2027-01-01T16:30:00+05:00'), isOpeningDated: false }]);
    // The closing has no date, the opening has.
    expect(otherDateShifts([item(shift('2027-01-01T16:30:00', '09:00:00'))], '2027-01-02', 8)).toHaveLength(1);
    // After midnight it is still the business day before.
    expect(otherDateShifts([item(shift('2027-01-02T07:59:00', '2027-01-02T12:00:00'))], '2027-01-01', 8)).toEqual([]);
    expect(otherDateShifts([item(shift('2027-01-02T08:00:00', '2027-01-02T12:00:00'))], '2027-01-01', 8)).toHaveLength(1);
  });

  it('says nothing when no date is known, or about a report that is not in the amount', () => {
    const other = shift('16:30:00', '2027-01-02T09:00:00');
    for (const unknown of [shift('16:30:00', '09:00:00'), shift(null, '2027-01-02T09:00:00'), shift('2027-01-03T16:30:00', '2027-01-02T09:00:00')]) expect(otherDateShifts([item(unknown)], '2026-12-20', 8)).toEqual([]);
    expect(otherDateShifts([item(other, { countedBefore: approved(other) }), item(other, { atStart: 'typed_shift' }), item(other, { atStart: 'before' })], '2026-12-20', 8)).toEqual([]);
  });

  it('is the numbers between the last counted report and this photo\'s', () => {
    const skipped = (numbers: number[], latest: number | null, seen: number[] = []) => skippedReports(numbers.map((number) => item(listed(number, 1))), seen, latest);
    expect(skipped([13], 12)).toEqual([]);
    expect(skipped([14], 12)).toEqual([[13, 13]]);
    expect(skipped([19, 16], 12)).toEqual([[13, 15], [17, 18]]);
    // Seen on the photo and said to be left out.
    expect(skipped([14], 12, [13])).toEqual([]);
    expect(skipped([14], 12, [1_000, 13])).toEqual([]);
    // Nothing is counted yet, or this photo is of an older report.
    expect(skipped([14], null)).toEqual([]);
    expect(skipped([11], 12)).toEqual([]);
    // One counted before is no end of a gap.
    expect(skippedReports([item(listed(14, 1)), item(listed(12, 1), { countedBefore: approved(listed(12, 1)) })], [], 12)).toEqual([[13, 13]]);
  });
});

it('says why a report has no card amount', () => {
  const why = (fields: Partial<AcceptedTerminalReport>) => {
    const reading = listed(12, 40_000, fields);
    expect(reportCardAmount(reading, null)).toBeNull();
    return amountProblem(reading);
  };
  expect(why({ cardSales: null, grossCard: 900_000 }).cause).toBe('no_card_figure');
  expect(why({ cashSales: null }).cause).toBe('no_cash_figure');
  expect(why({ cardReturns: null }).cause).toBe('no_returns');
  expect(why({ cardReturns: 50_000 }).cause).toBe('returns_above_sales');
  expect(why({ cashSales: 3_000, totalReceived: 40_000 })).toEqual({ cause: 'sums', of: 'sales', reportNumber: 12, cash: 3_000, card: 40_000, total: 40_000 });
  // Nothing in the report itself: it does not follow from the one before.
  const [before, after] = [listed(11, 1, { grossCard: 900_000 }), listed(12, 40_000, { grossCard: 930_000 })];
  expect([reportCardAmount(after, before), amountProblem(after).cause]).toEqual([null, 'counter']);
});

it('an amount with the decimals of a printed report read as two more digits is a high one, a usual one is not', () => {
  expect([null, 0, 1_600_000, 4_999_999].some(isHighCardAmount)).toBe(false);
  expect([50_000, 240_000].map((amount) => isHighCardAmount(amount * 100))).toEqual([true, true]);
});

describe('counterChainBreaks', () => {
  it('puts the two screens of a report together and finds none in a right chain', () => {
    expect(counterChainBreaks([
      lower(13, 5_055_000, { cardReturns: 5_000, totalReceived: 65_000 }), listed(13, 20_000, { cardReturns: 5_000, cashSales: 50_000 }),
      listed(12, 40_000), lower(12, 5_040_000), lower(11, 5_000_000),
    ])).toEqual([]);
  });

  it('names the report where the counter does not add up', () => {
    expect(counterChainBreaks([lower(11, 5_000_000), lower(12, 5_040_000), listed(12, 46_000)]))
      .toEqual([{ terminalNumber: '1000000001', reportNumber: 12, expected: 5_046_000, actual: 5_040_000 }]);
  });

  it('names a report whose photos have different figures, in either order, and does not compare it further', () => {
    const [before, after] = [lower(11, 5_000_000), [lower(13, 5_060_000), listed(13, 20_000)]];
    const same = { terminalNumber: '1000000001', reportNumber: 12 };
    expect(counterChainBreaks([before, listed(12, 40_000), lower(12, 5_040_000), lower(12, 5_046_000), ...after]))
      .toEqual([{ ...same, differs: 'grossCard', expected: 5_040_000, actual: 5_046_000 }]);
    expect(counterChainBreaks([before, listed(12, 40_000), lower(12, 5_046_000), lower(12, 5_040_000), ...after]))
      .toEqual([{ ...same, differs: 'grossCard', expected: 5_046_000, actual: 5_040_000 }]);
    expect(counterChainBreaks([listed(12, 46_000), listed(12, 40_000)]))
      .toEqual([{ ...same, differs: 'cardSales', expected: 46_000, actual: 40_000 }]);
  });

  it('does not take an X report, or one without a closing time, for the closed report of the same number', () => {
    const closed = [lower(11, 5_000_000), listed(12, 40_000), lower(12, 5_040_000), lower(13, 5_060_000), listed(13, 20_000)];
    const x = { kind: 'x', closedAt: null } as const;
    for (const open of [x, { kind: 'x' }, { kind: null, closedAt: null }] as const) {
      const midShift = [listed(12, 15_000, open), lower(12, 5_015_000, open)];
      expect(counterChainBreaks([...midShift, ...closed])).toEqual([]);
      expect(counterChainBreaks([...closed, ...midShift])).toEqual([]);
    }
    expect(counterChainBreaks([listed(12, 15_000, x), listed(12, 25_000, x)])).toEqual([]);
  });

  it('does not count on from an X report, but checks its own figures', () => {
    const x = { kind: 'x', closedAt: null } as const;
    expect(counterChainBreaks([lower(12, 5_015_000, x), lower(13, 5_060_000), listed(13, 20_000)])).toEqual([]);
    expect(counterChainBreaks([lower(11, 5_000_000), lower(12, 5_015_000, { ...x, cardSales: 15_000 })])).toEqual([]);
    expect(counterChainBreaks([lower(11, 5_000_000), lower(12, 5_015_000, { ...x, cardSales: 16_000 })]))
      .toEqual([{ terminalNumber: '1000000001', reportNumber: 12, expected: 5_016_000, actual: 5_015_000 }]);
  });

  it('does not compare across a gap, another terminal, or without the figures', () => {
    expect(counterChainBreaks([
      lower(10, 1_000_000), lower(12, 5_040_000), listed(12, 40_000),
      lower(11, 9_000_000, { terminalNumber: '1000000002' }), lower(13, 1), listed(14, 5),
    ])).toEqual([]);
  });
});

describe('uncountedReports', () => {
  const shown = (reportNumber: number, businessDate: string, counted: boolean, fields: Partial<AcceptedTerminalReport> = {}): ApprovedReading => ({
    ...listed(reportNumber, 40_000, fields), businessDate, counted,
  });
  const cancelled = [11, 12, 13].map((reportNumber) => ({ terminalNumber: '1000000001', reportNumber }));

  it('names by date the cancelled photos\' reports that an approved photo shows and nobody counts', () => {
    expect(uncountedReports(cancelled, [
      shown(13, '2026-12-31', false), shown(12, '2026-12-31', false), shown(12, '2026-12-30', false), shown(12, '2026-12-31', false),
    ])).toEqual([{ businessDate: '2026-12-30', reportNumbers: [12] }, { businessDate: '2026-12-31', reportNumbers: [12, 13] }]);
  });

  it('leaves out one that another photo counts, one of another terminal, and one that was not on the cancelled photos', () => {
    expect(uncountedReports(cancelled, [
      shown(12, '2026-12-31', false), shown(12, '2026-12-30', true),
      shown(13, '2026-12-31', false, { terminalNumber: '1000000002' }), shown(14, '2026-12-31', false),
    ])).toEqual([]);
    expect(uncountedReports([], [shown(12, '2026-12-31', false)])).toEqual([]);
  });
});
