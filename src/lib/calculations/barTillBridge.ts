import { buildBarSummary, type BarSummary, type BarSummaryInput } from './barSummary';
import { barTillRunningSum, type BarTillFlows } from './barTillBreakdown';
import { BAR_BALANCE_START, barMoneyTaken, type CollectedMoneyMove } from './collectedMoney';

/**
 * From a period's "Bar left for {period}" to "In the bar till now"
 * (docs/plans/one-bar-use-case.md, slice 3): the owner sees the two figures
 * side by side and asked how one becomes the other.
 *
 * The two figures follow two rules over the same ledgers:
 *
 *   bar left for the period (`buildBarSummary`, the period rule)
 *     = sales - stock bought (from 2 July 2026) - the bar expenses bar money
 *       paid (collected bar money's included) - the bar's net reserve moves
 *       on their entry date (get_reserve_moves, 162)
 *   bar till on a day (204, 225, 230, 234; flows from get_bar_till_breakdown)
 *     = what the club carried over from November 2026 (234) and the running
 *       sum from 1 December 2026 of sales - stock bought not paid from
 *       collected, on its own day - bar expenses not paid from the reserve or
 *       collected - bar reserve moves not from collected, on their entry date
 *       - owner bar withdrawals before 4 December 2026 - bar collections,
 *       floored at zero, capped by every later day and kept in whole sums
 *       (only a collection's cap adds back stock bought after the last
 *       counted day, 205; the till as shown never does, 225).
 *
 * Both rules date a reserve move by its entry date, so the reserve differs
 * only by what collected money deposited; the bridge checks that, as it
 * checks sales, spending and what was collected (`barMoneyTaken`), and is not
 * shown when the reads disagree.
 *
 * Read against each other, the till now is:
 *
 *   carriedIn            the till's running sum through the day before the period
 *   + periodLeft         the period's bar left, the figure shown beside the till
 *   + beforeTillStart    minus the period's part before 1 December 2026 (the till has none)
 *   + carriedOver        the money carried over into the till's first day (234), for a period
 *                        that starts on or before it (a later one has it in carriedIn)
 *   + collectedPaid      what collected bar money paid in the period (stock, bar
 *                        expenses, reserve deposits): the period takes it off, the till never held it
 *   + withdrawals        owner bar withdrawals from before 4 December 2026 in the period (negative)
 *   + collected          bar cash collected in the period (negative)
 *   + afterPeriod        the till's movement after the period, when it ended before today
 *                        (not the money carried over, which has its own line)
 *   + datedAfterToday    entries dated after today inside a period that runs past it (negative)
 *   + other              the till's floor at zero and its cap by later days, one sum or more
 *   = tillNow
 *
 * Rounding. The ledger lines (periodLeft, collectedPaid, withdrawals,
 * collected, and beforeTillStart and datedAfterToday, read from
 * the same rows) always equal their ledger to the tiyin. What is left under
 * one sum (the till's whole sums, each line's tiyin) goes onto `carriedIn`,
 * or onto `afterPeriod` when there is no `carriedIn` line; with neither it
 * is not shown, so the lines then miss the till by that part of a sum
 * (bar left 1 000.40, till 1 000: both shown as 1 000). From one sum on it
 * is `other`. Each line is shown in whole sums (`formatCurrency`), so the
 * line that took the leftover (else `other`) is then set to the whole sums
 * that make the lines as shown add up to the till as shown, unless its exact
 * amount already does; `other` that would show 0 is left out.
 */

export type BarTillBridgeKey =
  | 'carriedIn'
  | 'periodLeft'
  | 'beforeTillStart'
  /** Carried over into the till's first day; not `carriedIn`, which is all the till held before a later period. */
  | 'carriedOver'
  | 'collectedPaid'
  | 'withdrawals'
  /** `withdrawals` as a member who cannot open Owner Profit sees it (`foldOwnerWithdrawals`). */
  | 'otherTaken'
  | 'collected'
  | 'afterPeriod'
  | 'datedAfterToday'
  | 'other'
  | 'tillNow';

export interface BarTillBridgeLine {
  key: BarTillBridgeKey;
  /** Signed: each line between the first and the last is added on the way to the till now. */
  amount: number;
  /**
   * The day a label names: `carriedIn` the period's first day (in the till
   * before it), `beforeTillStart` the till's first day (`BAR_BALANCE_START`), `afterPeriod` the period's last
   * day.
   */
  date?: string;
}

/** A collected money move, as much of it as the bridge reads. */
export type BarTillBridgeMove = Pick<CollectedMoneyMove, 'kind' | 'method' | 'date' | 'amount'>;

