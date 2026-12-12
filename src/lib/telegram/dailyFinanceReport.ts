import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import { formatCurrency, formatDateOnly, formatDateShort, formatDollars } from '../formatters';
import {
  calculateAverageDailyIncome,
  calculateDashboardTotals,
  calculateGameClubDayByPaymentMethod,
  calculateGameClubMoneyLeftByPaymentMethod,
  calculateInventoryValueFromLatestStockCounts,
  getAverageIncomeDayCounts,
  percentChange,
  sumGameClubRows,
} from '../calculations/dashboardMetrics';
import type {
  DailyCashRow,
  ExpenseRow,
  InventorySnapshotRow,
  StockCountRow,
  StockPurchaseCostRow,
  ProductValueRow,
} from '../calculations/dashboardMetrics';
import { listLowStockProducts, STOCK_CORRECTION_REASON_PATTERN, STOCK_WRITE_OFF_REASON_PATTERN, stockWriteOffQuantity } from '../calculations/stock';
import type { AnalysisLedgers } from '../calculations/financialAnalysis';
import type { MoneyExchangeRow } from '../calculations/moneyExchanges';
import type { MoneyLeftByPaymentMethod, PaymentMethodDayFlow } from '../calculations/dashboardMetrics';
import { normalizePaymentMethods } from '../paymentMethods';
import type { EntryPaymentMethod } from '@/types';
import { buildDrillSankey, type DrillSankey } from '../calculations/sankeyDrill';
import { buildMonthForecast, type ForecastDayRow, type SideForecast } from '../calculations/analysisSeries';
import { RUSSIAN_EXPENSE_CATEGORY_LABELS } from './expenseCategoryLabels';
import type { LowStockProduct, LowStockProductInput } from '../calculations/stock';
import { sortMoneyChecks, type MoneyCheck, type MoneyCheckKind } from '../calculations/moneyChecks';
import { summarizeCollectedMoney, type CollectedMoneyMove, type MoneyWhereabouts } from '../calculations/collectedMoney';
import { buildMoneyWhereabouts } from '../calculations/moneyWhereaboutsView';
import { listUncollectedDays, type UncollectedDay } from '../calculations/uncollectedDays';
import { salaryCashOutForMonth } from '../calculations/salaries';

export interface DailyFinanceReportInput {
  clubName: string;
  businessDateLabel: string;
  gameClubIncome: number;
  computerIncome: number;
  /** Debts recorded on the report date: sold on credit, counted in game club income. */
  debtIncome: number;
  /**
   * Debt payments received on the report date. Money in, but not income: the
   * debt was income on the day it was recorded. Always set by the builder, so
   * admins see 0 too; absent (hand-built inputs only) means no line.
   */
  debtPaymentsReceived?: number;
  playstationIncome: number;
  barSales: number;
  barCost: number;
  /** Game club income minus expenses paid from game club money. */
  gameClubProfit: number;
  /** Bar sales minus bar cost and expenses paid from bar money. */
  barProfit: number;
  stockPurchases: number;
  gameClubExpenses: number;
  barExpenses: number;
  gameClubExpenseCategories: DailyFinanceExpenseCategory[];
  barExpenseCategories: DailyFinanceExpenseCategory[];
  monthToDateRevenue: number;
  gameClubMoneyLeft: number;
  averageDailyGameClubIncome: number;
  barMoneyLeft: number;
  inventoryValue: number;
  averageDailyGameClubIncomeChange?: number | null;
  barMoneyLeftChange?: number | null;
  inventoryValueChange?: number | null;
  activeDebts: number;
  /** Month-to-date bar sales. */
  monthBarSales?: number;
  /** Month-to-date game club income minus expenses paid from game club money. */
  monthGameClubProfit?: number;
  /** Month-to-date bar sales minus bar cost and expenses paid from bar money. */
  monthBarProfit?: number;
  /**
   * Month-to-date flow of game club money: its income sources → its expense
   * categories and what is left. Club and bar money are never pooled.
   */
  monthGameClubSankey?: DrillSankey;
  /** Month-to-date flow of bar money: bar sales → bar cost, its expense categories and what is left. */
  monthBarSankey?: DrillSankey;
  /** Game club income per calendar day from the first of the month through the report date. */
  monthDailyGameClubIncome?: DailyFinanceIncomePoint[];
  /** Month-to-date PlayStation money (part of game club income). */
  monthPlaystationIncome?: number;
  /** Month-to-date PlayStation money per counted day, the same days as the club's average. */
  averageDailyPlaystationIncome?: number;
  averageDailyPlaystationIncomeChange?: number | null;
  /** Month-to-date bar sales per day through the bar's latest closing count. */
  averageDailyBarSales?: number;
  averageDailyBarSalesChange?: number | null;
  /** PlayStation money per calendar day from the first of the month through the report date. */
  monthDailyPlaystationIncome?: DailyFinanceIncomePoint[];
  /** Active tracked products that are out of stock or at/below their threshold. */
  lowStockProducts?: LowStockProduct[];
  /** Units handed out free under promotions on the report date, by product. */
  promoGiveaways?: DailyFinancePromoGiveaway[];
  /** Bar units written off (shortage/expired) on the report date, by product. */
  stockWriteOffs?: DailyFinanceStockWriteOff[];
  /** Bar units counted above the expected stock (corrections) on the report date. */
  stockCorrections?: DailyFinanceStockCorrection[];
  /**
   * The report date's shortages charged to employees as a debt (215): the
   * live charges' money on that day and who answers for it. Absent when
   * nothing of the day is charged or the charges could not be read.
   */
  stockShortageCharges?: DailyFinanceShortageCharges;
  /** Internet due date when this report is sent the day before it; otherwise absent. */
  internetPaymentDueDate?: string | null;
  /** Where the month's money is and where it went: methods, investments, reserve, owners, salaries. */
  monthMoney?: DailyFinanceMonthMoney;
  /** Month-end figures at this month's daily pace, beside last month's totals. */
  monthForecast?: DailyFinanceMonthForecast;
  /**
   * "Worth checking": money checks dated the report date (duplicate expenses,
   * a low game-club or bar day), worst first, at most REPORT_MONEY_CHECK_MAX.
   * Absent or empty means no block.
   */
  moneyChecks?: MoneyCheck[];
  /**
   * The report date's Game Club money per payment method (bar sales carry no
   * method): the club's enabled methods plus any other with money that day,
   * PlayStation only when it had money. Absent or empty means no section.
   */
  dayByMethod?: DailyFinanceDayMethod[];
  /**
   * Where the money is at the end of the report date, as Reports' "Where the
   * money is" cards: the admin's till, collected money and the reserve. Absent
   * when any of it could not be read; the caption then leaves the lines out.
   */
  moneyWhereabouts?: MoneyWhereabouts;
  /**
   * What happened to collected money this month, Game Club money only (the
   * bar's line is not in it, as in `moneyWhereabouts.collected`): taken from
   * the till, paid out of it and moved into the reserve, all positive.
   * `collected - spent - toReserve` is `moneyWhereabouts.collected`. Absent
   * when the moves could not be read.
   */
  collectedMoney?: DailyFinanceCollectedMoney;
  /**
   * This month's closed days not ticked collected whose Game Club money is
   * still with the admin (`listUncollectedDays`), oldest first. Empty: every
   * day is collected. Absent when the ticks or the collected moves could not
   * be read; the report then says nothing about them.
   */
  uncollectedDays?: UncollectedDay[];
}

