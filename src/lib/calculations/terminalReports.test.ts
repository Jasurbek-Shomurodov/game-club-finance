import { describe, expect, it } from 'vitest';
import {
  acceptReading,
  confirmedReports,
  counterChainBreaks,
  isClosed,
  photoCardAmount,
  reportCardAmount,
  sameReading,
  uncountedReports,
  type AcceptedTerminalReport,
  type ApprovedReading,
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
/** A card of the list screen. */
const listed = (reportNumber: number, cardSales: number, fields: Partial<AcceptedTerminalReport> = {}) => report({
  reportNumber, kind: 'z', openedAt: '14:00:05', closedAt: '2026-01-06T03:10:20', cardSales, cardReturns: 0, cashSales: 0, cashReturns: 0, ...fields,
});
/** The lower part of one report's screen. By default each report has 40 000 by card and 50 000 in cash, so the card counter should grow by 40 000. */
const lower = (reportNumber: number, grossCard: number, fields: Partial<AcceptedTerminalReport> = {}) => report({
  reportNumber, openedAt: '2026-01-05T14:00:05', closedAt: '2026-01-06T03:10:20', cardReturns: 0, cashReturns: 0, totalReceived: 90_000, grossCash: 50_000 * reportNumber, grossCard, ...fields,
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
    const one = listed(12, 40_000, { closedAt: '03:10:20', cashSales: null });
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

  it('uses the counter when the returns are not on the photo', () => {
    expect(reportCardAmount(report({ cardSales: 40_000 }), null)).toBeNull();
    expect(reportCardAmount(report({ cardSales: 40_000, grossCard: 5_030_000 }), lower(11, 5_000_000))).toBe(30_000);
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

describe('photoCardAmount', () => {
  const approved = (reading: AcceptedTerminalReport, over: Partial<ApprovedReading> = {}): ApprovedReading => ({ ...reading, counted: true, businessDate: '2026-01-05', ...over });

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
    expect(photoCardAmount([listed(11, 30_000)], [{ ...before, terminalNumber: '2' }]).amount).toBe(30_000);
    expect(photoCardAmount([listed(11, 30_000)], [{ ...before, counted: false }, before]).reports[0].countedBefore).toBe(before);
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
