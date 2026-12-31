import type { UserRole } from '@/types';
import type { DailyCashRow, ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import { groupExpensesByCategoryPerSide, type DailyAnalysisRow, type FinancialAnalysis, type MonthlyAnalysisRow } from '@/lib/calculations/financialAnalysis';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import type { SideForecast } from '@/lib/calculations/analysisSeries';
import type { AvailableMoneyResult } from '@/lib/calculations/availableMoney';
import { listLowStockProducts, stockLevel, resolveLowStockThreshold } from '@/lib/calculations/stock';
import { calculateRemainingDebt } from '@/lib/calculations/debt';
import type { MoneyCheck } from '@/lib/calculations/moneyChecks';
import type { UpcomingPayments, UpcomingSide } from '@/lib/calculations/upcomingPayments';
import { canAccessFeature } from '@/lib/permissions';

/**
 * Datasets the assistant can read and export. Every one is built from the
 * canonical calculations, so the assistant's numbers match the dashboard,
 * financial analysis and reports.
 */
export const ASSISTANT_DATASETS = [
  'summary',
  'money',
  'daily',
  'monthly',
  'categories',
  'expenses',
  'product_sales',
  'checks',
  'upcoming',
  'outlook',
  'stock',
  'debts',
] as const;

export type AssistantDataset = (typeof ASSISTANT_DATASETS)[number];

/** Datasets whose rows depend on a from/to date range. */
export const RANGED_DATASETS: ReadonlySet<AssistantDataset> = new Set([
  'summary', 'money', 'daily', 'categories', 'expenses', 'product_sales', 'checks', 'upcoming',
]);

export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'month' | 'percent';
export type CellValue = string | number | null;

export interface TableColumn {
  /** Translation key under assistant.columns. */
  key: string;
  type: ColumnType;
}

export interface DataTable {
  dataset: AssistantDataset;
  columns: TableColumn[];
  rows: Record<string, CellValue>[];
}

/**
 * Which datasets a member may read. This only shapes the tool list: the
 * member's own Supabase RLS still authorizes every row that is read.
 *
 * The ledger datasets come from get_finance_report_snapshot (dashboard or
 * reports) and money from get_money_report_snapshot (reports); offering them to
 * anyone else would only produce a failed tool call.
 */
export function allowedDatasets(role: UserRole, featureAccess: unknown): AssistantDataset[] {
  const can = (key: Parameters<typeof canAccessFeature>[2]) => canAccessFeature(role, featureAccess, key);
  const financeSnapshot = can('dashboard') || can('reports');
  const allowed: Record<AssistantDataset, boolean> = {
    summary: financeSnapshot,
    money: can('reports'),
    daily: financeSnapshot,
    monthly: financeSnapshot,
    categories: financeSnapshot,
    expenses: financeSnapshot,
    product_sales: financeSnapshot,
    // Built from the same ledgers as the snapshot datasets, plus the club's expense plans.
    checks: financeSnapshot,
    upcoming: financeSnapshot,
    // The forecast and what is still due; its money-left and reserve rows are offered only where readable (loaders.ts).
    outlook: financeSnapshot,
    stock: can('inventory') || can('closing_stock') || can('stock_purchase'),
    debts: can('debts'),
  };
  return ASSISTANT_DATASETS.filter((dataset) => allowed[dataset]);
}

const amount = (value: unknown) => Number(value ?? 0) || 0;

export function summaryTable(analysis: FinancialAnalysis): DataTable {
  const { totals, indicators } = analysis;
  const source = (key: FinancialAnalysis['sources'][number]['key']) => (
    analysis.sources.find((row) => row.key === key)?.amount ?? 0
  );
  // The game club and the bar are separate businesses: no metric adds them together.
  // Their profit is accounting profit, not money left: the money dataset has that.
  const metrics: Array<[string, number | null, ColumnType]> = [
    ['gameClubIncome', indicators.gameClub.income, 'money'],
    ['computers', source('computers'), 'money'],
    // Click, Payme and Beepul apart from Terminal, inside `computers`; only once the club's days have the QR field (243).
    ...(totals.qrIncome === undefined ? [] : [['qrPayments', totals.qrIncome, 'money'] satisfies [string, number, ColumnType]]),
    ['playstation', source('playstation'), 'money'],
    ['newDebts', source('debts'), 'money'],
    ['debtPayments', totals.debtPaymentsCollected, 'money'],
    ['gameClubExpenses', totals.gameClubExpenses, 'money'],
    // Shortages kept back from salary (228): in profit, never cash; one figure per side.
    ['gameClubSalaryRepaidShortages', totals.gameClubSalaryRepaidShortages, 'money'],
    ['gameClubProfit', indicators.gameClub.left, 'money'],
    ['gameClubMarginPct', indicators.gameClub.marginPct, 'percent'],
    ['gameClubAverageDailyIncome', indicators.gameClub.averageDailyIncome, 'money'],
    // PlayStation is part of game-club income, tracked on its own over the same counted days.
    ['playstationAverageDailyIncome', analysis.dayCounts
      ? Math.round(source('playstation') / Math.max(1, analysis.dayCounts.gameClub))
      : null, 'money'],
    ['playstationSharePct', indicators.gameClub.income > 0
      ? Math.round((source('playstation') / indicators.gameClub.income) * 1000) / 10
      : null, 'percent'],
    ['barSales', indicators.bar.income, 'money'],
    ['barCost', totals.barCost, 'money'],
    // What shortages charged to staff took off bar cost (228): already out of barCost, not cash.
    ['barChargedToStaff', totals.barChargedToStaff, 'money'],
    ['barExpenses', totals.barExpenses, 'money'],
    ['barSalaryRepaidShortages', totals.barSalaryRepaidShortages, 'money'],
    ['barSpent', indicators.bar.spent, 'money'],
    ['barProfit', indicators.bar.left, 'money'],
    ['barMarginPct', indicators.bar.marginPct, 'percent'],
    ['barAverageDailySales', indicators.bar.averageDailyIncome, 'money'],
  ];
  return {
    dataset: 'summary',
    columns: [{ key: 'metric', type: 'text' }, { key: 'value', type: 'number' }, { key: 'unit', type: 'text' }],
    rows: metrics.map(([metric, value, type]) => ({ metric, value, unit: type === 'percent' ? '%' : 'UZS' })),
  };
}

/** Game-club payment methods in the order the Reports page shows them. */
const MONEY_METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;

/**
 * The Reports page's money in, expenses and money left: one row per payment
 * method, then the game-club and bar totals, never added together. Collected money is daily cash
 * entries plus debt payments; bar sales are not part of it and only appear in
 * the bar row's money left.
 */
export function moneyTable(report: MoneyReport): DataTable {
  // QR money is inside one method's row, which then says how much of it that is.
  const hasQr = MONEY_METHODS.some((method) => report.paymentMethods[method].qrCollected !== undefined);
  const noQr: Record<string, null> = hasQr ? { qrCollected: null } : {};
  const methods = MONEY_METHODS.map((method) => {
    const { collected, qrCollected, expenses, exchanged, left } = report.paymentMethods[method];
    return { line: method, collected, ...noQr, ...(qrCollected === undefined ? {} : { qrCollected }), expenses, exchanged, left };
  });
  const gameClubExpenses = methods.reduce((sum, row) => sum + row.expenses, 0);
  // Exchanges only move money between methods (or into dollars), so the Game
  // Club total keeps the report's figure rather than the sum of method rows.
  return {
    dataset: 'money',
    columns: [
      { key: 'line', type: 'text' },
      { key: 'collected', type: 'money' },
      ...(hasQr ? [{ key: 'qrCollected', type: 'money' } as const] : []),
      { key: 'expenses', type: 'money' },
      { key: 'exchanged', type: 'money' },
      { key: 'left', type: 'money' },
    ],
    rows: [
      ...methods,
      { line: 'gameClub', collected: report.totalCollected, ...noQr, expenses: gameClubExpenses, exchanged: null, left: report.gameClubLeft },
      { line: 'bar', collected: null, ...noQr, expenses: report.barExpenses, exchanged: null, left: report.barLeft },
    ],
  };
}

/** PlayStation money per date, collected with each day's cash. */
function playstationByDate(cashRows: readonly DailyCashRow[]): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const row of cashRows) byDate.set(row.date, (byDate.get(row.date) ?? 0) + amount(row.playstation_income));
  return byDate;
}