/** The month's collected money in three totals (`summarizeCollectedMoney`'s Game Club totals). */
export interface DailyFinanceCollectedMoney {
  collected: number;
  spent: number;
  toReserve: number;
  /** Taken home by the owner as an owner withdrawal (218); absent or 0 when there was none. */
  taken?: number;
}

/** A Game Club payment method on the report day. */
export type DailyFinanceDayMethodKey = keyof MoneyLeftByPaymentMethod;

export interface DailyFinanceDayMethod extends PaymentMethodDayFlow {
  method: DailyFinanceDayMethodKey;
}

/** Display order of the methods, the same as the month's money section. */
export const DAY_METHOD_ORDER: readonly DailyFinanceDayMethodKey[] = ['cash', 'terminal', 'card', 'playstation'];

export const DAY_METHOD_LABELS: Record<DailyFinanceDayMethodKey, string> = {
  cash: 'Наличные',
  terminal: 'Терминал',
  card: 'Карта',
  playstation: 'PlayStation',
};

/**
 * The methods the day section shows: enabled ones (PlayStation is never a
 * setting, so only when it moved money) and any other method with money that
 * day, so nothing is hidden. Empty when no method moved money.
 */
export function selectDayPaymentMethods(
  flows: Record<DailyFinanceDayMethodKey, PaymentMethodDayFlow>,
  enabled: readonly EntryPaymentMethod[],
): DailyFinanceDayMethod[] {
  const moved = (method: DailyFinanceDayMethodKey) => flows[method].moneyIn !== 0 || flows[method].moneyOut !== 0;
  if (!DAY_METHOD_ORDER.some(moved)) return [];
  return DAY_METHOD_ORDER
    .filter((method) => moved(method) || (method !== 'playstation' && enabled.includes(method)))
    .map((method) => ({ method, ...flows[method] }));
}

export interface DailyFinanceMonthForecast {
  daysInMonth: number;
  /** Calendar days after the report date until the month ends. */
  daysLeft: number;
  gameClub: SideForecast;
  bar: SideForecast;
  playstation: SideForecast;
  /** Running money in per day of the month: actual, projected and last month. */
  days: ForecastDayRow[];
}

/** Per-business split: the game club and the bar are separate money. */
export interface DailyFinanceBySource {
  gameClub: number;
  bar: number;
}

export interface DailyFinanceMonthMoney {
  /** Game Club money left this month per payment method (exchanges and reserve moves applied). */
  byMethod: MoneyLeftByPaymentMethod;
  /** `investments` expenses this month. */
  invested: DailyFinanceBySource;
  /** Money put into the owner reserve this month, money returned from it, and the net. */
  reserve: { deposited: number; returned: number; net: number };
  /** Owner withdrawals of this month's profit; absent when they could not be read. */
  withdrawn?: DailyFinanceBySource;
  /** What the owner took from the reserve this month (218): no month's profit, so never in `withdrawn`. */
  fromReserve?: number;
  /** Salary cash out of the month, both businesses (`salaryCashOutForMonth`: every `salary` expense, loans and advances too). */
  salaries: number;
}

/** An owner withdrawal as the report reads it. */
export interface DailyFinanceWithdrawalRow {
  period_month: string;
  source: string;
  amount: number | string;
}

export interface DailyFinancePromoGiveaway {
  productName: string;
  promotionName: string | null;
  quantity: number;
  /** quantity × cost price; already inside bar cost. */
  cost: number;
}

export interface DailyFinanceStockWriteOff {
  productName: string;
  kind: 'shortage' | 'expired';
  note: string;
  quantity: number;
  /** quantity × the count's cost price; already inside bar cost (migration 141). */
  cost: number;
}

/** Shortages of the report date charged to employees (`shortageChargesOfDay`). */
export interface DailyFinanceShortageCharges {
  /** Whole UZS. */
  amount: number;
  /** Largest part first. */
  names: string[];
}

/** Extra units counted above the expected stock; they do not change bar profit. */
export interface DailyFinanceStockCorrection {
  productName: string;
  note: string;
  quantity: number;
  /** quantity × the count's cost price: the value of the units found. */
  value: number;
}

/** A saved stock count with an inventory adjustment, joined to its product name. */
export interface DailyFinanceWriteOffRow {
  product_id: string;
  adjustment_quantity: number | string | null;
  adjustment_reason: string | null;
  cost_price: number | string | null;
  products?: { name?: string | null } | { name?: string | null }[] | null;
}

/** A saved stock count with a promo giveaway, joined to its product and promotion names. */
export interface DailyFinanceGiveawayRow {
  product_id: string;
  giveaway_quantity: number | string | null;
  giveaway_cost: number | string | null;
  products?: { name?: string | null } | { name?: string | null }[] | null;
  promotions?: { name?: string | null } | { name?: string | null }[] | null;
}

export interface DailyFinanceIncomePoint {
  date: string;
  amount: number;
}

export interface DailyFinanceExpenseCategory {
  name: string;
  amount: number;
}

export interface DailyFinanceReportDebtRow {
  id?: string;
  date?: string;
  amount?: number;
  remaining_amount: number;
  status: string;
}

export interface DailyFinanceReportDebtPaymentRow {
  date: string;
  amount: number;
  payment_method: string;
}

/** A debt payment recorded after the report date (used to rewind balances). */
export interface DailyFinanceReportLaterDebtPaymentRow {
  debt_id: string;
  date: string;
  amount: number;
}

