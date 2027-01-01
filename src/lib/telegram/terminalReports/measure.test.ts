import { describe, expect, it } from 'vitest';
import type { AcceptedTerminalReport } from '@/lib/calculations/terminalReports';
import { parseExpected, parseMeasureArgs, scorePhoto, spread } from './measure';
import type { TerminalPhotoReading } from './read';

const EXPECTED = parseExpected(JSON.stringify({
  terminal: '1000000001',
  reports: {
    11: { amount: 25_000, opened: '2026-01-04T14:00:00', closed: '2026-01-05T03:00:00', grossNonCash: 5_000_000 },
    12: { amount: 40_000, opened: '2026-01-05T14:00:05', closed: '2026-01-06T03:10:20', grossNonCash: 5_040_000 },
  },
  photos: { 'a.jpg': [12] },
}));

const COST = { model: 'm', seconds: 1, usage: { inputTokens: 1, outputTokens: 1 }, failures: [], droppedReports: [], besidePaper: [], unnumberedReports: 0, looks: [], problems: [] };
const listed = (fields: Partial<AcceptedTerminalReport> = {}): AcceptedTerminalReport => ({
  terminalNumber: '1000000001', reportNumber: 12, kind: 'z', openedAt: '14:00:05', closedAt: '2026-01-06T03:10:20',
  cardSales: 40_000, cardReturns: 0, cashSales: 0, cashReturns: 0, totalReceived: null, grossCash: null, grossCard: null, ...fields,
});
const lower = (fields: Partial<AcceptedTerminalReport> = {}) => listed({ kind: null, cardSales: null, cashSales: null, totalReceived: 40_000, grossCash: 0, grossCard: 5_040_000, ...fields });
const score = (reports: AcceptedTerminalReport[], photo = 'a.jpg') => scorePhoto(photo, { ...COST, reports, unclearClosings: [], confirmed: true }, EXPECTED);

describe('scorePhoto', () => {
  it('is right on both screens', () => {
    expect(score([listed()])).toEqual({ verdict: 'right', notes: [], wrongTimes: 0, filledIn: 0 });
    expect(score([lower()])).toEqual({ verdict: 'right', notes: [], wrongTimes: 0, filledIn: 0 });
    expect(score([listed(), listed({ reportNumber: 11, cardSales: 25_000, openedAt: null, closedAt: null })], 'b.jpg').verdict).toBe('right');
  });

  it.each([
    ['card sales', listed({ cardSales: 46_000 })],
    ['card returns', listed({ cardReturns: 5_000 })],
    ['card counter', lower({ grossCard: 5_046_000 })],
    ['terminal', listed({ terminalNumber: '1000000007' })],
    ['a number nobody read', listed({ reportNumber: 13 })],
    ['a report that is not on the photo', listed({ reportNumber: 11, cardSales: 25_000 })],
  ])('is wrong on a wrong %s', (_, report) => {
    const result = score([report]);
    expect(result.verdict).toBe('wrong');
    expect(result.notes.length).toBeGreaterThan(0);
  });

  it('is not sure when something is missing, and wrong wins over missing', () => {
    expect(score([listed({ cashSales: null })]).verdict).toBe('unsure');
    expect(score([lower({ totalReceived: 30_000 })]).verdict).toBe('unsure');
    expect(score([], 'b.jpg').verdict).toBe('unsure');
    expect(score([lower({ totalReceived: null, grossCard: 1 })]).verdict).toBe('wrong');
  });

  it('keeps times apart from the verdict', () => {
    expect(score([listed({ openedAt: '14:00:06' })])).toMatchObject({ verdict: 'right', wrongTimes: 1 });
  });

  it('is not right when card sales were filled in, even with the right amount', () => {
    expect(score([lower({ cardSales: 40_000 })])).toEqual({
      verdict: 'unsure', notes: ['№ 12: card sales without cash sales'], wrongTimes: 0, filledIn: 1,
    });
    // With both sales lines it is the whole report, not its lower part.
    expect(score([lower({ cardSales: 40_000, cashSales: 0 })])).toMatchObject({ verdict: 'right', filledIn: 0 });
  });

  it('does not take the cash in the total received for a wrong amount', () => {
    expect(score([lower({ totalReceived: 90_000, grossCash: 57_000 })]).verdict).toBe('right');
    expect(score([lower({ totalReceived: 90_000, cardSales: 40_000, cashSales: 50_000 })]).verdict).toBe('right');
  });

  it('is not sure when a report on the photo has no readable number', () => {
    const notes = ['seen without a readable number: 1'];
    expect(scorePhoto('a.jpg', { ...COST, reports: [listed()], unclearClosings: [], confirmed: false, unnumberedReports: 1 }, EXPECTED)).toMatchObject({ verdict: 'unsure', notes });
    expect(scorePhoto('a.jpg', { ...COST, unsure: 'no_report', unnumberedReports: 1 }, EXPECTED)).toMatchObject({ verdict: 'unsure', notes: ['no_report', ...notes] });
  });

  it('is not sure when the app would not take the amount', () => {
    expect(score([listed({ cardReturns: null })])).toMatchObject({ verdict: 'unsure', notes: ['№ 12: card amount not read'] });
  });

  it('is right on the counter of the first report known', () => {
    expect(score([lower({ reportNumber: 11, totalReceived: 25_000, grossCard: 5_000_000, openedAt: null, closedAt: null })], 'b.jpg').verdict).toBe('right');
  });

  it('tells no answer from not sure', () => {
    const unsure = (reason: NonNullable<TerminalPhotoReading['unsure']>) => scorePhoto('a.jpg', { ...COST, failures: [{ model: 'm', reason: 'rate' }], unsure: reason }, EXPECTED);
    expect(unsure('readings_differ')).toMatchObject({ verdict: 'unsure', notes: ['readings_differ'] });
    expect(unsure('no_answer')).toMatchObject({ verdict: 'no_answer', notes: ['m: rate'] });
  });
});

describe('the command line', () => {
  it('reads the options', () => {
    expect(parseMeasureArgs(['photos'])).toEqual({ folder: 'photos', model: null, limit: null, reads: 2, pause: 7 });
    expect(parseMeasureArgs(['--model', 'x-lite', 'photos', '--limit', '4', '--reads', '1', '--pause', '0']))
      .toEqual({ folder: 'photos', model: 'x-lite', limit: 4, reads: 1, pause: 0 });
  });

  it.each([[[]], [['a', 'b']], [['a', '--limit', '0']], [['a', '--reads', 'two']], [['a', '--model']], [['a', '--send']]])('refuses %j', (argv) => {
    expect(() => parseMeasureArgs(argv)).toThrow('Usage');
  });

  it('spreads a sample over the folder', () => {
    expect(spread([1, 2, 3, 4], 2)).toEqual([1, 3]);
    expect(spread([1, 2], 5)).toEqual([1, 2]);
    expect(spread([1, 2], null)).toEqual([1, 2]);
  });

  it('refuses an expected.json without the amounts', () => {
    expect(() => parseExpected('{"terminal":"1","reports":{"1":{"amount":5}}}')).toThrow('expected.json');
    expect(() => parseExpected('{"terminal":"1","reports":{}}')).toThrow('expected.json');
  });
});