export function dailyTable(rows: DailyAnalysisRow[], cashRows: readonly DailyCashRow[] = []): DataTable {
  const playstation = playstationByDate(cashRows);
  return {
    dataset: 'daily',
    columns: [
      { key: 'date', type: 'date' },
      { key: 'gameClubIncome', type: 'money' },
      { key: 'playstation', type: 'money' },
      { key: 'gameClubExpenses', type: 'money' },
      { key: 'gameClubSalaryRepaidShortages', type: 'money' },
      { key: 'gameClubProfit', type: 'money' },
      { key: 'barSales', type: 'money' },
      { key: 'barCost', type: 'money' },
      { key: 'barChargedToStaff', type: 'money' },
      { key: 'barExpenses', type: 'money' },
      { key: 'barSalaryRepaidShortages', type: 'money' },
      { key: 'barProfit', type: 'money' },
    ],
    rows: rows.map((row) => ({
      date: row.date,
      gameClubIncome: row.gameClubIncome,
      playstation: playstation.get(row.date) ?? 0,
      gameClubExpenses: row.gameClubExpenses,
      gameClubSalaryRepaidShortages: row.gameClubSalaryRepaidShortages,
      // Shortages repaid from Game Club salaries are in its profit, not its expenses (no cash).
      gameClubProfit: row.gameClubIncome - row.gameClubExpenses - row.gameClubSalaryRepaidShortages,
      barSales: row.barSales,
      barCost: row.barCost,
      barChargedToStaff: row.barChargedToStaff,
      barExpenses: row.barExpenses,
      barSalaryRepaidShortages: row.barSalaryRepaidShortages,
      barProfit: row.barProfit,
    })),
  };
}

