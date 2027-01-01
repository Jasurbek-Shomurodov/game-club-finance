import type { ReportProblem, TerminalReportReading } from '@/lib/calculations/terminalReports';

/**
 * A terminal's Z report printed on paper (docs/plans/terminal-report-photos.md,
 * "Paper reports"). Its values are often printed half a line above or below their
 * labels, and a model that pairs them by height takes the neighbour's: the
 * terminal's number for the report's, card money for cash. So the model only copies
 * the column of values from top to bottom, and which is which is decided here, by
 * their fixed order.
 */
export interface PaperSlip {
  kind: 'x' | 'z' | null;
  /** As printed: `["<seller's numbers>", "12", "1000000001", "4", "0.00", "40 000.00", …]`. */
  values: string[];
}

const NOT_READ: TerminalReportReading = {
  terminalNumber: null, reportNumber: null, kind: null, openedAt: null, closedAt: null,
  cardSales: null, cardReturns: null, cashSales: null, cashReturns: null, totalReceived: null, grossCash: null, grossCard: null,
};

/** A report as it was read, and what does not let it be used. */
export interface SeenReport {
  report: TerminalReportReading;
  problem: ReportProblem | null;
}

/**
 * `40 000.00` and, where the point is too faint, `40 000 00`: always two decimals
 * after groups of three. A fraction is kept, for the report to be refused and not
 * rounded. Null when it is no amount, as a count of operations, which has no decimals.
 */
function paperAmount(text: string | undefined): number | null {
  const match = /^(\d{1,3}(?: \d{3})+|\d+)[ .,](\d{2})$/.exec(text ?? '');
  return match && Number(match[1].replaceAll(' ', '')) + Number(match[2]) / 100;
}

const isCount = (text: string | undefined) => /^\d+$/.test(text ?? '');
const isSame = (one: number, other: number) => Math.abs(one - other) < 0.001;

/** A block of five values: how many operations (no decimals), cash, card, both together, VAT. Null when one of them is not what stands in its place. */
function paperBlock([count, ...amounts]: readonly string[]): { count: number; cash: number; card: number; total: number } | null {
  const [cash, card, total, vat] = [0, 1, 2, 3].map((index) => paperAmount(amounts[index]));
  return isCount(count) && cash !== null && card !== null && total !== null && vat !== null ? { count: Number(count), cash, card, total } : null;
}

const figuresOf = ({ cash, card, total }: { cash: number; card: number; total: number }) => ({ cash, card, total });

/** `31-12-2026 17:20:05`, in one value or two; the colons can be too faint to see. */
const PAPER_TIME = /(\d{2}-\d{2}-\d{4}) (\d{2})[ :.](\d{2})[ :.](\d{2})(?!\d)/g;

/**
 * When the shift was opened and closed: the two times between the receipts' numbers
 * and the lifetime counters. Below those a slip can go on with the day's statistics,
 * which have a time of their own, the moment of printing: it is never the closing.
 * Both are null unless two are there. A third before any amount is that moment, when
 * the counters were not copied; one that repeats another is a line read twice.
 */
function shiftTimes(below: readonly string[]): [string, string] | [null, null] {
  const amount = below.findIndex((value) => paperAmount(value) !== null);
  const lines = amount === -1 ? below : below.slice(0, amount);
  const times = [...lines.join(' ').matchAll(PAPER_TIME)].map(([, date, ...clock]) => `${date} ${clock.join(':')}`);
  const isPair = times.length === 2 || (times.length === 3 && new Set(times).size === 3);
  return isPair ? [times[0], times[1]] : [null, null];
}

/**
 * The report on the slip. It is used only when every value is of the kind that
 * stands in its place and cash and card together are the total printed below them,
 * in both blocks and in the total received, which has VAT and the numbers of the first
 * and the last receipt below it: a line left out or read twice moves all values after
 * it, and then these do not fit. A block has an amount only when it has operations.
 * What does not fit is refused, never repaired, and so is a slip whose title was not read. Its lifetime counters, the faint last lines, are not read.
 */
