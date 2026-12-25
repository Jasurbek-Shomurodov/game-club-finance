import {
  calculateBarMoney,
  calculateBarMoneyLeft,
  STOCK_PURCHASE_DEDUCTION_START_DATE,
  sumStockPurchaseCost,
  type BarSalesRow,
  type StockPurchaseCostRow,
} from './barMoney';
import { isReservePaidExpense, reservedNetBy, type ReserveMove } from './reserveMoves';
import { roundMoney } from './roundMoney';

/**
 * Every bar figure of a period, computed once (docs/plans/one-bar-use-case.md).
 * The bar has three figures, and each screen shows them under one name:
 *
 * - **Bar profit** (accounting) = sales - cost of the goods sold - bar expenses
 *   - shortages repaid from the bar's salaries. The cost of goods sold is
 *   already net of what bar shortages charged to staff brought back (each
 *   stock row's `charge_credit`, docs/plans/shortage-charge-bar-cost-credit.md).
 * - **Bar left for the period** (cash) = sales - stock bought (from
 *   `STOCK_PURCHASE_DEDUCTION_START_DATE`) - the expenses the bar paid - the
 *   bar's net deposits into the owner reserve.
 * - **In the bar till now**: the running balance since 1 December 2026, with the
 *   bar profit carried over from November (234), read by
 *   `loadBarTillNow` (`src/lib/usecases/bar.ts`), not computed here. How it
 *   comes from the period's bar left is `buildBarTillBridge`
 *   (`barTillBridge.ts`), `loadBarSummary`'s `tillBridge`.
 *
 * `buildBarSummary` is the one home of the first two: the Dashboard and the
 * reports (`buildClubMoney`), Reports (`buildMoneyReport`, its period and its
 * days), the bar money details' days, Financial Analysis, the Telegram report,
 * the owner bot and the assistant take their bar figures from it. The
 * primitives in `barMoney.ts` are called from this file only (guard R5 in
 * `src/lib/architecture.guard.test.ts`).
 *
 * `bridge` shows how profit becomes money left, line by line, ending in
 * exactly `moneyLeft`.
 */

export { STOCK_PURCHASE_DEDUCTION_START_DATE };
export type { BarSalesRow, StockPurchaseCostRow };

/** A saved stock count (or a day's total of them). Rows without `bar_cost` count no cost of goods. */
export interface BarSummaryStockRow extends BarSalesRow {
  /** Cost of goods sold, already less `charge_credit`. */
  bar_cost?: number | null;
  /**
   * What bar shortages charged to staff took off the row's write-off cost
   * (capped at it); `bar_cost` is already net of it. Absent before the
   * database stores it: no credit.
   */
  charge_credit?: number | null;
}

/**
 * A shortage repaid from salary (`shortageSalaryRows`): a salary expense with
 * no cash moving; only the bar's (`payment_source = 'bar'`) count here.
 */
export interface BarSummaryShortageSalaryRow {
  amount: number | string;
  payment_source?: string | null;
}

/** An expense as the bar's figures read it: who paid it, and whether the reserve or collected money did. */
export interface BarSummaryExpenseRow {
  amount: number | string;
  payment_source?: string | null;
  /** Paid from the owner reserve's sums (136): no bar money left it (156). */
  paid_from_reserve?: boolean | null;
  /** `usd` marks a purchase the reserve's dollars paid (143). */
  payment_method?: string | null;
  /** Paid out of collected bar money (169, 201): read only by the till rule. */
  paid_from_collected?: boolean | null;
}

/** A stock purchase collected bar money paid (203): its day and cost. Read only by the till rule. */
export interface BarSummaryCollectedPurchase {
  date: string;
  amount: number;
}

export interface BarSummaryInput {
  stockRows?: readonly BarSummaryStockRow[];
  purchaseRows?: readonly StockPurchaseCostRow[];
  /** Any expenses; only the bar's (`payment_source = 'bar'`) count. */
  expenseRows?: readonly BarSummaryExpenseRow[];
  /** Owner reserve moves; only the bar's count. */
  reserveMoves?: readonly ReserveMove[];
  /** The stock purchases collected bar money paid; read only with `tillOnly`. */
  collectedPaidPurchases?: readonly BarSummaryCollectedPurchase[];
  /**
   * Shortages repaid from salary (`fetchShortageSalaryRows`); only the bar's
   * count. They lower profit, never money left. Required, so no surface counts
   * a charge's credit without the salary that paid it back; `[]` where only
   * sales, purchases or money left are read.
   */
  shortageSalaryRows: readonly BarSummaryShortageSalaryRow[];
}