export function monthlyTable(rows: MonthlyAnalysisRow[], cashRows: readonly DailyCashRow[] = []): DataTable {
  const playstation = new Map<string, number>();
  for (const [date, value] of playstationByDate(cashRows)) {
    playstation.set(date.slice(0, 7), (playstation.get(date.slice(0, 7)) ?? 0) + value);
  }
  return {
    dataset: 'monthly',
    columns: [
      { key: 'month', type: 'month' },
      { key: 'gameClubIncome', type: 'money' },
      { key: 'playstation', type: 'money' },
      { key: 'gameClubProfit', type: 'money' },
      { key: 'barSales', type: 'money' },
      { key: 'barProfit', type: 'money' },
    ],
    rows: rows.map((row) => ({
      month: row.month.slice(0, 7),
      gameClubIncome: row.gameClubIncome,
      playstation: playstation.get(row.month.slice(0, 7)) ?? 0,
      gameClubProfit: row.gameClubLeft,
      barSales: row.barSales,
      barProfit: row.barLeft,
    })),
  };
}

/**
 * Expenses by category, one block per side: a category's share is of its own
 * side's expenses, since the game club and the bar are never added together.
 */
export function categoriesTable(expenseRows: ExpenseRow[]): DataTable {
  return {
    dataset: 'categories',
    columns: [
      { key: 'side', type: 'text' },
      { key: 'category', type: 'text' },
      { key: 'amount', type: 'money' },
      { key: 'sharePct', type: 'percent' },
      { key: 'count', type: 'number' },
    ],
    rows: groupExpensesByCategoryPerSide(expenseRows).map((row) => ({
      side: row.side,
      category: row.category,
      amount: row.amount,
      sharePct: row.share,
      count: row.count,
    })),
  };
}

export function expensesTable(rows: ExpenseRow[], category?: string): DataTable {
  return {
    dataset: 'expenses',
    columns: [
      { key: 'date', type: 'date' },
      { key: 'category', type: 'text' },
      { key: 'amount', type: 'money' },
      { key: 'paymentMethod', type: 'text' },
      { key: 'paymentSource', type: 'text' },
      { key: 'comment', type: 'text' },
    ],
    rows: rows
      .filter((row) => !category || row.category === category)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.created_at ?? '').localeCompare(b.created_at ?? ''))
      .map((row) => ({
        date: row.date,
        category: row.category ?? 'other',
        amount: amount(row.amount),
        paymentMethod: row.payment_method ?? null,
        paymentSource: row.payment_source ?? null,
        comment: row.comment ?? null,
      })),
  };
}