export function paperReport({ kind, values }: PaperSlip): SeenReport {
  const column = values.map((value) => value.trim().replace(/\s+/g, ' ')).filter(Boolean);
  // The terminal's ten digits with the short number of the report right above them.
  const heads = column.flatMap((value, index) => (/^\d{10}$/.test(value) && /^\d{1,7}$/.test(column[index - 1] ?? '') ? [index] : []));
  const at = heads[0];
  if (heads.length !== 1) return { report: NOT_READ, problem: { cause: heads.length === 0 ? 'paper_head' : 'two_papers', reportNumber: null } };
  const reportNumber = Number(column[at - 1]);
  const refused = (problem: ReportProblem): SeenReport => ({ report: { ...NOT_READ, reportNumber }, problem });
  const figures = column.slice(at + 1);

  const sales = paperBlock(figures.slice(0, 5));
  if (!sales) return refused({ cause: 'paper_lines', block: 'sales', reportNumber });
  if (!isSame(sales.cash + sales.card, sales.total)) return refused({ cause: 'sums', of: 'sales', reportNumber, ...figuresOf(sales) });
  if ((sales.count === 0) !== (sales.total === 0)) return refused({ cause: 'count', of: 'sales', reportNumber, count: sales.count, total: sales.total });

  // A model easily miscounts equal lines. Without a return operation all lines of the block are 0.00, however many of them it copied.
  const hasNoReturns = isCount(figures[5]) && Number(figures[5]) === 0;
  const returns = hasNoReturns ? { count: 0, cash: 0, card: 0, total: 0 } : paperBlock(figures.slice(5, 10));
  if (!returns) return refused({ cause: 'paper_lines', block: 'returns', reportNumber });
  if (!isSame(returns.cash + returns.card, returns.total)) return refused({ cause: 'sums', of: 'returns', reportNumber, ...figuresOf(returns) });
  if ((returns.count === 0) !== (returns.total === 0)) return refused({ cause: 'count', of: 'returns', reportNumber, count: returns.count, total: returns.total });

  let end = hasNoReturns ? 6 : 10;
  if (hasNoReturns) while (paperAmount(figures[end]) === 0) end += 1;
  // Without sales the total and its VAT are among those zeros, and the receipts' numbers are next. An amount there is a total that does not fit.
  const isAmongZeros = hasNoReturns && sales.total === 0 && isCount(figures[end]);
  const totalReceived = isAmongZeros ? 0 : paperAmount(figures[end]);
  if (totalReceived === null) return refused({ cause: 'paper_lines', block: 'total', reportNumber });
  // It has not been seen whether the total is before or after returns.
  if (![sales.total, sales.total - returns.total].some((total) => isSame(total, totalReceived))) {
    return refused({ cause: 'total', reportNumber, sales: sales.total, total: totalReceived });
  }

  // With a count of returns misread as 0, a returned amount would stand in the place of the total: what is below it tells them apart.
  const receipts = isAmongZeros ? end : end + 2;
  const hasTail = (isAmongZeros || paperAmount(figures[end + 1]) !== null) && isCount(figures[receipts]) && isCount(figures[receipts + 1]) && !isCount(figures[receipts + 2]);
  if (!hasTail) return refused({ cause: 'paper_lines', block: 'total', reportNumber });

  // An X report has the same lines, and its figures still grow: without the title it cannot be told from a closed one.
  if (kind === null) return refused({ cause: 'paper_kind', reportNumber });

  const [openedAt, closedAt] = shiftTimes(figures.slice(receipts + 2));
  return {
    report: {
      ...NOT_READ, kind, terminalNumber: column[at], reportNumber, openedAt, closedAt,
      cashSales: sales.cash, cardSales: sales.card, cashReturns: returns.cash, cardReturns: returns.card, totalReceived,
    },
    problem: null,
  };
}