/** The period's bar figures the bridge starts from, as the page showing them already has them. */
export interface BarTillBridgePeriod {
  /** The period as every surface shows it (`buildBarSummary`). */
  period: BarSummary;
  /** The period's part from `BAR_BALANCE_START` on (`barSummaryInTill`); omit when it has nothing earlier. */
  inTill?: BarSummary;
}

export interface BarTillBridgeInput extends BarTillBridgePeriod {
  from: string;
  to: string;
  /** The club's business today. */
  today: string;
  /** The till's flows through the day before `from`; null when that day is before `BAR_BALANCE_START`. */
  before: BarTillFlows | null;
  /** The till's flows through `to`. */
  end: BarTillFlows;
  /** The till's flows through today. */
  now: BarTillFlows;
  /** Collected money's moves of the period (get_collected_money_moves); only the bar's collections, expenses and reserve moves count. */
  collectedMoves: readonly BarTillBridgeMove[];
  /** "In the bar till now" (`loadBarTillNow`); below zero for a till that is short (`loadBarTillBridge`'s `tillShortfall`). */
  tillNow: number;
}

type Dated = { date: string };

/** Rows of a period with their days, as the period's reads give them. */
export interface DatedBarSummaryInput extends BarSummaryInput {
  stockRows?: readonly (NonNullable<BarSummaryInput['stockRows']>[number] & Dated)[];
  expenseRows?: readonly (NonNullable<BarSummaryInput['expenseRows']>[number] & Dated)[];
  shortageSalaryRows: readonly (BarSummaryInput['shortageSalaryRows'][number] & Dated)[];
}

/**
 * The period's part the till can hold: `buildBarSummary` over its rows dated
 * on or after `BAR_BALANCE_START`; undefined when no row is earlier (the
 * period itself is then that part).
 */
export function barSummaryInTill(input: DatedBarSummaryInput): BarSummary | undefined {
  const rows = [input.stockRows, input.purchaseRows, input.expenseRows, input.reserveMoves];
  if (!rows.some((list) => list?.some((row) => row.date < BAR_BALANCE_START))) return undefined;
  const fromTillStart = <T extends Dated>(list: readonly T[] | undefined) => (list ?? []).filter((row) => row.date >= BAR_BALANCE_START);
  return buildBarSummary({
    stockRows: fromTillStart(input.stockRows),
    purchaseRows: fromTillStart(input.purchaseRows),
    expenseRows: fromTillStart(input.expenseRows),
    reserveMoves: fromTillStart(input.reserveMoves),
    shortageSalaryRows: fromTillStart(input.shortageSalaryRows),
  });
}

const ZERO_FLOWS: BarTillFlows = { carriedIn: 0, sales: 0, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0 };

/** Whole tiyin, so the lines add up exactly. */
const toTiyin = (amount: number) => Math.round(amount * 100);
/** Back from whole tiyin; never -0. */
const fromTiyin = (tiyin: number) => tiyin / 100 + 0;
/** An amount in tiyin as a line shows it, in whole sums (`formatNumber`: half away from zero). */
const shownSums = (tiyin: number) => {
  const amount = fromTiyin(tiyin);
  return Math.sign(amount) * Math.round(Math.abs(amount)) + 0;
};

/**
 * The two rules share sales, stock bought, the bar expenses bar money paid and
 * the reserve moves, and the till and collected money the bar collections; the ledgers behind the two reads must agree on them (to
 * within the rounding of the period's figures, two tiyin). They differ when
 * one read saw a row the other did not (a row the member cannot read, a write
 * between the reads); the bridge is then not shown rather than explained wrongly.
 */
const SHARED_TOLERANCE = 0.02;

type Line = { key: BarTillBridgeKey; tiyin: number; date?: string };

/**
 * The lines from the period's bar left to the till now, or null when the
 * period starts after today or the reads disagree on what both rules count.
 * Zero lines are left out, except `periodLeft` and `tillNow`.
 */