export interface DailyFinanceReportRows {
  clubName: string;
  businessDate: string;
  businessDateLabel: string;
  /**
   * The club's business-day start hour: a product deleted before it belongs
   * to the day before when the warehouse value drops it. Omitted: midnight.
   */
  businessDayStartHour?: number;
  cashRows: DailyCashRow[];
  stockRows: StockCountRow[];
  stockPurchaseRows: StockPurchaseCostRow[];
  expenseRows: ExpenseRow[];
  monthCashRows?: DailyCashRow[];
  monthStockRows?: StockCountRow[];
  monthStockPurchaseRows?: StockPurchaseCostRow[];
  monthExpenseRows?: ExpenseRow[];
  previousMonthCashRows?: DailyCashRow[];
  previousMonthStockRows?: StockCountRow[];
  previousMonthStockPurchaseRows?: StockPurchaseCostRow[];
  previousMonthExpenseRows?: ExpenseRow[];
  previousMonthDebtPaymentRows?: DailyFinanceReportDebtPaymentRow[];
  previousMonthInventoryRows?: InventorySnapshotRow[];
  productRows?: ProductValueRow[];
  /**
   * Saved closing counts on or before the report date, including archived
   * products. The warehouse value uses each product's latest count in these
   * rows, so a day without a count still shows the last known stock.
   */
  inventoryRows?: InventorySnapshotRow[];
  debtRows: DailyFinanceReportDebtRow[];
  debtPaymentRows?: DailyFinanceReportDebtPaymentRow[];
  /**
   * Debt payments dated after the report date. Adding them back to the live
   * remaining balance gives the debt outstanding at the end of the report date.
   */
  laterDebtPaymentRows?: DailyFinanceReportLaterDebtPaymentRow[];
  /** Live product catalog rows; omitted when the catalog could not be read. */
  lowStockProductRows?: LowStockProductInput[];
  /** Report-date stock counts with giveaways; omitted when they could not be read. */
  giveawayRows?: DailyFinanceGiveawayRow[];
  /** Report-date stock counts with an inventory adjustment; omitted when they could not be read. */
  writeOffRows?: DailyFinanceWriteOffRow[];
  /** The report date's charged shortages (215); null or omitted when none or unreadable. */
  shortageCharges?: DailyFinanceShortageCharges | null;
  /** The club's internet payment day of the month (1-31); null or absent means no reminder. */
  internetPaymentDay?: number | null;
  /**
   * Money moved into or out of the owner reserve from the previous month's start
   * through the report date (156): kept out of money left. Absent: nothing moved.
   */
  reserveMoves?: ReserveMove[];
  /** Calendar date the report is sent on; the reminder fires when the next day is the payment date. */
  sendDate?: string;
  /** Money exchanges between methods dated this month; omitted means none. */
  monthExchangeRows?: MoneyExchangeRow[];
  /** Owner withdrawals; omitted when they could not be read. */
  withdrawalRows?: DailyFinanceWithdrawalRow[];
  /**
   * Every ledger from the previous month's start through the report date, for
   * the month-end forecast and last month's full totals; omitted means no forecast.
   */
  forecastLedgers?: AnalysisLedgers;
  /**
   * Money checks from `buildMoneyChecks`; only those dated the report date and
   * of a kind in REPORT_MONEY_CHECK_KINDS are shown. Omitted when they could
   * not be built.
   */
  moneyChecks?: readonly MoneyCheck[];
  /** The club's enabled payment methods; omitted means every method. */
  enabledPaymentMethods?: readonly EntryPaymentMethod[];
  /**
   * Collected money moves (169) from the month's first day through the report
   * date; omitted when they could not be read (no "where the money is").
   */
  collectedMoves?: readonly CollectedMoneyMove[];
  /**
   * What the reserve held at the end of the report date: its sums and its
   * dollars; omitted when it could not be read (no "where the money is").
   */
  reserveHoldings?: { sums: number; usd: number };
  /**
   * The days ticked collected (`daily_cash_collections`) from the month's
   * first day through the report date; omitted when they could not be read
   * (no uncollected days).
   */
  collectedDayDates?: readonly string[];
}

/** The month-end forecast as the report shows it (the same projection as Financial analysis). */
export function buildReportMonthForecast(businessDate: string, ledgers: AnalysisLedgers): DailyFinanceMonthForecast {
  const forecast = buildMonthForecast(businessDate, ledgers);
  return {
    daysInMonth: forecast.daysInMonth,
    daysLeft: forecast.daysInMonth - Number(businessDate.slice(8, 10)),
    gameClub: forecast.gameClub,
    bar: forecast.bar,
    playstation: forecast.playstation,
    days: forecast.days,
  };
}

function bySource<T extends { payment_source?: string | null; amount: number | string }>(rows: readonly T[]): DailyFinanceBySource {
  return rows.reduce((totals, row) => {
    if (row.payment_source === 'bar') totals.bar += Number(row.amount ?? 0);
    else totals.gameClub += Number(row.amount ?? 0);
    return totals;
  }, { gameClub: 0, bar: 0 });
}

/**
 * The month's money at a glance: what each Game Club method holds, and what
 * left the businesses on purpose (investments, the owner reserve, owner
 * withdrawals, salaries). Every figure is month to date through the report day.
 */
export function summarizeMonthMoney(input: {
  month: string;
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DailyFinanceReportDebtPaymentRow[];
  exchangeRows?: MoneyExchangeRow[];
  reserveMoves?: readonly ReserveMove[];
  withdrawalRows?: DailyFinanceWithdrawalRow[];
}): DailyFinanceMonthMoney {
  const moves = input.reserveMoves ?? [];
  const deposited = moves.reduce((sum, move) => (move.amount > 0 ? sum + move.amount : sum), 0);
  const returned = moves.reduce((sum, move) => (move.amount < 0 ? sum - move.amount : sum), 0);
  return {
    byMethod: calculateGameClubMoneyLeftByPaymentMethod(
      input.cashRows,
      input.expenseRows,
      input.debtPaymentRows,
      input.exchangeRows ?? [],
      moves,
    ),
    invested: bySource(input.expenseRows.filter((row) => row.category === 'investments')),
    reserve: { deposited, returned, net: deposited - returned },
    withdrawn: input.withdrawalRows === undefined
      ? undefined
      : bySource(input.withdrawalRows
        .filter((row) => row.period_month.slice(0, 7) === input.month && row.source !== 'reserve')
        .map((row) => ({ payment_source: row.source, amount: row.amount }))),
    // A reserve row's period_month is the month it was taken (218's check).
    fromReserve: (input.withdrawalRows ?? [])
      .filter((row) => row.period_month.slice(0, 7) === input.month && row.source === 'reserve')
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
    salaries: salaryCashOutForMonth(input.expenseRows, input.month),
  };
}

function dayMethodLines(methods: DailyFinanceDayMethod[] | undefined): string[] {
  if (!methods?.length) return [];
  return [
    '',
    '💳 Оплаты за день (клуб, без бара):',
    ...methods.map((item) => `  • ${DAY_METHOD_LABELS[item.method]}: ${money(item.net)} (приход ${money(item.moneyIn)}, расход ${money(item.moneyOut)})`),
  ];
}

function monthMoneyLines(value: DailyFinanceMonthMoney | undefined): string[] {
  if (!value) return [];
  const methods = value.byMethod;
  return [
    '',
    '💵 Деньги клуба по способам оплаты (за месяц):',
    `  • Наличные: ${money(methods.cash)}`,
    `  • Терминал: ${money(methods.terminal)}`,
    `  • Карта: ${money(methods.card)}`,
    ...(methods.playstation ? [`  • PlayStation: ${money(methods.playstation)}`] : []),
    `📈 Инвестировано за месяц: ${money(value.invested.gameClub + value.invested.bar)}`,
    `🏦 В резерв за месяц: ${money(value.reserve.net)} (внесено ${money(value.reserve.deposited)}, возвращено ${money(value.reserve.returned)})`,
    ...(value.withdrawn ? [`👤 Выведено владельцами: ${money(value.withdrawn.gameClub + value.withdrawn.bar)}`] : []),
    ...(value.fromReserve ? [`🏦 Из резерва владельцем: ${money(value.fromReserve)}`] : []),
    `👥 Зарплаты за месяц: ${money(value.salaries)}`,
  ];
}

