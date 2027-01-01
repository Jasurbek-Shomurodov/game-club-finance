import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import type { ShortageSalaryRow } from '@/lib/calculations/shortageCharges';
import { formatCurrency, formatDateOnly, formatDateShort, formatDollars } from '../formatters';
import { terminalPhotoCaption } from '../terminalField';
import { calculateGameClubMoneyLeftByPaymentMethod, sumGameClubRows } from '../calculations/dashboardMetrics';
import type {
  DailyCashRow,
  ExpenseRow,
  InventorySnapshotRow,
  StockCountRow,
  StockPurchaseCostRow,
  ProductValueRow,
} from '../calculations/dashboardMetrics';
import { STOCK_CORRECTION_REASON_PATTERN, STOCK_WRITE_OFF_REASON_PATTERN, stockWriteOffQuantity } from '../calculations/stock';
import type { AnalysisLedgers } from '../calculations/financialAnalysis';
import type { MoneyExchangeRow } from '../calculations/moneyExchanges';
import type { MoneyLeftByPaymentMethod, PaymentMethodDayFlow } from '../calculations/dashboardMetrics';
import { QR_MONEY_METHOD, splitQrFlow, sumQrIncome, type ShownMethod } from '../calculations/qrMoney';
import type { EntryPaymentMethod, ProductUnit } from '@/types';
import type { DrillSankey } from '../calculations/sankeyDrill';
import { buildMonthForecast, type ForecastDayRow, type SideForecast } from '../calculations/analysisSeries';
import { RUSSIAN_EXPENSE_CATEGORY_LABELS } from './expenseCategoryLabels';
import type { LowStockProduct, LowStockProductInput } from '../calculations/stock';
import { sortMoneyChecks, type MoneyCheck, type MoneyCheckKind } from '../calculations/moneyChecks';
import type { CollectedMoneyMove, MoneyWhereabouts } from '../calculations/collectedMoney';
import type { UncollectedDay } from '../calculations/uncollectedDays';
import { roundMoney, roundMoneyFields } from '../calculations/roundMoney';
import { measuredIn } from '../calculations/units';
import { TELEGRAM_CAPTION_MAX_LENGTH, units, unitTotals } from './messageParts';
import { captionWithOnlinePayments, onlinePaymentsLines, type ReportOnlinePayments } from './onlinePaymentsLines';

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
  /** The day's QR payments, part of `computerIncome`; absent on a day without the QR field. */
  qrIncome?: number;
  /** The day's QR payments could not be counted at its save: every figure of it is without them. */
  qrUncounted?: true;
  /** The report date, when no report of its card terminal was approved (265): every figure of the day is without Terminal. */
  terminalMissingDate?: string;
  barSales: number;
  /** The day's saved bar cost: already less what shortages charged to staff took off it (228). */
  barCost: number;
  /**
   * What the report date's bar shortages charged to staff took off bar cost
   * (the day's stock rows' `charge_credit`, migration 228). Absent or 0: no line.
   */
  barChargedToStaff?: number;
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
  /** Month-to-date `charge_credit`: what shortages charged to staff took off bar cost (228). Absent or 0: no line. */
  monthBarChargedToStaff?: number;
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
   * PlayStation only when it had money, and QR apart from the method that holds
   * its money (`selectReportDayMethods`). Absent or empty means no section.
   */
  dayByMethod?: DailyFinanceDayLine[];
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
  /** The day's online payments as the bots announced them; no figure uses them (onlinePaymentsLines.ts). Absent when they could not be read. */
  onlinePayments?: ReportOnlinePayments;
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
  /** The part of `moneyIn` that is QR payments, on the method that holds them; absent without the QR field. */
  qr?: number;
}

/** Display order of the methods, the same as the month's money section. */
export const DAY_METHOD_ORDER: readonly DailyFinanceDayMethodKey[] = ['cash', 'terminal', 'card', 'playstation'];

export const DAY_METHOD_LABELS: Record<DailyFinanceDayMethodKey, string> = {
  cash: 'Наличные',
  terminal: 'Терминал',
  card: 'Карта',
  playstation: 'PlayStation',
};