export interface BarSummaryOptions {
  /**
   * The till rule, for a day on Reports (REP-R89, the owner's rule of 12 Dec
   * 2026): what collected bar money paid (expenses and stock, 201, 203) never
   * left the bar till, so it is not taken off `moneyLeft`; it still counts in
   * `expenses`, `purchases` and `profit`. Without it (the period rule, every
   * other surface) bar money spent is bar money spent, whoever held it.
   */
  tillOnly?: boolean;
}

/** One line of the bridge from profit to money left. */
export type BarBridgeKey =
  | 'profit'
  /** Stock bought and not sold yet: purchases above the cost of goods sold before the charge credit (negative). */
  | 'stockNotSold'
  /** More sold than bought: the cost of goods sold before the charge credit above purchases, stock bought earlier (positive). */
  | 'soldFromEarlierStock'
  /** Bar shortages charged to staff: they lowered bar cost, but no cash came into the bar (negative). */
  | 'chargedToStaff'
  /** Shortages repaid from the bar's salaries: a salary expense in profit with no cash leaving (positive). */
  | 'salaryRepaidShortages'
  /** Bar expenses the owner reserve paid: in profit, not taken from the bar (positive). */
  | 'reservePaidExpenses'
  /** Only with the till rule: what collected bar money paid, which never left the till (positive). */
  | 'collectedPaid'
  /** The bar's net deposits into the owner reserve (negative; positive when more came back). */
  | 'reserveNet'
  | 'moneyLeft';

export interface BarBridgeLine {
  key: BarBridgeKey;
  /** Signed: the first line is profit, each middle line is added, the last is money left. */
  amount: number;
}

export interface BarSummary {
  /** Bar sales of the saved stock counts. */
  sales: number;
  /** Cost of the goods sold, promo giveaways and write-offs, less `chargedToStaff`. */
  goodsCost: number;
  /** What bar shortages charged to staff took off `goodsCost`: the stock rows' `charge_credit`. */
  chargedToStaff: number;
  /** Every expense paid from bar money, the reserve's and collected money's part included (profit counts them). */
  expenses: number;
  /** Shortages repaid from the bar's salaries: lowers profit, not money left (no cash moved). */
  salaryRepaidShortages: number;
  /** Accounting profit: sales - goodsCost - expenses - salaryRepaidShortages. */
  profit: number;
  /** Stock bought, from `STOCK_PURCHASE_DEDUCTION_START_DATE` on. */
  purchases: number;
  /** The bar expenses bar money paid: not the reserve's (156), and with the till rule not collected money's. */
  paidByBar: number;
  /** The bar expenses the owner reserve paid (sums or dollars). */
  reservePaidExpenses: number;
  /** Only with the till rule: the bar expenses and stock purchases collected bar money paid; 0 otherwise. */
  collectedPaid: number;
  /** The bar's net deposits into the owner reserve; negative when more came back. */
  reserveNet: number;
  /** Bar money left: sales - purchases - paidByBar - reserveNet (+ collectedPaid's stock with the till rule). */
  moneyLeft: number;
  /** From `profit` to `moneyLeft`; zero middle lines are left out, so the first and last always show. */
  bridge: BarBridgeLine[];
}

const isBar = (row: { payment_source?: string | null }) => row.payment_source === 'bar';

function sumAmounts<T extends { amount?: number | string | null }>(rows: readonly T[], keep: (row: T) => boolean): number {
  return rows.reduce((sum, row) => (keep(row) ? sum + Number(row.amount ?? 0) : sum), 0);
}

/** The cost of one stock purchase as bar money counts it: 0 before `STOCK_PURCHASE_DEDUCTION_START_DATE`. */
export function stockPurchaseCostOf(row: StockPurchaseCostRow): number {
  return sumStockPurchaseCost([row]);
}

/** A figure in whole tiyin, so the bridge adds up exactly. */
const toTiyin = (amount: number) => Math.round(amount * 100);
/** Back from whole tiyin; never -0. */
const fromTiyin = (tiyin: number) => tiyin / 100 + 0;

/**
 * The bridge from `profit` to `moneyLeft`. Each line is rounded on its own,
 * so the lines can miss `moneyLeft` by a tiyin; that residue goes into the
 * largest middle line (the stock line when every middle line is 0), never a
 * hidden "other". Middle lines of 0 are left out.
 */