function addDaysIso(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The internet due date when a report sent on `sendDate` goes out the day
 * before it, otherwise null. A payment day past the end of a short month falls
 * on that month's last day.
 */
export function internetPaymentDueDate(
  sendDate: string,
  paymentDay: number | null | undefined,
): string | null {
  if (!Number.isInteger(paymentDay) || paymentDay! < 1 || paymentDay! > 31) return null;
  const dueDate = addDaysIso(sendDate, 1);
  const [year, month, day] = dueDate.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day === Math.min(paymentDay!, daysInMonth) ? dueDate : null;
}

function internetPaymentLine(dueDate: string): string {
  return `🌐 Завтра оплата интернета (${formatDateOnly(dueDate, 'ru')})`;
}

function relationName(value: DailyFinanceGiveawayRow['products']): string | null {
  const relation = Array.isArray(value) ? value[0] : value;
  const name = relation?.name?.trim();
  return name ? name : null;
}

/** Giveaways with units, largest first, then by product name. */
export function summarizePromoGiveaways(rows: DailyFinanceGiveawayRow[]): DailyFinancePromoGiveaway[] {
  return rows
    .map((row) => ({
      productName: relationName(row.products) ?? 'Товар',
      promotionName: relationName(row.promotions),
      quantity: Number(row.giveaway_quantity ?? 0) || 0,
      cost: Number(row.giveaway_cost ?? 0) || 0,
    }))
    .filter((item) => item.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || a.productName.localeCompare(b.productName, 'ru'));
}

/** Shortage/expired write-offs, largest loss first; free-text adjustments are not write-offs. */
export function summarizeStockWriteOffsForReport(rows: DailyFinanceWriteOffRow[]): DailyFinanceStockWriteOff[] {
  return rows
    .flatMap((row) => {
      const reason = String(row.adjustment_reason ?? '').trim();
      const quantity = stockWriteOffQuantity(Number(row.adjustment_quantity ?? 0), reason);
      const match = STOCK_WRITE_OFF_REASON_PATTERN.exec(reason);
      if (quantity <= 0 || !match) return [];
      return [{
        productName: relationName(row.products) ?? 'Товар',
        kind: match[1] as DailyFinanceStockWriteOff['kind'],
        note: (match[2] ?? '').trim(),
        quantity,
        cost: quantity * (Number(row.cost_price ?? 0) || 0),
      }];
    })
    .sort((a, b) => b.cost - a.cost || a.productName.localeCompare(b.productName, 'ru'));
}

/** Correction adjustments (more counted than expected), largest first. */
export function summarizeStockCorrectionsForReport(rows: DailyFinanceWriteOffRow[]): DailyFinanceStockCorrection[] {
  return rows
    .flatMap((row) => {
      const quantity = Math.trunc(Number(row.adjustment_quantity ?? 0)) || 0;
      const match = STOCK_CORRECTION_REASON_PATTERN.exec(String(row.adjustment_reason ?? '').trim());
      if (quantity <= 0 || !match) return [];
      return [{
        productName: relationName(row.products) ?? 'Товар',
        note: (match[1] ?? '').trim(),
        quantity,
        value: quantity * (Number(row.cost_price ?? 0) || 0),
      }];
    })
    .sort((a, b) => b.quantity - a.quantity || a.productName.localeCompare(b.productName, 'ru'));
}

export function stockCorrectionItemLabel(item: DailyFinanceStockCorrection): string {
  return `${item.productName} — корректировка${item.note ? ` (${item.note})` : ''}`;
}

function stockCorrectionLines(items: DailyFinanceStockCorrection[] | undefined): string[] {
  if (!items?.length) return [];
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  return [
    '',
    `➕ Корректировки остатка бара: +${quantityLabel(units)} (больше ожидаемого)`,
    ...items.map((item) => `  • ${stockCorrectionItemLabel(item)}: +${quantityLabel(item.quantity)}, ${money(item.value)}`),
  ];
}

/** Whether the report date has write-offs or corrections worth their own image. */
export function hasStockAdjustments(input: Pick<DailyFinanceReportInput, 'stockWriteOffs' | 'stockCorrections'>): boolean {
  return Boolean(input.stockWriteOffs?.length || input.stockCorrections?.length);
}

export const WRITE_OFF_KIND_LABELS: Record<DailyFinanceStockWriteOff['kind'], string> = {
  shortage: 'недостача',
  expired: 'просрочка',
};

export function stockWriteOffItemLabel(item: DailyFinanceStockWriteOff): string {
  return `${item.productName} — ${WRITE_OFF_KIND_LABELS[item.kind]}${item.note ? ` (${item.note})` : ''}`;
}

/**
 * `👤 На сотрудников: X UZS (<имена>)`: the report date's shortages charged
 * to employees, shown with the write-offs; none when nothing was charged.
 */
export function shortageChargesLine(charges: DailyFinanceShortageCharges | undefined): string[] {
  if (!charges?.names.length) return [];
  return [`👤 На сотрудников: ${money(charges.amount)} (${charges.names.join(', ')})`];
}

function stockWriteOffLines(items: DailyFinanceStockWriteOff[] | undefined, charges: DailyFinanceShortageCharges | undefined): string[] {
  if (!items?.length) return [];
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const cost = items.reduce((sum, item) => sum + item.cost, 0);
  return [
    '',
    `🗑 Списания бара: ${quantityLabel(units)}, убыток ${money(cost)}`,
    ...items.map((item) => `  • ${stockWriteOffItemLabel(item)}: ${quantityLabel(item.quantity)}, ${money(item.cost)}`),
    ...shortageChargesLine(charges),
  ];
}

function quantityLabel(value: number): string {
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value)} шт.`;
}

function promoGiveawayLines(items: DailyFinancePromoGiveaway[] | undefined): string[] {
  if (!items?.length) return [];
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const cost = items.reduce((sum, item) => sum + item.cost, 0);
  return [
    '',
    `🎁 Бонусы по акциям: ${quantityLabel(units)}, себестоимость ${money(cost)}`,
    ...items.map((item) => `  • ${item.productName}: ${quantityLabel(item.quantity)}${item.promotionName ? ` — ${item.promotionName}` : ''}`),
  ];
}

/** The month's PlayStation money, its daily average and how that average moved since last month. */
function playstationMonthLines(input: DailyFinanceReportInput): string[] {
  if (input.monthPlaystationIncome === undefined || input.averageDailyPlaystationIncome === undefined) return [];
  return [
    `🕹 PlayStation за месяц: ${money(input.monthPlaystationIncome)}`,
    `🕹 Средние продажи PlayStation в день: ${money(input.averageDailyPlaystationIncome)}${changeSuffix(input.averageDailyPlaystationIncomeChange)}`,
  ];
}

/** " (+12% к прошлому месяцу)", or nothing when last month gives no comparison. */
function changeSuffix(change: number | null | undefined): string {
  return change === null || change === undefined ? '' : ` (${change > 0 ? '+' : ''}${change}% к прошлому месяцу)`;
}

function percent(value: number, total: number): string {
  if (total <= 0) return '0%';
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format((value / total) * 100)}%`;
}