/** A line of the report's "Оплаты за день": a method, or the QR payments beside the one that holds them. */
export interface DailyFinanceDayLine extends PaymentMethodDayFlow {
  method: ShownMethod;
  /** Terminal of a day without an approved report: it counts as 0, and the line says that there is no report. */
  missing?: true;
}

const DAY_LINE_LABELS: Record<ShownMethod, string> = { ...DAY_METHOD_LABELS, qr: 'QR-код' };

/** A method's name, with QR beside it where its money includes the QR payments. */
export const methodLabelWithQr = (label: string, hasQr: boolean) => (hasQr ? `${label} и QR` : label);

const movedMoney = (flow: PaymentMethodDayFlow) => flow.moneyIn !== 0 || flow.moneyOut !== 0 || (flow.exchanged ?? 0) !== 0;

/** Enabled methods (PlayStation is never a setting, so only when it moved money) and any other with money that day, so nothing is hidden. */
const isDayMethodShown = (method: DailyFinanceDayMethodKey, flow: PaymentMethodDayFlow, enabled: readonly EntryPaymentMethod[]) => (
  movedMoney(flow) || (method !== 'playstation' && enabled.includes(method))
);

/**
 * The methods of a day with QR money in the one that holds it, as the owner
 * bot collects and moves it. Empty when no method moved money.
 */
export function selectDayPaymentMethods(
  flows: Record<DailyFinanceDayMethodKey, PaymentMethodDayFlow>,
  enabled: readonly EntryPaymentMethod[],
  qrIncome?: number,
): DailyFinanceDayMethod[] {
  if (!DAY_METHOD_ORDER.some((method) => movedMoney(flows[method]))) return [];
  return DAY_METHOD_ORDER
    .filter((method) => isDayMethodShown(method, flows[method], enabled))
    .map((method) => ({ method, ...flows[method], ...(method === QR_MONEY_METHOD && qrIncome !== undefined ? { qr: qrIncome } : {}) }));
}

/**
 * The same day as the report's day section lists it: on a day with a QR amount,
 * 0 too, QR has its own line right after the method that holds its money, which
 * is without it (and is left out when the club does not use it and it had nothing else).
 * A Terminal without an approved report (265) is always listed, and marked.
 */
