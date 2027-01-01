import { describe, expect, it } from 'vitest';
import { paperReport } from './paper';

const HEAD = ['12345678901234', 'AB000000000001', '12', '1000000001'];
const SALES = ['4', '3 000.00', '2 340 000.00', '2 343 000.00', '0.00'];
const RETURNS = ['1', '0.00', '40 000.00', '40 000.00', '0.00'];
const TIMES = ['31-12-2026', '17:20:05', '01-01-2027', '11:05:40'];
type Parts = Partial<Record<'head' | 'sales' | 'returns' | 'total' | 'times', string[]>>;
const read = ({ head = HEAD, sales = SALES, returns = RETURNS, total = ['2 343 000.00', '0.00'], times = TIMES }: Parts = {}) => (
  paperReport({ kind: 'z', values: [...head, ...sales, ...returns, ...total, '100', '103', ...times, '5 000.00', '900 000.00'] })
);
const slip = (parts?: Parts) => {
  const { report, problem } = read(parts);
  expect(problem).toBeNull();
  return report;
};

describe('the column of values of a printed report', () => {
  it('is read by its order, without the lifetime counters', () => {
    expect(slip()).toEqual({
      terminalNumber: '1000000001', reportNumber: 12, kind: 'z', openedAt: '31-12-2026 17:20:05', closedAt: '01-01-2027 11:05:40',
      cashSales: 3_000, cardSales: 2_340_000, cashReturns: 0, cardReturns: 40_000, totalReceived: 2_343_000, grossCash: null, grossCard: null,
    });
    // The total may be after returns; a version number may be printed; the numbers at the top may be cut off.
    expect(slip({ total: ['2 303 000.00', '0.00'] })).toMatchObject({ cardSales: 2_340_000, totalReceived: 2_303_000 });
    expect(slip({ head: ['12345678901234', 'AB000000000001', '1.0.5', '12', '1000000001'] }).reportNumber).toBe(12);
    expect(slip({ head: ['12', '1000000001'] }).reportNumber).toBe(12);
  });

  it('has its amounts right when the decimal point is too faint, and keeps a fraction', () => {
    expect(slip({ sales: ['4', '3 000 00', '2 340 000 00', '2 343 000 00', '0 00'], total: ['2 343 000 00', '0 00'] })).toMatchObject({ cashSales: 3_000, cardSales: 2_340_000, totalReceived: 2_343_000 });
    expect(slip({ sales: ['4', '0.00', '2 340 000.50', '2 340 000.50', '0.00'], total: ['2 340 000.50', '0.00'] }).cardSales).toBe(2_340_000.5);
  });

  it('has its times in one value or two, with colons that are hard to see, and none when one is missing', () => {
    expect(slip({ times: ['31-12-2026 17.20 05', '01-01-2027', '11 05 40'] })).toMatchObject({ openedAt: '31-12-2026 17:20:05', closedAt: '01-01-2027 11:05:40' });
    expect(slip({ times: ['31-12-2026', '17:20:05', '01-01-2027', '?'] })).toMatchObject({ reportNumber: 12, openedAt: null, closedAt: null });
  });

  it('takes the times above the counters, not the moment the statistics below them were printed', () => {
    const counters = ['5 000.00', '900 000.00'];
    const statistics = ['01-01-2027 11:05:52', '1 000 000.00', '1 340 000.00', '2 340 000.00', '1000000001', 'AB000000000001'];
    const long = (times: string[], middle = counters) => paperReport({ kind: 'z', values: [...HEAD, ...SALES, ...RETURNS, '2 343 000.00', '0.00', '100', '103', ...times, ...middle, ...statistics] });
    const closed = { openedAt: '31-12-2026 17:20:05', closedAt: '01-01-2027 11:05:40', cardSales: 2_340_000, reportNumber: 12 };
    expect(long(TIMES)).toMatchObject({ problem: null, report: closed });
    expect(long(TIMES, [])).toMatchObject({ problem: null, report: closed });
    // One of the two is not read: the printing is not put in its place.
    for (const times of [TIMES.slice(2), TIMES.slice(0, 2), [...TIMES.slice(0, 3), '?'], [...TIMES, ...TIMES.slice(2)], [...TIMES.slice(0, 2), ...TIMES]]) {
      expect(long(times).report, times.join()).toMatchObject({ openedAt: null, closedAt: null });
    }
  });

  it('does not mind how many of the equal zeros were copied when there was no return', () => {
    for (const zeros of [2, 3, 4, 5, 7]) {
      expect(slip({ returns: ['0', ...Array<string>(zeros).fill('0.00')] })).toMatchObject({ cardSales: 2_340_000, cashReturns: 0, cardReturns: 0, totalReceived: 2_343_000, closedAt: '01-01-2027 11:05:40' });
    }
    const nothing = ['0', '0.00', '0.00', '0.00', '0.00'];
    expect(slip({ sales: nothing, returns: nothing, total: ['0.00', '0.00'] })).toMatchObject({ cashSales: 0, cardSales: 0, totalReceived: 0, openedAt: '31-12-2026 17:20:05' });
    // Sales copied as zeros, which the total does not agree with, or a total that cannot be read.
    expect(read({ sales: nothing, returns: nothing, total: ['800 000.00', '0.00'] }).problem).toEqual({ cause: 'total', reportNumber: 12, sales: 0, total: 800_000 });
    expect(read({ sales: nothing, returns: nothing, total: ['?', '0.00'] }).problem).toMatchObject({ cause: 'paper_lines', block: 'total' });
  });

  it('is refused when its title was not read: an X report looks the same, and its figures still grow', () => {
    const values = [...HEAD, ...SALES, ...RETURNS, '2 343 000.00', '0.00', '100', '103', ...TIMES];
    expect(paperReport({ kind: null, values })).toMatchObject({ report: { reportNumber: 12, cardSales: null }, problem: { cause: 'paper_kind', reportNumber: 12 } });
    for (const kind of ['x', 'z'] as const) expect(paperReport({ kind, values })).toMatchObject({ report: { kind, cardSales: 2_340_000 }, problem: null });
    // What is wrong with its figures is said first.
    expect(paperReport({ kind: null, values: values.slice(0, -6) }).problem).toMatchObject({ cause: 'paper_lines' });
  });

  it('is refused when a block has an amount without operations, or operations without an amount', () => {
    const zeros = (count: string) => [count, '0.00', '0.00', '0.00', '0.00'];
    const nothing = zeros('0');
    for (const total of [['0.00', '0.00'], []]) {
      expect(read({ sales: zeros('4'), returns: nothing, total }).problem).toEqual({ cause: 'count', of: 'sales', reportNumber: 12, count: 4, total: 0 });
    }
    expect(read({ sales: ['0', '0.00', '40 000.00', '40 000.00', '0.00'], returns: nothing, total: ['40 000.00', '0.00'] }).problem).toEqual({ cause: 'count', of: 'sales', reportNumber: 12, count: 0, total: 40_000 });
    expect(read({ returns: zeros('2') }).problem).toEqual({ cause: 'count', of: 'returns', reportNumber: 12, count: 2, total: 0 });
  });

  it('is refused when the two receipt numbers do not follow the total, as with one copied without its decimals', () => {
    const nothing = ['0', '0.00', '0.00', '0.00', '0.00'];
    for (const total of [['800000', '0.00'], ['800000']]) {
      expect(read({ sales: nothing, returns: nothing, total }).problem, total.join()).toEqual({ cause: 'paper_lines', block: 'total', reportNumber: 12 });
    }
    const { problem } = paperReport({ kind: 'z', values: [...HEAD, ...SALES, ...RETURNS, '2 343 000.00', '0.00', '100', ...TIMES] });
    expect(problem).toMatchObject({ cause: 'paper_lines', block: 'total' });
  });

  it('is refused when there are two slips on the photo', () => {
    const one = [...HEAD, ...SALES, ...RETURNS, '2 343 000.00', '0.00', '100', '103', ...TIMES];
    expect(paperReport({ kind: 'z', values: [...one, ...one.with(2, '13')] })).toMatchObject({ problem: { cause: 'two_papers', reportNumber: null }, report: { cardSales: null } });
  });

  it('does not take a returned amount for the total when the count of returns is misread as 0', () => {
    const sales = ['1', '0.00', '40 000.00', '40 000.00', '0.00'];
    for (const received of ['40 000.00', '0.00']) {
      const returned = (count: string) => read({ sales, returns: [count, '0.00', '40 000.00', '40 000.00', '0.00'], total: [received, '0.00'] });
      expect(returned('1').report).toMatchObject({ cardSales: 40_000, cardReturns: 40_000 });
      expect(returned('0').problem).toEqual({ cause: 'paper_lines', block: 'total', reportNumber: 12 });
    }
  });

  const [head, lines] = [{ cause: 'paper_head' }, (block: string) => ({ cause: 'paper_lines', block, reportNumber: 12 })];
  it.each<[string, Parts, object]>([
    ['a line of the sales left out', { sales: ['4', '2 340 000.00', '2 343 000.00', '0.00'] }, lines('sales')],
    ['a line of the returns read twice', { returns: ['1', '0.00', '0.00', '40 000.00', '40 000.00', '0.00'] }, { cause: 'sums', of: 'returns', cash: 0, card: 0, total: 40_000 }],
    ['a line that cannot be read', { sales: ['4', '3 000.00', '?', '2 343 000.00', '0.00'] }, lines('sales')],
    ['figures that do not add up', { sales: ['4', '3 000.00', '2 840 000.00', '2 343 000.00', '0.00'] }, { cause: 'sums', of: 'sales', reportNumber: 12, cash: 3_000, card: 2_840_000, total: 2_343_000 }],
    ['another total', { total: ['2 340 000.00', '0.00'] }, { cause: 'total', sales: 2_343_000, total: 2_340_000 }],
    ['no total', { returns: ['0', '0.00', '0.00', '0.00', '0.00'], total: ['?', '0.00'] }, lines('total')],
    ['no report number', { head: ['AB000000000001', '1000000001'] }, head],
    ['no number of the terminal', { head: ['12'] }, head],
  ])('is refused with %s', (_, parts, problem) => {
    const result = read(parts);
    expect(result.problem).toMatchObject(problem);
    expect([result.report.cardSales, result.report.cashSales]).toEqual([null, null]);
  });

  describe('moved by a line, with both cash and card', () => {
    // Cash 300 000 and card 500 000. What a wrong pairing would take for cash and card is in each name.
    const [count, cash, card, all, vat] = ['7', '300 000.00', '500 000.00', '800 000.00', '0.00'];
    it.each([
      ['up by one: 500 000 and 800 000', [cash, card, all, vat]],
      ['up by one, the count copied: 500 000 and 800 000', [count, card, all, vat, vat]],
      ['down by one, the count read twice: 7 and 300 000', [count, count, cash, card, all, vat]],
      ['down by one, a zero above: 0 and 300 000', [count, vat, cash, card, all, vat]],
      ['cash read twice: 300 000 and 300 000', [count, cash, cash, card, all, vat]],
      ['card read twice, cash left out: 500 000 and 500 000', [count, card, card, all, vat]],
      ['the total in the place of card: 300 000 and 800 000', [count, cash, all, all, vat]],
    ])('%s is refused', (_, sales) => {
      const { report, problem } = read({ sales, returns: ['0', '0.00', '0.00', '0.00', '0.00'], total: [all, '0.00'] });
      expect(problem).not.toBeNull();
      expect(report.cardSales).toBeNull();
    });

    it('and in its own order is read', () => {
      expect(slip({ sales: [count, cash, card, all, vat], returns: ['0', '0.00', '0.00', '0.00', '0.00'], total: [all, '0.00'] })).toMatchObject({ cashSales: 300_000, cardSales: 500_000, totalReceived: 800_000 });
    });
  });
});