function buildBridge(
  profit: number,
  moneyLeft: number,
  middle: {
    stock: number;
    chargedToStaff: number;
    salaryRepaidShortages: number;
    reservePaidExpenses: number;
    collectedPaid: number;
    reserveNet: number;
  },
): BarBridgeLine[] {
  const lines: { key: BarBridgeKey; tiyin: number }[] = [
    { key: middle.stock > 0 ? 'soldFromEarlierStock' : 'stockNotSold', tiyin: toTiyin(roundMoney(middle.stock)) },
    { key: 'chargedToStaff', tiyin: 0 - toTiyin(roundMoney(middle.chargedToStaff)) },
    { key: 'salaryRepaidShortages', tiyin: toTiyin(roundMoney(middle.salaryRepaidShortages)) },
    { key: 'reservePaidExpenses', tiyin: toTiyin(roundMoney(middle.reservePaidExpenses)) },
    { key: 'collectedPaid', tiyin: toTiyin(roundMoney(middle.collectedPaid)) },
    { key: 'reserveNet', tiyin: 0 - toTiyin(roundMoney(middle.reserveNet)) },
  ];
  const residue = toTiyin(moneyLeft) - toTiyin(profit) - lines.reduce((sum, line) => sum + line.tiyin, 0);
  if (residue !== 0) {
    const largest = lines.reduce((best, line) => (Math.abs(line.tiyin) > Math.abs(best.tiyin) ? line : best), lines[0]);
    largest.tiyin += residue;
    if (largest.key === 'stockNotSold' || largest.key === 'soldFromEarlierStock') {
      largest.key = largest.tiyin > 0 ? 'soldFromEarlierStock' : 'stockNotSold';
    }
  }
  return [
    { key: 'profit', amount: profit },
    ...lines.filter((line) => line.tiyin !== 0).map((line) => ({ key: line.key, amount: fromTiyin(line.tiyin) })),
    { key: 'moneyLeft', amount: moneyLeft },
  ];
}

/**
 * Every bar figure of the given rows: a period's, or one day's (the same
 * function over one day's rows). Each figure is rounded to the tiyin once, at
 * its end (`roundMoney`, D6).
 */
export function buildBarSummary(input: BarSummaryInput, { tillOnly = false }: BarSummaryOptions = {}): BarSummary {
  const stockRows = input.stockRows ?? [];
  const expenseRows = input.expenseRows ?? [];
  const reserveMoves = input.reserveMoves ?? [];
  const bar = calculateBarMoney(stockRows, input.purchaseRows ?? []);
  const goodsCost = stockRows.reduce((sum, row) => sum + Number(row.bar_cost ?? 0), 0);
  const chargedToStaff = stockRows.reduce((sum, row) => sum + Number(row.charge_credit ?? 0), 0);
  const expenses = sumAmounts(expenseRows, isBar);
  const salaryRepaidShortages = sumAmounts(input.shortageSalaryRows, isBar);
  const reservePaidExpenses = sumAmounts(expenseRows, (row) => isBar(row) && isReservePaidExpense(row));
  // The till rule: collected bar money's spending never left the till (REP-R89).
  const leftOutOfTill = (row: BarSummaryExpenseRow) => tillOnly && row.paid_from_collected === true;
  const collectedPaidPurchases = tillOnly
    ? (input.collectedPaidPurchases ?? []).reduce(
      (sum, row) => (row.date < STOCK_PURCHASE_DEDUCTION_START_DATE ? sum : sum + Math.abs(Number(row.amount ?? 0))),
      0,
    )
    : 0;
  const collectedPaidExpenses = sumAmounts(expenseRows, (row) => isBar(row) && !isReservePaidExpense(row) && leftOutOfTill(row));
  const tillExpenseRows = tillOnly ? expenseRows.filter((row) => !leftOutOfTill(row)) : expenseRows;
  const paidByBar = sumAmounts(tillExpenseRows, (row) => isBar(row) && !isReservePaidExpense(row));
  const reserveNet = reservedNetBy(reserveMoves, 'bar');
  const moneyLeftRaw = calculateBarMoneyLeft(
    tillOnly ? bar.barMoney + collectedPaidPurchases : bar.barMoney,
    tillExpenseRows,
    reserveMoves,
  );

  const profit = roundMoney(bar.barSales - goodsCost - expenses - salaryRepaidShortages);
  const moneyLeft = roundMoney(moneyLeftRaw);
  return {
    sales: roundMoney(bar.barSales),
    goodsCost: roundMoney(goodsCost),
    chargedToStaff: roundMoney(chargedToStaff),
    expenses: roundMoney(expenses),
    salaryRepaidShortages: roundMoney(salaryRepaidShortages),
    profit,
    purchases: roundMoney(bar.stockPurchaseCost),
    paidByBar: roundMoney(paidByBar),
    reservePaidExpenses: roundMoney(reservePaidExpenses),
    collectedPaid: roundMoney(collectedPaidExpenses + collectedPaidPurchases),
    reserveNet: roundMoney(reserveNet),
    moneyLeft,
    bridge: buildBridge(profit, moneyLeft, {
      // Stock bought against the cost of what left the shelf, before the charge credit took some of it off.
      stock: goodsCost + chargedToStaff - bar.stockPurchaseCost,
      chargedToStaff,
      salaryRepaidShortages,
      reservePaidExpenses,
      collectedPaid: collectedPaidExpenses + collectedPaidPurchases,
      reserveNet,
    }),
  };
}