export function selectReportDayMethods(
  flows: Record<DailyFinanceDayMethodKey, PaymentMethodDayFlow>,
  enabled: readonly EntryPaymentMethod[],
  qrIncome?: number,
  isTerminalMissing = false,
): DailyFinanceDayLine[] {
  if (!DAY_METHOD_ORDER.some((method) => movedMoney(flows[method]))) return [];
  return DAY_METHOD_ORDER.flatMap((method): DailyFinanceDayLine[] => {
    const split = method === QR_MONEY_METHOD && qrIncome !== undefined ? splitQrFlow(flows[method], qrIncome) : null;
    const own = split?.own ?? flows[method];
    return [
      ...(method === 'terminal' && isTerminalMissing ? [{ method, ...own, missing: true as const }]
        : isDayMethodShown(method, own, enabled) ? [{ method, ...own }] : []),
      ...(split ? [{ method: 'qr' as const, ...split.qr }] : []),
    ];
  });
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
  /** The month has QR payments, in the method that holds them; absent: none of its days has the QR field. */
  hasQr?: true;
  /** `investments` expenses this month. */
  invested: DailyFinanceBySource;
  /** Money put into the owner reserve this month, money returned from it, and the net. */
  reserve: { deposited: number; returned: number; net: number };
  /** Owner withdrawals of this month's profit; absent when they could not be read. */
  withdrawn?: DailyFinanceBySource;
  /** What the owner took from the reserve this month (218): no month's profit, so never in `withdrawn`. */
  fromReserve?: number;
  /**
   * The month's salaries as the Salaries page counts them (`loadSalaryMonthPayments`'
   * `paid`, decision D1): payments and advances, no loans, plus debt repaid from
   * salary. Absent when the salary ledger could not be read.
   */
  salaries?: number;
  /** Lent to employees this month (`loans`, D1): cash out, but not salary. Absent with `salaries`. */
  loans?: number;
  /**
   * The month's shortage charges repaid from salary, both sides (228): a
   * salary expense in profit with no cash. Absent or 0: no line.
   */
  salaryRepaidShortages?: number;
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
  /** What the quantity is counted in; absent means pieces (263). */
  unit?: ProductUnit;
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
  /** What the quantity is counted in; absent means pieces (263). */
  unit?: ProductUnit;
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
  products?: { name?: string | null; unit?: string | null } | { name?: string | null; unit?: string | null }[] | null;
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
  /**
   * Shortages repaid from salary from the previous month's start through the
   * report date: they lower each side's profit, never money. Absent: none.
   */
  shortageSalaryRows?: ShortageSalaryRow[];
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
  /** Those of them whose Terminal was filled after the closing (`lateTerminalDays`). */
  lateTerminalDates?: readonly string[];
  /**
   * The month's salaries and loans as the Salaries page counts them
   * (`loadSalaryMonthPayments`, decision D1); omitted when the salary ledger
   * could not be read (no salary lines).
   */
  salaryMonth?: { paid: number; loans: number };
  /**
   * The club's business date when the report is built; null or omitted when
   * unknown. With it the stock value follows the Dashboard's basis (D3): live
   * stock when the report date is in the running month and is the last closed
   * day (the day before this date); an earlier day is valued on its counts.
   */
  currentBusinessDate?: string | null;
  /**
   * The catalog's stock at its current cost, deactivated products with stock
   * too (`loadLiveStockValueProducts`): the last closed day's stock value (D3).
   * Omitted when it could not be read: the value then stays on the counts.
   */
  liveStockProducts?: readonly ProductValueRow[];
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
  const totals = rows.reduce((sums, row) => {
    if (row.payment_source === 'bar') sums.bar += Number(row.amount ?? 0);
    else sums.gameClub += Number(row.amount ?? 0);
    return sums;
  }, { gameClub: 0, bar: 0 });
  return roundMoneyFields(totals, ['gameClub', 'bar']);
}

/**
 * The month's money at a glance: what each Game Club method holds, and what
 * left the businesses on purpose (investments, the owner reserve, owner
 * withdrawals, salaries and loans). Every figure is month to date through the report day,
 * rounded to the tiyin at its end (`roundMoney`, D6). The salaries are the
 * Salaries page's (`salaryMonth`, read by `loadSalaryMonthPayments`, D1).
 */
export function summarizeMonthMoney(input: {
  month: string;
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DailyFinanceReportDebtPaymentRow[];
  exchangeRows?: MoneyExchangeRow[];
  reserveMoves?: readonly ReserveMove[];
  withdrawalRows?: DailyFinanceWithdrawalRow[];
  /** The month's paid salary and loans (D1); omitted when unreadable: no salary figures. */
  salaryMonth?: { paid: number; loans: number };
}): DailyFinanceMonthMoney {
  const moves = input.reserveMoves ?? [];
  const deposited = roundMoney(moves.reduce((sum, move) => (move.amount > 0 ? sum + move.amount : sum), 0));
  const returned = roundMoney(moves.reduce((sum, move) => (move.amount < 0 ? sum - move.amount : sum), 0));
  return {
    byMethod: roundMoneyFields(calculateGameClubMoneyLeftByPaymentMethod(
      input.cashRows,
      input.expenseRows,
      input.debtPaymentRows,
      input.exchangeRows ?? [],
      moves,
    ), ['cash', 'terminal', 'card', 'playstation']),
    ...(sumQrIncome(input.cashRows) === null ? {} : { hasQr: true as const }),
    invested: bySource(input.expenseRows.filter((row) => row.category === 'investments')),
    reserve: { deposited, returned, net: roundMoney(deposited - returned) },
    withdrawn: input.withdrawalRows === undefined
      ? undefined
      : bySource(input.withdrawalRows
        .filter((row) => row.period_month.slice(0, 7) === input.month && row.source !== 'reserve')
        .map((row) => ({ payment_source: row.source, amount: row.amount }))),
    // A reserve row's period_month is the month it was taken (218's check).
    fromReserve: roundMoney((input.withdrawalRows ?? [])
      .filter((row) => row.period_month.slice(0, 7) === input.month && row.source === 'reserve')
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)),
    ...(input.salaryMonth
      ? { salaries: roundMoney(input.salaryMonth.paid), loans: roundMoney(input.salaryMonth.loans) }
      : {}),
  };
}