export interface ProductSalesInputRow {
  product_id: string;
  product_name: string | null;
  sold_quantity: number | null;
  bar_income: number | null;
  bar_cost: number | null;
  giveaway_quantity?: number | null;
}

/** Per-product bar sales over the period, best sellers by revenue first. */
export function productSalesTable(rows: ProductSalesInputRow[]): DataTable {
  const byProduct = new Map<string, { product: string; sold: number; giveaway: number; sales: number; cost: number }>();
  for (const row of rows) {
    const current = byProduct.get(row.product_id)
      ?? { product: row.product_name ?? row.product_id, sold: 0, giveaway: 0, sales: 0, cost: 0 };
    current.sold += amount(row.sold_quantity);
    current.giveaway += amount(row.giveaway_quantity);
    current.sales += amount(row.bar_income);
    current.cost += amount(row.bar_cost);
    byProduct.set(row.product_id, current);
  }
  return {
    dataset: 'product_sales',
    columns: [
      { key: 'product', type: 'text' },
      { key: 'soldQuantity', type: 'number' },
      { key: 'giveawayQuantity', type: 'number' },
      { key: 'barSales', type: 'money' },
      { key: 'barCost', type: 'money' },
      // A product's sales minus its cost, before any expenses: not the bar's profit.
      { key: 'productProfit', type: 'money' },
    ],
    rows: [...byProduct.values()]
      .sort((a, b) => b.sales - a.sales || b.sold - a.sold || a.product.localeCompare(b.product, 'ru'))
      .map((row) => ({
        product: row.product,
        soldQuantity: row.sold,
        giveawayQuantity: row.giveaway,
        barSales: row.sales,
        barCost: row.cost,
        productProfit: row.sales - row.cost,
      })),
  };
}

/**
 * The month's money checks (buildMoneyChecks), worst and newest first. `side`
 * is the game club or the bar, never both; `usual` is what the figure is
 * compared with.
 */
export function checksTable(checks: readonly MoneyCheck[]): DataTable {
  return {
    dataset: 'checks',
    columns: [
      { key: 'checkKind', type: 'text' },
      { key: 'severity', type: 'text' },
      { key: 'side', type: 'text' },
      { key: 'date', type: 'date' },
      { key: 'periodFrom', type: 'date' },
      { key: 'periodTo', type: 'date' },
      { key: 'category', type: 'text' },
      { key: 'amount', type: 'money' },
      { key: 'usual', type: 'money' },
      { key: 'count', type: 'number' },
    ],
    rows: checks.map((check) => ({
      checkKind: check.kind,
      severity: check.severity,
      side: check.side,
      date: check.date,
      periodFrom: check.range.from,
      periodTo: check.range.to,
      category: check.category ?? null,
      amount: check.amount,
      usual: check.usual ?? null,
      count: check.count ?? null,
    })),
  };
}

export type DueStatus = 'paid' | 'overdue' | 'due' | 'total';

/**
 * What is still due on each live plan this month (buildUpcomingPayments),
 * then one total row per side. The game club and the bar are never added
 * together. Empty for any month but the current business month.
 */
export function upcomingTable(upcoming: UpcomingPayments | null): DataTable {
  const sideRows = (side: 'game_club' | 'bar', data: UpcomingSide) => [
    ...data.rows.map((row) => ({
      side,
      plan: row.preset.name,
      category: row.preset.category,
      remainingAmount: row.remaining,
      dueDate: row.dueDate,
      usualDay: row.usualDay,
      dueStatus: (row.remaining <= 0 ? 'paid' : row.overdue ? 'overdue' : 'due') as DueStatus,
    })),
    ...(data.rows.length
      ? [{ side, plan: null, category: null, remainingAmount: data.remaining, dueDate: null, usualDay: null, dueStatus: 'total' as DueStatus }]
      : []),
  ];
  return {
    dataset: 'upcoming',
    columns: [
      { key: 'side', type: 'text' },
      { key: 'plan', type: 'text' },
      { key: 'category', type: 'text' },
      { key: 'remainingAmount', type: 'money' },
      { key: 'dueDate', type: 'date' },
      { key: 'usualDay', type: 'number' },
      { key: 'dueStatus', type: 'text' },
    ],
    rows: upcoming ? [...sideRows('game_club', upcoming.gameClub), ...sideRows('bar', upcoming.bar)] : [],
  };
}