function money(value: number): string {
  return `${formatCurrency(value)} UZS`;
}

function expenseName(row: ExpenseRow): string {
  const comment = row.comment?.trim();
  if (row.category === 'other' && comment) return comment;

  return RUSSIAN_EXPENSE_CATEGORY_LABELS[row.category] ?? row.category;
}

function summarizeExpenseCategories(
  rows: ExpenseRow[],
  paymentSource: 'game_club' | 'bar',
): DailyFinanceExpenseCategory[] {
  const totals = rows.reduce((categoryMap, row) => {
    if ((row.payment_source ?? 'game_club') !== paymentSource) return categoryMap;

    const name = expenseName(row);
    categoryMap.set(name, (categoryMap.get(name) ?? 0) + Number(row.amount ?? 0));
    return categoryMap;
  }, new Map<string, number>());

  return Array.from(totals, ([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ru'));
}

function categoryLines(categories: DailyFinanceExpenseCategory[]): string[] {
  return categories.map((category) => `  - ${category.name}: ${money(category.amount)}`);
}

function quantity(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
}

/** Russian text for one low-stock product, e.g. "Cola: 3 шт. (порог 5)". */
export function lowStockItemLabel(item: LowStockProduct): string {
  return item.level === 'out'
    ? `${item.name}: нет в наличии`
    : `${item.name}: ${quantity(item.currentStock)} шт. (порог ${quantity(item.threshold)})`;
}

/**
 * Check kinds the daily report shows. Category spikes and repeated shortages
 * span the month, not the reported day, and shortages already have their own
 * notification.
 */
export const REPORT_MONEY_CHECK_KINDS: readonly MoneyCheckKind[] = ['duplicate_expense', 'low_income_day'];
/** Lines in the "Worth checking" block at most. */
export const REPORT_MONEY_CHECK_MAX = 3;

/** The checks the report for `businessDate` shows: that day only, danger first, at most three. */
export function reportDayMoneyChecks(checks: readonly MoneyCheck[], businessDate: string): MoneyCheck[] {
  return sortMoneyChecks(checks.filter((check) => (
    check.date === businessDate && REPORT_MONEY_CHECK_KINDS.includes(check.kind)
  ))).slice(0, REPORT_MONEY_CHECK_MAX);
}

export interface ReportMoneyCheckText {
  /** What looks off, e.g. "Повтор расхода: Аренда". */
  title: string;
  /** Where it comes from and what it is compared with. */
  detail: string;
}

/** "2 одинаковые записи", "5 одинаковых записей" (a duplicate has at least two rows). */
function sameRecordsLabel(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return `${count} одинаковая запись`;
  const few = last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  return `${count} ${few ? 'одинаковые записи' : 'одинаковых записей'}`;
}

/** Russian wording of one report check; the amount is shown beside it. */
export function reportMoneyCheckText(check: MoneyCheck): ReportMoneyCheckText {
  const side = check.side === 'bar' ? 'бара' : 'клуба';
  if (check.kind === 'duplicate_expense') {
    const category = check.category ? RUSSIAN_EXPENSE_CATEGORY_LABELS[check.category] ?? check.category : 'расход';
    return {
      title: `Повтор расхода: ${category}`,
      detail: `${sameRecordsLabel(check.count ?? 2)} из денег ${side}`,
    };
  }
  return {
    title: check.side === 'bar' ? 'Низкие продажи бара' : 'Низкий доход клуба',
    detail: `обычно ${money(check.usual ?? 0)} в этот день недели`,
  };
}

function moneyCheckLines(checks: MoneyCheck[] | undefined): string[] {
  if (!checks?.length) return [];
  return [
    '',
    '🔎 Стоит проверить:',
    ...checks.map((check) => {
      const { title, detail } = reportMoneyCheckText(check);
      return `  • ${check.severity === 'danger' ? '🔴' : '🟡'} ${title}: ${money(check.amount)} (${detail})`;
    }),
  ];
}

function lowStockLines(items: LowStockProduct[] | undefined): string[] {
  if (!items?.length) return [];
  return [
    '',
    `⚠️ Заканчивается на складе (${items.length}):`,
    ...items.map((item) => `  • ${lowStockItemLabel(item)}`),
  ];
}

/** Builds one game club income point per day, including debts recorded that day. */
export function buildDailyGameClubIncomeSeries(
  cashRows: DailyCashRow[],
  debtRows: DailyFinanceReportDebtRow[],
  range: { from: string; to: string },
): DailyFinanceIncomePoint[] {
  const points: DailyFinanceIncomePoint[] = [];
  const [year, month, firstDay] = range.from.split('-').map(Number);
  const lastDay = Number(range.to.slice(8, 10));

  for (let day = firstDay; day <= lastDay; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const collected = sumGameClubRows(cashRows.filter((row) => row.date === date)).gameClubIncome;
    const debts = debtRows
      .filter((row) => row.date === date)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
    points.push({ date, amount: collected + debts });
  }

  return points;
}

/** PlayStation money per calendar day of the range, collected with each day's cash. */
export function buildDailyPlaystationIncomeSeries(
  cashRows: DailyCashRow[],
  range: { from: string; to: string },
): DailyFinanceIncomePoint[] {
  const byDate = new Map<string, number>();
  for (const row of cashRows) byDate.set(row.date, (byDate.get(row.date) ?? 0) + Number(row.playstation_income ?? 0));
  const [year, month, firstDay] = range.from.split('-').map(Number);
  const lastDay = Number(range.to.slice(8, 10));
  const points: DailyFinanceIncomePoint[] = [];
  for (let day = firstDay; day <= lastDay; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    points.push({ date, amount: byDate.get(date) ?? 0 });
  }
  return points;
}

/** Each day's average of the month so far: the money through that day over the days counted. */
export function runningDailyAverage(points: readonly DailyFinanceIncomePoint[]): DailyFinanceIncomePoint[] {
  let total = 0;
  return points.map((point, index) => {
    total += point.amount;
    return { date: point.date, amount: Math.round(total / (index + 1)) };
  });
}

export function monthStartIso(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** The previous month from its 1st through the same day (clamped to its length). */
export function previousComparableMonthRangeIso(date: string): { from: string; to: string } {
  const [year, month, day] = date.split('-').map(Number);
  const previousMonthStart = new Date(Date.UTC(year, month - 2, 1));
  const previousMonthLastDay = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  const comparableDay = Math.min(day, previousMonthLastDay);
  const prefix = `${previousMonthStart.getUTCFullYear()}-${String(previousMonthStart.getUTCMonth() + 1).padStart(2, '0')}`;

  return { from: `${prefix}-01`, to: `${prefix}-${String(comparableDay).padStart(2, '0')}` };
}

/**
 * Customer debt still owed at the end of `businessDate`. Debts recorded later
 * are excluded, and payments recorded later are added back to the live
 * remaining balance (the payment ledger is append-only and the database keeps
 * `remaining_amount` in step with it), so recovery runs for past dates show
 * that day's balance rather than today's.
 */
export function calculateOutstandingDebtsAsOf(
  debtRows: DailyFinanceReportDebtRow[],
  laterPaymentRows: DailyFinanceReportLaterDebtPaymentRow[],
  businessDate: string,
): number {
  const laterPaidByDebt = laterPaymentRows.reduce((map, payment) => {
    if (payment.date > businessDate) {
      map.set(payment.debt_id, (map.get(payment.debt_id) ?? 0) + Number(payment.amount ?? 0));
    }
    return map;
  }, new Map<string, number>());

  return debtRows.reduce((sum, debt) => {
    if (debt.date && debt.date > businessDate) return sum;
    const liveRemaining = debt.status === 'paid' ? 0 : Number(debt.remaining_amount ?? 0);
    const outstanding = liveRemaining + (debt.id ? laterPaidByDebt.get(debt.id) ?? 0 : 0);
    const principal = debt.amount === undefined ? Number.POSITIVE_INFINITY : Number(debt.amount);
    return sum + Math.max(0, Math.min(outstanding, principal));
  }, 0);
}

export function buildDailyFinanceReportInput(rows: DailyFinanceReportRows): DailyFinanceReportInput {
  const monthRange = { from: monthStartIso(rows.businessDate), to: rows.businessDate };
  const previousMonthRange = previousComparableMonthRangeIso(rows.businessDate);
  const dailyDebtRows = rows.debtRows.filter((row) => row.date === rows.businessDate);
  const monthDebtRows = rows.debtRows.filter(
    (row) => Boolean(row.date && row.date >= monthRange.from && row.date <= monthRange.to),
  );
  const dailyDebtPaymentRows = (rows.debtPaymentRows ?? []).filter(
    (row) => row.date === rows.businessDate,
  );
  const monthDebtPaymentRows = (rows.debtPaymentRows ?? []).filter(
    (row) => row.date >= monthRange.from && row.date <= monthRange.to,
  );
  const movesIn = (range: { from: string; to: string }) => (rows.reserveMoves ?? [])
    .filter((move) => move.date >= range.from && move.date <= range.to);
  const dailyTotals = calculateDashboardTotals(
    rows.cashRows,
    rows.stockRows,
    rows.stockPurchaseRows,
    rows.expenseRows,
    rows.productRows ?? [],
    dailyDebtRows,
    dailyDebtPaymentRows,
    rows.debtRows,
    movesIn({ from: rows.businessDate, to: rows.businessDate }),
  );
  const monthTotals = calculateDashboardTotals(
    rows.monthCashRows ?? rows.cashRows,
    rows.monthStockRows ?? rows.stockRows,
    rows.monthStockPurchaseRows ?? rows.stockPurchaseRows,
    rows.monthExpenseRows ?? rows.expenseRows,
    [],
    monthDebtRows,
    monthDebtPaymentRows,
    rows.debtRows,
    movesIn(monthRange),
  );
  const previousMonthDebtRows = rows.debtRows.filter((row) =>
    Boolean(row.date && row.date >= previousMonthRange.from && row.date <= previousMonthRange.to));
  const previousMonthTotals = calculateDashboardTotals(
    rows.previousMonthCashRows ?? [],
    rows.previousMonthStockRows ?? [],
    rows.previousMonthStockPurchaseRows ?? [],
    rows.previousMonthExpenseRows ?? [],
    [],
    previousMonthDebtRows,
    rows.previousMonthDebtPaymentRows ?? [],
    rows.debtRows,
    movesIn(previousMonthRange),
  );
  // Same day counts as the dashboard and financial analysis (latest cash entry or new debt).
  const averageRevenueDayCount = getAverageIncomeDayCounts(monthRange, {
    cashRows: rows.monthCashRows ?? rows.cashRows,
    debtRows: monthDebtRows,
    stockRows: [],
  }).gameClub;
  const previousAverageDayCount = getAverageIncomeDayCounts(previousMonthRange, {
    cashRows: rows.previousMonthCashRows ?? [],
    debtRows: previousMonthDebtRows,
    stockRows: [],
  }).gameClub;
  // The bar counts its days through its own latest closing count, as on the dashboard.
  const barDayCount = getAverageIncomeDayCounts(monthRange, {
    cashRows: [],
    debtRows: [],
    stockRows: rows.monthStockRows ?? rows.stockRows,
  }).bar;
  const previousBarDayCount = getAverageIncomeDayCounts(previousMonthRange, {
    cashRows: [],
    debtRows: [],
    stockRows: rows.previousMonthStockRows ?? [],
  }).bar;
  const averageDailyBarSales = calculateAverageDailyIncome(monthTotals.barSales, barDayCount);
  const previousAverageDailyBarSales = calculateAverageDailyIncome(previousMonthTotals.barSales, previousBarDayCount);
  const previousAverageDailyGameClubIncome = calculateAverageDailyIncome(
    previousMonthTotals.gameClubIncome,
    previousAverageDayCount,
  );
  const businessDayStartHour = rows.businessDayStartHour ?? 0;
  const previousInventoryValue = calculateInventoryValueFromLatestStockCounts(
    rows.previousMonthInventoryRows ?? [],
    previousMonthRange.to,
    businessDayStartHour,
  );
  const inventoryValue = rows.inventoryRows === undefined
    ? dailyTotals.inventoryValue
    : calculateInventoryValueFromLatestStockCounts(
      rows.inventoryRows.filter((row) => row.date <= rows.businessDate),
      rows.businessDate,
      businessDayStartHour,
    );
  const averageDailyGameClubIncome = calculateAverageDailyIncome(
    monthTotals.gameClubIncome,
    averageRevenueDayCount,
  );
  const monthToDateRevenue = monthTotals.gameClubIncome;
  // PlayStation money over the same counted days as the club's daily average.
  const averageDailyPlaystationIncome = calculateAverageDailyIncome(monthTotals.playstationIncome, averageRevenueDayCount);
  const previousAverageDailyPlaystationIncome = calculateAverageDailyIncome(
    previousMonthTotals.playstationIncome,
    previousAverageDayCount,
  );
  const monthLedgers: AnalysisLedgers = {
    cashRows: rows.monthCashRows ?? rows.cashRows,
    stockRows: rows.monthStockRows ?? rows.stockRows,
    purchaseRows: rows.monthStockPurchaseRows ?? rows.stockPurchaseRows,
    expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
    debtRows: monthDebtRows,
    debtPaymentRows: monthDebtPaymentRows,
  };
  const monthMoney = summarizeMonthMoney({
    month: monthRange.from.slice(0, 7),
    cashRows: rows.monthCashRows ?? rows.cashRows,
    expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
    debtPaymentRows: monthDebtPaymentRows,
    exchangeRows: rows.monthExchangeRows,
    reserveMoves: movesIn(monthRange),
    withdrawalRows: rows.withdrawalRows,
  });
  // Where the money is at the end of the report date, counted as Reports counts it (`buildMoneyWhereabouts`).
  const whereabouts = rows.collectedMoves
    ? buildMoneyWhereabouts({ day: rows.businessDate, left: monthMoney.byMethod, collectedMoves: rows.collectedMoves, reserve: rows.reserveHoldings ?? null })
    : undefined;

  return {
    clubName: rows.clubName,
    businessDateLabel: rows.businessDateLabel,
    gameClubIncome: dailyTotals.gameClubIncome,
    computerIncome: dailyTotals.computerIncome,
    debtIncome: dailyTotals.debtIncome,
    debtPaymentsReceived: dailyTotals.debtPaymentsCollected,
    playstationIncome: dailyTotals.playstationIncome,
    barSales: dailyTotals.barSales,
    barCost: dailyTotals.barCost,
    gameClubProfit: dailyTotals.gameClubIncome - dailyTotals.gameClubExpenses,
    barProfit: dailyTotals.barSales - dailyTotals.barCost - dailyTotals.barExpenses,
    stockPurchases: dailyTotals.stockPurchaseCost,
    gameClubExpenses: dailyTotals.gameClubExpenses,
    barExpenses: dailyTotals.barExpenses,
    gameClubExpenseCategories: summarizeExpenseCategories(rows.expenseRows, 'game_club'),
    barExpenseCategories: summarizeExpenseCategories(rows.expenseRows, 'bar'),
    monthToDateRevenue,
    gameClubMoneyLeft: monthTotals.gameClubMoneyLeft,
    averageDailyGameClubIncome,
    barMoneyLeft: monthTotals.barIncome,
    inventoryValue,
    averageDailyGameClubIncomeChange: percentChange(
      averageDailyGameClubIncome,
      previousAverageDailyGameClubIncome,
    ),
    barMoneyLeftChange: percentChange(monthTotals.barIncome, previousMonthTotals.barIncome),
    inventoryValueChange: percentChange(inventoryValue, previousInventoryValue),
    activeDebts: calculateOutstandingDebtsAsOf(
      rows.debtRows,
      rows.laterDebtPaymentRows ?? [],
      rows.businessDate,
    ),
    monthBarSales: monthTotals.barSales,
    monthGameClubProfit: monthTotals.gameClubIncome - monthTotals.gameClubExpenses,
    monthBarProfit: monthTotals.barSales - monthTotals.barCost - monthTotals.barExpenses,
    monthGameClubSankey: buildDrillSankey({ kind: 'gameClub' }, monthLedgers),
    monthBarSankey: buildDrillSankey({ kind: 'bar' }, monthLedgers),
    monthDailyGameClubIncome: buildDailyGameClubIncomeSeries(
      rows.monthCashRows ?? rows.cashRows,
      monthDebtRows,
      monthRange,
    ),
    monthPlaystationIncome: monthTotals.playstationIncome,
    averageDailyPlaystationIncome,
    averageDailyPlaystationIncomeChange: percentChange(averageDailyPlaystationIncome, previousAverageDailyPlaystationIncome),
    averageDailyBarSales,
    averageDailyBarSalesChange: percentChange(averageDailyBarSales, previousAverageDailyBarSales),
    monthDailyPlaystationIncome: buildDailyPlaystationIncomeSeries(rows.monthCashRows ?? rows.cashRows, monthRange),
    lowStockProducts: rows.lowStockProductRows === undefined
      ? undefined
      : listLowStockProducts(rows.lowStockProductRows),
    promoGiveaways: rows.giveawayRows === undefined
      ? undefined
      : summarizePromoGiveaways(rows.giveawayRows),
    stockWriteOffs: rows.writeOffRows === undefined
      ? undefined
      : summarizeStockWriteOffsForReport(rows.writeOffRows),
    stockCorrections: rows.writeOffRows === undefined
      ? undefined
      : summarizeStockCorrectionsForReport(rows.writeOffRows),
    stockShortageCharges: rows.shortageCharges?.names.length ? rows.shortageCharges : undefined,
    internetPaymentDueDate: rows.sendDate
      ? internetPaymentDueDate(rows.sendDate, rows.internetPaymentDay)
      : null,
    monthMoney,
    monthForecast: rows.forecastLedgers
      ? buildReportMonthForecast(rows.businessDate, rows.forecastLedgers)
      : undefined,
    moneyChecks: rows.moneyChecks === undefined
      ? undefined
      : reportDayMoneyChecks(rows.moneyChecks, rows.businessDate),
    dayByMethod: selectDayPaymentMethods(
      calculateGameClubDayByPaymentMethod(rows.businessDate, rows.cashRows, rows.expenseRows, rows.debtPaymentRows ?? []),
      rows.enabledPaymentMethods ?? normalizePaymentMethods(undefined),
    ),
    // The till is each method's money left this month (Reports' cards) less what collections took out of it.
    moneyWhereabouts: whereabouts?.summary ?? undefined,
    collectedMoney: rows.collectedMoves ? reportCollectedMoney(rows.collectedMoves) : undefined,
    uncollectedDays: rows.collectedMoves && whereabouts && rows.collectedDayDates
      ? listUncollectedDays({
        from: monthRange.from,
        to: rows.businessDate,
        cashRows: rows.monthCashRows ?? rows.cashRows,
        expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
        debtPaymentRows: monthDebtPaymentRows,
        exchangeRows: rows.monthExchangeRows,
        collectedMoves: rows.collectedMoves,
        reserveMoves: movesIn(monthRange),
        collectedDates: rows.collectedDayDates,
        // What "With the admin" holds per method: the days never add up to more.
        tillHeld: whereabouts.tillByMethod,
      })
      : undefined,
  };
}

/**
 * The month's collected money for the month image: the Game Club totals of the
 * same moves `moneyWhereabouts.collected` is what is left of.
 */
function reportCollectedMoney(moves: readonly CollectedMoneyMove[]): DailyFinanceCollectedMoney {
  const { collected, spent, toReserve, taken } = summarizeCollectedMoney(moves);
  return {
    collected: collected.total,
    spent: spent.total,
    toReserve: toReserve.total,
    ...(taken.total ? { taken: taken.total } : {}),
  };
}

export function formatRussianDailyFinanceReport(input: DailyFinanceReportInput): string {
  return [
    '📊 Ежедневный финансовый отчёт',
    input.clubName,
    `Рабочий день: ${input.businessDateLabel}`,
    '',
    `🎮 Доход клуба: ${money(input.gameClubIncome)}`,
    `  • Компьютеры: ${money(input.computerIncome)} (${percent(input.computerIncome, input.gameClubIncome)})`,
    `  • Новые долги: ${money(input.debtIncome)} (${percent(input.debtIncome, input.gameClubIncome)})`,
    `  • PlayStation: ${money(input.playstationIncome)} (${percent(input.playstationIncome, input.gameClubIncome)})`,
    ...(input.debtPaymentsReceived === undefined
      ? []
      : [`🤝 Погашение долгов: ${money(input.debtPaymentsReceived)} (не входит в доход)`]),
    `💸 Расходы из денег клуба: ${money(input.gameClubExpenses)}`,
    ...categoryLines(input.gameClubExpenseCategories),
    `🎮 Прибыль клуба: ${money(input.gameClubProfit)}`,
    '',
    `🍫 Продажи бара: ${money(input.barSales)}`,
    `📉 Себестоимость бара: ${money(input.barCost)}`,
    `💸 Расходы из денег бара: ${money(input.barExpenses)}`,
    ...categoryLines(input.barExpenseCategories),
    `🍫 Прибыль бара: ${money(input.barProfit)}`,
    `📦 Закупки склада: ${money(input.stockPurchases)}`,
    ...dayMethodLines(input.dayByMethod),
    '',
    `🗓 Доход клуба с начала месяца: ${money(input.monthToDateRevenue)}`,
    ...(input.monthGameClubProfit === undefined
      ? []
      : [`🎮 Прибыль клуба за месяц: ${money(input.monthGameClubProfit)}`]),
    ...(input.monthBarProfit === undefined
      ? []
      : [`🍫 Прибыль бара за месяц: ${money(input.monthBarProfit)}`]),
    `💰 Остаток денег клуба за месяц: ${money(input.gameClubMoneyLeft)}`,
    `📈 Средний дневной доход клуба за месяц: ${money(input.averageDailyGameClubIncome)}`,
    ...playstationMonthLines(input),
    ...(input.averageDailyBarSales === undefined
      ? []
      : [`🍫 Средние продажи бара в день: ${money(input.averageDailyBarSales)}${changeSuffix(input.averageDailyBarSalesChange)}`]),
    `🧾 Остаток денег бара за месяц: ${money(input.barMoneyLeft)}`,
    '',
    `📦 Стоимость склада: ${money(input.inventoryValue)}`,
    `🤝 Активные долги: ${money(input.activeDebts)}`,
    ...monthMoneyLines(input.monthMoney),
    ...promoGiveawayLines(input.promoGiveaways),
    ...stockWriteOffLines(input.stockWriteOffs, input.stockShortageCharges),
    ...stockCorrectionLines(input.stockCorrections),
    ...(input.uncollectedDays ? ['', ...uncollectedDayLines(input.uncollectedDays)] : []),
    ...moneyCheckLines(input.moneyChecks),
    ...lowStockLines(input.lowStockProducts),
    ...(input.internetPaymentDueDate ? ['', internetPaymentLine(input.internetPaymentDueDate)] : []),
  ].join('\n');
}

/** Sums, plus the dollars beside them when there are any (never converted). */
function moneyWithDollars(sums: number, usd: number): string {
  return usd === 0 ? money(sums) : `${money(sums)} + ${formatDollars(usd)}`;
}

/** Most uncollected days listed one per line; the rest are counted (keeps the caption under Telegram's 1024 characters). */
export const REPORT_UNCOLLECTED_DAYS_MAX = 10;

/** "1 день", "3 дня", "12 дней". */
function daysLabel(count: number): string {
  const tens = count % 100;
  const ones = count % 10;
  const word = tens >= 11 && tens <= 14 ? 'дней' : ones === 1 ? 'день' : ones >= 2 && ones <= 4 ? 'дня' : 'дней';
  return `${count} ${word}`;
}

/**
 * The month's days whose money is not collected yet: their count and sum,
 * then each day, oldest first (the longest waiting at the top); "all
 * collected" when there are none, nothing when they could not be read.
 */
function uncollectedDayLines(days: UncollectedDay[] | undefined): string[] {
  if (!days) return [];
  if (days.length === 0) return ['✅ Все дни собраны'];
  const total = days.reduce((sum, day) => sum + day.amount, 0);
  const shown = days.slice(0, REPORT_UNCOLLECTED_DAYS_MAX);
  const rest = days.length - shown.length;
  return [
    `⏳ Не собрано: ${daysLabel(days.length)}, ${money(total)}`,
    ...shown.map((day) => `  • ${formatDateShort(day.date, 'ru')}: ${money(day.amount)}`),
    ...(rest > 0 ? [`  • и ещё ${daysLabel(rest)}`] : []),
  ];
}

/** "Where the money is": the admin's till, collected money, the reserve and all of it. */
function moneyWhereaboutsLines(value: MoneyWhereabouts | undefined): string[] {
  if (!value) return [];
  return [
    `👛 У администратора: ${money(value.kassa)}`,
    `💼 Собрано: ${money(value.collected)}`,
    `🏦 В резерве: ${moneyWithDollars(value.reserveSums, value.reserveUsd)}`,
    `💰 Всего денег: ${moneyWithDollars(value.totalSums, value.reserveUsd)}`,
  ];
}

/**
 * Caption under the report album. The images carry the title, the date and the
 * low-stock list, so the caption says where the money is, what was invested
 * this month, and flags the rest.
 */
export function formatRussianDailyFinanceReportCaption(input: DailyFinanceReportInput): string {
  return [
    ...moneyWhereaboutsLines(input.moneyWhereabouts),
    ...uncollectedDayLines(input.uncollectedDays),
    ...(input.monthMoney
      ? [`📈 Инвестировано за месяц: ${money(input.monthMoney.invested.gameClub + input.monthMoney.invested.bar)}`]
      : []),
    ...(input.internetPaymentDueDate ? [internetPaymentLine(input.internetPaymentDueDate)] : []),
    ...(input.promoGiveaways?.length
      ? [`🎁 Бонусы по акциям: ${quantityLabel(input.promoGiveaways.reduce((sum, item) => sum + item.quantity, 0))}`]
      : []),
    ...(input.stockWriteOffs?.length
      ? [`🗑 Списания бара: ${money(input.stockWriteOffs.reduce((sum, item) => sum + item.cost, 0))}`, ...shortageChargesLine(input.stockShortageCharges)]
      : []),
    ...(input.stockCorrections?.length
      ? [`➕ Корректировки остатка: +${quantityLabel(input.stockCorrections.reduce((sum, item) => sum + item.quantity, 0))}`]
      : []),
    ...(input.moneyChecks?.length
      ? [`🔎 Стоит проверить: ${input.moneyChecks.length}`]
      : []),
  ].join('\n');
}

/** Caption of the write-offs image: the loss, what of it was charged to employees, and the units corrected. */
export function formatRussianStockAdjustmentsCaption(input: DailyFinanceReportInput): string {
  const writeOffs = input.stockWriteOffs ?? [];
  const corrections = input.stockCorrections ?? [];
  return [
    '🗑 Списания и корректировки бара',
    `Рабочий день: ${input.businessDateLabel}`,
    ...(writeOffs.length
      ? [
          `Списано: ${quantityLabel(writeOffs.reduce((sum, item) => sum + item.quantity, 0))}, убыток ${money(writeOffs.reduce((sum, item) => sum + item.cost, 0))}`,
          ...shortageChargesLine(input.stockShortageCharges),
        ]
      : []),
    ...(corrections.length
      ? [`Корректировки: +${quantityLabel(corrections.reduce((sum, item) => sum + item.quantity, 0))} (больше ожидаемого)`]
      : []),
  ].join('\n');
}