function dayMethodLines(methods: DailyFinanceDayLine[] | undefined): string[] {
  if (!methods?.length) return [];
  return [
    '',
    '💳 Оплаты за день (клуб, без бара):',
    ...methods.map((item) => `  • ${DAY_LINE_LABELS[item.method]}: ${money(item.net)}${item.missing ? ', нет отчёта' : ''} (приход ${money(item.moneyIn)}, расход ${money(item.moneyOut)}${exchangePart(item.exchanged)})`),
  ];
}

/** ", обмен −360 000 UZS" (or "+50 000 UZS" for money exchanged into the method) when exchanges moved the method's money that day (D2), otherwise nothing. */
function exchangePart(exchanged: number | undefined): string {
  if (!exchanged) return '';
  return `, обмен ${exchanged > 0 ? '+' : ''}${money(exchanged)}`;
}

function monthMoneyLines(value: DailyFinanceMonthMoney | undefined): string[] {
  if (!value) return [];
  const methods = value.byMethod;
  return [
    '',
    '💵 Деньги клуба по способам оплаты (за месяц):',
    ...DAY_METHOD_ORDER
      .filter((method) => method !== 'playstation' || methods.playstation)
      .map((method) => `  • ${methodLabelWithQr(DAY_METHOD_LABELS[method], method === QR_MONEY_METHOD && Boolean(value.hasQr))}: ${money(methods[method])}`),
    `📈 Инвестировано за месяц: ${money(value.invested.gameClub + value.invested.bar)}`,
    `🏦 В резерв за месяц: ${money(value.reserve.net)} (внесено ${money(value.reserve.deposited)}, возвращено ${money(value.reserve.returned)})`,
    ...(value.withdrawn ? [`👤 Выведено владельцами: ${money(value.withdrawn.gameClub + value.withdrawn.bar)}`] : []),
    ...(value.fromReserve ? [`🏦 Из резерва владельцем: ${money(value.fromReserve)}`] : []),
    // The Salaries page's paid (D1); a loan is not salary, so it has its own line right under it.
    ...(value.salaries === undefined ? [] : [`👥 Зарплаты за месяц: ${money(value.salaries)}`]),
    // Part of the salaries kept back for bar shortages: no cash moved (228).
    ...(value.salaryRepaidShortages ? [salaryRepaidShortagesLine(value.salaryRepaidShortages)] : []),
    ...(value.loans ? [`🤝 Займы сотрудникам: ${money(value.loans)}`] : []),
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
        ...measuredIn((Array.isArray(row.products) ? row.products[0] : row.products)?.unit),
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
        ...measuredIn((Array.isArray(row.products) ? row.products[0] : row.products)?.unit),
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
  return [
    '',
    `➕ Корректировки остатка бара: +${unitTotals(items)} (больше ожидаемого)`,
    ...items.map((item) => `  • ${stockCorrectionItemLabel(item)}: +${units(item.quantity, item.unit)}, ${money(item.value)}`),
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
 * What of the day's charged money came off bar cost (228): the charge credit,
 * capped at the write-off cost, so it can be less than a charge at sale price.
 * "вычтено из себестоимости" when it is the whole charge, "из себестоимости
 * вычтено X UZS" when less, nothing when nothing came off (or before 228).
 */
export function chargeDeductionNote(charged: number, deducted: number | undefined): string | null {
  const credit = Math.round(Number(deducted ?? 0));
  if (credit <= 0) return null;
  return credit >= Math.round(charged) ? 'вычтено из себестоимости' : `из себестоимости вычтено ${money(credit)}`;
}

/**
 * `👤 На сотрудников: X UZS (<имена>)` with what of it came off bar cost
 * (`chargeDeductionNote`): the report date's shortages charged to employees,
 * shown with the write-offs; none when nothing was charged.
 */
export function shortageChargesLine(charges: DailyFinanceShortageCharges | undefined, deducted?: number): string[] {
  if (!charges?.names.length) return [];
  const note = chargeDeductionNote(charges.amount, deducted);
  return [`👤 На сотрудников: ${money(charges.amount)} (${charges.names.join(', ')})${note ? `, ${note}` : ''}`];
}

/** `👤 Возмещено сотрудниками: −X UZS` under bar cost: what charges took off it (228); none at 0. */
function chargedToStaffCostLines(amount: number | undefined): string[] {
  return amount ? [`👤 Возмещено сотрудниками: −${money(amount)}`] : [];
}

/** Under bar profit the same credit raised it: `+X UZS (снижена себестоимость)`; none at 0. */
function chargedToStaffProfitLines(amount: number | undefined): string[] {
  return amount ? [`👤 Возмещено сотрудниками: +${money(amount)} (снижена себестоимость)`] : [];
}

/** `↩️ Удержано из зарплаты за недостачи: X UZS (без наличных)` (228). */
export function salaryRepaidShortagesLine(amount: number): string {
  return `↩️ Удержано из зарплаты за недостачи: ${money(amount)} (без наличных)`;
}

function stockWriteOffLines(items: DailyFinanceStockWriteOff[] | undefined, charges: DailyFinanceShortageCharges | undefined, deducted: number | undefined): string[] {
  if (!items?.length) return [];
  const cost = items.reduce((sum, item) => sum + item.cost, 0);
  return [
    '',
    `🗑 Списания бара: ${unitTotals(items)}, убыток ${money(cost)}`,
    ...items.map((item) => `  • ${stockWriteOffItemLabel(item)}: ${units(item.quantity, item.unit)}, ${money(item.cost)}`),
    ...shortageChargesLine(charges, deducted),
  ];
}

function promoGiveawayLines(items: DailyFinancePromoGiveaway[] | undefined): string[] {
  if (!items?.length) return [];
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const cost = items.reduce((sum, item) => sum + item.cost, 0);
  return [
    '',
    `🎁 Бонусы по акциям: ${units(count)}, себестоимость ${money(cost)}`,
    ...items.map((item) => `  • ${item.productName}: ${units(item.quantity)}${item.promotionName ? ` — ${item.promotionName}` : ''}`),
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

export function summarizeExpenseCategories(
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
    : `${item.name}: ${units(item.currentStock, item.unit)} (порог ${quantity(item.threshold)})`;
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

/** The day's income is short: said in the text and in the caption, as nobody would look for it. */
const qrUncountedLine = (input: DailyFinanceReportInput) => (input.qrUncounted
  ? ['⚠️ QR-оплаты за день не посчитаны, доход без них. Откройте день в кассе и нажмите «Посчитать ещё раз»']
  : []);

/** The same of a day without an approved report of the card terminal, with what to send. */
const terminalMissingLine = ({ terminalMissingDate: date }: DailyFinanceReportInput) => (date
  ? [`⚠️ Терминал: 0, нет отчёта за день. Отправьте фото с подписью ${terminalPhotoCaption(date)}`]
  : []);

export function formatRussianDailyFinanceReport(input: DailyFinanceReportInput): string {
  return [
    '📊 Ежедневный финансовый отчёт',
    input.clubName,
    `Рабочий день: ${input.businessDateLabel}`,
    '',
    `🎮 Доход клуба: ${money(input.gameClubIncome)}`,
    `  • Компьютеры: ${money(input.computerIncome)} (${percent(input.computerIncome, input.gameClubIncome)})`,
    ...(input.qrIncome === undefined ? [] : [`  • из них QR-оплаты: ${money(input.qrIncome)}`]),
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
    ...chargedToStaffCostLines(input.barChargedToStaff),
    `💸 Расходы из денег бара: ${money(input.barExpenses)}`,
    ...categoryLines(input.barExpenseCategories),
    `🍫 Прибыль бара: ${money(input.barProfit)}`,
    `📦 Закупки склада: ${money(input.stockPurchases)}`,
    ...dayMethodLines(input.dayByMethod),
    ...qrUncountedLine(input),
    ...terminalMissingLine(input),
    ...onlinePaymentsLines(input.onlinePayments),
    '',
    `🗓 Доход клуба с начала месяца: ${money(input.monthToDateRevenue)}`,
    ...(input.monthGameClubProfit === undefined
      ? []
      : [`🎮 Прибыль клуба за месяц: ${money(input.monthGameClubProfit)}`]),
    ...(input.monthBarProfit === undefined
      ? []
      : [`🍫 Прибыль бара за месяц: ${money(input.monthBarProfit)}`, ...chargedToStaffProfitLines(input.monthBarChargedToStaff)]),
    `💰 Остаток денег клуба за месяц: ${money(input.gameClubMoneyLeft)}`,
    `📈 Средний дневной доход клуба за месяц: ${money(input.averageDailyGameClubIncome)}`,
    ...playstationMonthLines(input),
    ...(input.averageDailyBarSales === undefined
      ? []
      : [`🍫 Средние продажи бара в день: ${money(input.averageDailyBarSales)}${changeSuffix(input.averageDailyBarSalesChange)}`]),
    `🧾 Остаток бара за месяц: ${money(input.barMoneyLeft)}`,
    '',
    `📦 Стоимость склада: ${money(input.inventoryValue)}`,
    `🤝 Активные долги: ${money(input.activeDebts)}`,
    ...monthMoneyLines(input.monthMoney),
    ...promoGiveawayLines(input.promoGiveaways),
    ...stockWriteOffLines(input.stockWriteOffs, input.stockShortageCharges, input.barChargedToStaff),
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
 * this month, and flags the rest. `last` are lines the sender puts below it, so
 * the online payments leave room for them too.
 */
export function formatRussianDailyFinanceReportCaption(input: DailyFinanceReportInput, last: string[] = []): string {
  return captionWithOnlinePayments([...qrUncountedLine(input), ...terminalMissingLine(input), ...moneyWhereaboutsLines(input.moneyWhereabouts)], [
    ...uncollectedDayLines(input.uncollectedDays),
    ...(input.monthMoney
      ? [`📈 Инвестировано за месяц: ${money(input.monthMoney.invested.gameClub + input.monthMoney.invested.bar)}`]
      : []),
    ...(input.internetPaymentDueDate ? [internetPaymentLine(input.internetPaymentDueDate)] : []),
    ...(input.promoGiveaways?.length
      ? [`🎁 Бонусы по акциям: ${units(input.promoGiveaways.reduce((sum, item) => sum + item.quantity, 0))}`]
      : []),
    ...(input.stockWriteOffs?.length
      ? [`🗑 Списания бара: ${money(input.stockWriteOffs.reduce((sum, item) => sum + item.cost, 0))}`, ...shortageChargesLine(input.stockShortageCharges, input.barChargedToStaff)]
      : []),
    ...(input.stockCorrections?.length
      ? [`➕ Корректировки остатка: +${unitTotals(input.stockCorrections)}`]
      : []),
    ...(input.moneyChecks?.length
      ? [`🔎 Стоит проверить: ${input.moneyChecks.length}`]
      : []),
  ], input.onlinePayments, TELEGRAM_CAPTION_MAX_LENGTH, last);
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
          `Списано: ${unitTotals(writeOffs)}, убыток ${money(writeOffs.reduce((sum, item) => sum + item.cost, 0))}`,
          ...shortageChargesLine(input.stockShortageCharges, input.barChargedToStaff),
        ]
      : []),
    ...(corrections.length
      ? [`Корректировки: +${unitTotals(corrections)} (больше ожидаемого)`]
      : []),
  ].join('\n');
}