export function buildBarTillBridge(input: BarTillBridgeInput): BarTillBridgeLine[] | null {
  const { from, to, today, period, end, now, tillNow } = input;
  if (from > today || to < from) return null;
  const inTill = input.inTill ?? period;
  const before = input.before ?? ZERO_FLOWS;
  const tillFrom = from < BAR_BALANCE_START ? BAR_BALANCE_START : from;

  // What collected bar money paid in the period: stock and bar expenses (expense moves), reserve deposits.
  const barMoves = input.collectedMoves.filter((move) => move.method === 'bar' && move.date >= tillFrom && move.date <= to);
  const collectedSpent = -barMoves.reduce((sum, move) => (move.kind === 'expense' ? sum + move.amount : sum), 0);
  const collectedReserve = -barMoves.reduce((sum, move) => (move.kind === 'reserve' ? sum + move.amount : sum), 0);

  // The period's flows as the till reads them.
  const sales = end.sales - before.sales;
  const purchases = end.purchases - before.purchases;
  const expenses = end.expenses - before.expenses;
  const reserve = end.reserve - before.reserve;
  const withdrawals = end.withdrawals - before.withdrawals;
  const collected = barMoneyTaken(input.collectedMoves, { from: tillFrom, to });

  // The till's first day brings the carried money in, so it is one amount in every read from that day on.
  const carriedOver = now.carriedIn - before.carriedIn;

  // Both rules count the same sales, stock, expenses and reserve moves, less what collected money paid,
  // and what the till gave is what was collected.
  const misses = [
    inTill.sales - sales,
    inTill.purchases + inTill.paidByBar - purchases - expenses - collectedSpent,
    inTill.reserveNet - reserve - collectedReserve,
    end.collected - before.collected - collected,
    to >= BAR_BALANCE_START ? now.carriedIn - end.carriedIn : 0,
    from > BAR_BALANCE_START ? carriedOver : 0,
  ];
  if (misses.some((miss) => Math.abs(miss) > SHARED_TOLERANCE)) return null;

  const after = barTillRunningSum(now) - barTillRunningSum(end) - (now.carriedIn - end.carriedIn);
  const carriedIn: Line = { key: 'carriedIn', tiyin: toTiyin(barTillRunningSum(before)), date: from };
  const afterLine: Line = to < today
    ? { key: 'afterPeriod', tiyin: toTiyin(after), date: to }
    : { key: 'datedAfterToday', tiyin: toTiyin(after) };
  // Every line but the two figures and `other`, in the order shown; `carriedIn` goes before the period's figure.
  const middle: Line[] = [
    carriedIn,
    { key: 'beforeTillStart', tiyin: toTiyin(inTill.moneyLeft - period.moneyLeft), date: BAR_BALANCE_START },
    { key: 'carriedOver', tiyin: toTiyin(carriedOver) },
    { key: 'collectedPaid', tiyin: toTiyin(collectedSpent + collectedReserve) },
    { key: 'withdrawals', tiyin: -toTiyin(withdrawals) },
    { key: 'collected', tiyin: -toTiyin(collected) },
    afterLine,
  ];
  const periodLeft: Line = { key: 'periodLeft', tiyin: toTiyin(period.moneyLeft) };
  const till = toTiyin(tillNow);

  const leftover = till - periodLeft.tiyin - middle.reduce((sum, line) => sum + line.tiyin, 0);
  // The line that takes what is under one sum: what was in the till before, else what moved after the period.
  const carrier = carriedIn.tiyin !== 0 ? carriedIn : afterLine.key === 'afterPeriod' && afterLine.tiyin !== 0 ? afterLine : null;
  const other: Line = { key: 'other', tiyin: 0 };
  // Under one sum (with each line's tiyin) it is the till's whole sums, not a difference; with no line to take it, it is left unshown.
  if (Math.abs(leftover) >= 100 + middle.length) other.tiyin = leftover;
  else if (carrier) carrier.tiyin += leftover;

  // As shown, in whole sums, the lines add up to the till: the line that took the leftover (else `other`) is set to what does.
  const shownLines = () => [periodLeft, ...middle, other].filter((line) => line.tiyin !== 0);
  const adjusted = carrier ?? (other.tiyin !== 0 ? other : null);
  if (adjusted) {
    const target = shownSums(till) - shownLines().reduce((sum, line) => (line === adjusted ? sum : sum + shownSums(line.tiyin)), 0);
    // `other` is never shown as 0: when the rest already adds up as shown, it is left out.
    if (shownSums(adjusted.tiyin) !== target) adjusted.tiyin = target * 100;
  }

  const shown = (line: Line): BarTillBridgeLine =>
    (line.date ? { key: line.key, amount: fromTiyin(line.tiyin), date: line.date } : { key: line.key, amount: fromTiyin(line.tiyin) });
  const [first, ...rest] = middle;
  return [
    ...(first.tiyin !== 0 ? [shown(first)] : []),
    { key: 'periodLeft', amount: period.moneyLeft },
    ...rest.filter((line) => line.tiyin !== 0).map(shown),
    ...(other.tiyin !== 0 ? [shown(other)] : []),
    { key: 'tillNow', amount: tillNow },
  ];
}

/**
 * The bridge as a member who cannot open Owner Profit (`/money-taken`) sees it:
 * the owner's withdrawals from the till become "Other money taken from the
 * till" (`otherTaken`), the same amount, so the lines still add up.
 */
export function foldOwnerWithdrawals(lines: readonly BarTillBridgeLine[]): BarTillBridgeLine[] {
  return lines.map((line) => (line.key === 'withdrawals' ? { key: 'otherTaken', amount: line.amount } : line));
}