/** A part of the outlook that could not be included, and why. */
export type OutlookPart = 'forecast' | 'stillDue' | 'moneyLeft' | 'ownerWithdrawals' | 'reserve';
export type OutlookGapReason =
  /** The member's access does not cover it. */
  | 'no_access'
  /** The read failed; the member may well have access. */
  | 'read_failed'
  /** The club's database does not have that feature yet. */
  | 'not_set_up';
export interface OutlookGap { part: OutlookPart; reason: OutlookGapReason }

export interface OutlookInput {
  /** The current business month's forecast per side (buildMonthForecast); null when it is not included. */
  forecast: { gameClub: SideForecast; bar: SideForecast } | null;
  /** Days of the month after the business date. */
  daysLeft: number;
  /** Still due on the month's plans per side; null when it is not included. */
  stillDue: { gameClub: number; bar: number } | null;
  /** The month's money report (the Reports page); null when it is not included. */
  money: MoneyReport | null;
  /**
   * This month's balance on Owner Profit (loadOwnerProfit, `ownerProfitMonthBalance`): withdrawn, and left
   * to take, which already includes profit carried in from earlier months and
   * is after reserve deposits and returns. Null when it is not included.
   */
  ownerMonth: AvailableMoneyResult | null;
  /** What the owner reserve holds in sums; null when it is not included. */
  reserveSums: number | null;
}

type OutlookRow = [string, number | null, 'UZS' | 'days'];

/**
 * The current month at a glance for "can we afford it": per side, the month
 * so far and its month-end forecast (an accounting-profit projection), what is
 * still due on plans, this month's money left (money in minus money out, before
 * owner withdrawals; not cash on hand) and, from Owner Profit, what the owner
 * withdrew this month and what is left after it; then the owner reserve. Rows
 * that are not included are left out, never shown as zero. Payment-method rows
 * are the game club's; the bar has only its side total. The game club and the
 * bar are never added together; a forecast is null until its side has
 * MIN_PROJECTION_DAYS counted days this month.
 */
export function outlookTable(input: OutlookInput): DataTable {
  const { forecast, stillDue, money, ownerMonth } = input;
  const rest = (side: SideForecast) => (side.projectedProfit === null ? null : side.projectedProfit - side.profitToDate);
  const when = (included: boolean, rows: OutlookRow[]) => (included ? rows : []);
  const forecastRows = (prefix: 'gameClub' | 'bar', side: SideForecast | undefined): OutlookRow[] => (side ? [
    [prefix === 'gameClub' ? 'gameClubIncomeToDate' : 'barSalesToDate', side.incomeToDate, 'UZS'],
    [`${prefix}ProfitToDate`, side.profitToDate, 'UZS'],
    [prefix === 'gameClub' ? 'gameClubProjectedIncome' : 'barProjectedSales', side.projectedIncome, 'UZS'],
    [`${prefix}ProjectedProfit`, side.projectedProfit, 'UZS'],
    [`${prefix}ProjectedProfitRest`, rest(side), 'UZS'],
  ] : []);
  const metrics: OutlookRow[] = [
    ['daysLeft', input.daysLeft, 'days'],
    ...forecastRows('gameClub', forecast?.gameClub),
    ...when(Boolean(stillDue), [['gameClubStillDue', stillDue?.gameClub ?? null, 'UZS']]),
    ...when(Boolean(money), [
      ['gameClubMoneyLeftCash', money?.paymentMethods.cash.left ?? null, 'UZS'],
      ['gameClubMoneyLeftTerminal', money?.paymentMethods.terminal.left ?? null, 'UZS'],
      ['gameClubMoneyLeftCard', money?.paymentMethods.card.left ?? null, 'UZS'],
      ['gameClubMoneyLeftPlaystation', money?.paymentMethods.playstation.left ?? null, 'UZS'],
      ['gameClubMoneyLeft', money?.gameClubLeft ?? null, 'UZS'],
    ]),
    ...when(Boolean(ownerMonth), [
      ['gameClubOwnerWithdrawn', ownerMonth?.gameClub.withdrawn ?? null, 'UZS'],
      ['gameClubLeftAfterWithdrawals', ownerMonth?.gameClub.available ?? null, 'UZS'],
    ]),
    ...forecastRows('bar', forecast?.bar),
    ...when(Boolean(stillDue), [['barStillDue', stillDue?.bar ?? null, 'UZS']]),
    ...when(Boolean(money), [['barMoneyLeft', money?.barLeft ?? null, 'UZS']]),
    ...when(Boolean(ownerMonth), [
      ['barOwnerWithdrawn', ownerMonth?.bar.withdrawn ?? null, 'UZS'],
      ['barLeftAfterWithdrawals', ownerMonth?.bar.available ?? null, 'UZS'],
    ]),
    ...when(input.reserveSums !== null, [['reserveSums', input.reserveSums, 'UZS']]),
  ];
  return {
    dataset: 'outlook',
    columns: [{ key: 'metric', type: 'text' }, { key: 'value', type: 'number' }, { key: 'unit', type: 'text' }],
    rows: metrics.map(([metric, value, unit]) => ({ metric, value, unit })),
  };
}

export interface StockInputRow {
  name: string;
  category: string | null;
  sale_price: number | null;
  current_stock: number | null;
  low_stock_threshold: number | null;
  tracks_inventory?: boolean | null;
  is_active?: boolean | null;
  is_deleted?: boolean | null;
  /** What an ingredient is counted in (263). */
  unit?: string | null;
}

/** Active tracked products with their stock level, lowest stock first. */
export function stockTable(products: StockInputRow[]): DataTable {
  const low = new Set(listLowStockProducts(products).map((product) => product.name));
  return {
    dataset: 'stock',
    columns: [
      { key: 'product', type: 'text' },
      { key: 'category', type: 'text' },
      { key: 'currentStock', type: 'number' },
      { key: 'lowStockThreshold', type: 'number' },
      // What the two amounts are counted in: pcs, or g and ml of an ingredient (263).
      { key: 'unit', type: 'text' },
      { key: 'stockLevel', type: 'text' },
      { key: 'salePrice', type: 'money' },
    ],
    rows: products
      .filter((product) => product.is_active !== false && product.is_deleted !== true && product.tracks_inventory !== false)
      .map((product) => {
        const currentStock = amount(product.current_stock);
        const threshold = resolveLowStockThreshold(product.low_stock_threshold);
        return {
          product: product.name,
          category: product.category ?? null,
          currentStock,
          lowStockThreshold: threshold,
          unit: product.unit ?? 'pcs',
          stockLevel: low.has(product.name) ? stockLevel(currentStock, threshold) : 'ok',
          salePrice: amount(product.sale_price),
        };
      })
      .sort((a, b) => a.currentStock - b.currentStock || a.product.localeCompare(b.product, 'ru')),
  };
}

export interface DebtInputRow {
  person_name: string;
  date: string;
  amount: number | null;
  paid_amount: number | null;
  status: string | null;
  comment: string | null;
}

export function debtsTable(rows: DebtInputRow[]): DataTable {
  return {
    dataset: 'debts',
    columns: [
      { key: 'person', type: 'text' },
      { key: 'date', type: 'date' },
      { key: 'amount', type: 'money' },
      { key: 'paidAmount', type: 'money' },
      { key: 'remainingAmount', type: 'money' },
      { key: 'debtStatus', type: 'text' },
      { key: 'comment', type: 'text' },
    ],
    rows: rows.map((row) => ({
      person: row.person_name,
      date: row.date,
      amount: amount(row.amount),
      paidAmount: amount(row.paid_amount),
      remainingAmount: calculateRemainingDebt(amount(row.amount), amount(row.paid_amount)),
      debtStatus: row.status ?? null,
      comment: row.comment ?? null,
    })),
  };
}

/** The model sees at most this many rows per table; Excel exports get every row. */
export const MODEL_ROW_LIMIT = 200;

export function tableForModel(table: DataTable) {
  return {
    dataset: table.dataset,
    columns: table.columns.map((column) => `${column.key}:${column.type}`),
    rowCount: table.rows.length,
    truncated: table.rows.length > MODEL_ROW_LIMIT,
    rows: table.rows.slice(0, MODEL_ROW_LIMIT),
  };
}
