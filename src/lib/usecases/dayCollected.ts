import { gameClubExpensePaymentBucket } from '@/lib/calculations/dashboardMetrics';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import { fetchMoneyReportRows, type MoneyReportRows, type PeriodLedgerDb } from '@/lib/repositories/periodLedgers';
import { buildPeriodMoneyReport } from '@/lib/calculations/moneyReportView';

/**
 * The money of one closed business day, for the club group's
 * "✅ День собран" notice: the figures Reports shows on that day's header
 * (REP-R90), so the notice and Reports always agree (owner's ask, 19 Dec
 * 2026: the notice listed what came in per method while Reports and the
 * "Собрано" line show what is left after the till paid the day's expenses).
 * It reads the day as Reports does (`fetchMoneyReportRows`, the same options)
 * and counts it with `buildPeriodMoneyReport`; the service role cannot use the
 * snapshot RPC (it needs `auth.uid()`), so it reads the tables.
 */

export type DayMoneyMethod = 'cash' | 'terminal' | 'card' | 'playstation';

const METHOD_ORDER: readonly DayMoneyMethod[] = ['cash', 'terminal', 'card', 'playstation'];

export interface DayMoneyLine {
  method: DayMoneyMethod;
  amount: number;
}

export interface CollectedDayMoney {
  /** Money in that day ("Поступило"): the takings plus debt payments received. */
  received: number;
  /** Expenses Game Club money paid that day ("Расходы"). */
  gameClubExpenses: number;
  /** Principal of the debts written that day ("В долг"): income, no money in. */
  debtsWritten: number;
  /** The day total ("Итог дня"): what came in less what the till paid. */
  total: number;
  /** Each method's money left for the day, as Reports' day header shows it, cash, terminal, card, PlayStation; 0 left out. */
  methods: DayMoneyLine[];
  /** The day's QR payments, already in the method that holds them; absent on a day without the QR field. */
  qr?: number;
  /** Bar sales of the day's closing stock: a separate business, never added to the club. */
  barSales: number;
  /** Stock bought for the bar that day at cost. */
  barPurchases: number;
  /** Expenses bar money paid that day. */
  barExpenses: number;
  /** What went into the bar till that day ("В кассу бара за день"). */
  barLeft: number;
  /** Debt payments received that day (inside `received`), shown on their own line. */
  debtPaymentsTotal: number;
  /** The debt payments by the method they came in, only methods that received any. */
  debtPayments: DayMoneyLine[];
}

type ReportDay = MoneyReport['days'][number];

/** The day's figures from Reports' day and that day's debt payments. */
export function summarizeCollectedDay(day: ReportDay | undefined, debtPaymentRows: MoneyReportRows['debtPayments']): CollectedDayMoney {
  const left: Record<DayMoneyMethod, number> = {
    cash: day?.cash ?? 0,
    terminal: day?.terminal ?? 0,
    card: day?.card ?? 0,
    playstation: day?.playstation ?? 0,
  };
  const methods = METHOD_ORDER.filter((method) => left[method] !== 0).map((method) => ({ method, amount: left[method] }));

  const paid: Record<DayMoneyMethod, number> = { cash: 0, terminal: 0, card: 0, playstation: 0 };
  for (const row of debtPaymentRows) paid[gameClubExpensePaymentBucket(row.payment_method)] += Number(row.amount ?? 0);
  const debtPayments = METHOD_ORDER.filter((method) => paid[method] !== 0).map((method) => ({ method, amount: paid[method] }));

  return {
    received: day?.received ?? 0,
    gameClubExpenses: day?.gameClubExpenses ?? 0,
    debtsWritten: day?.debtsWritten ?? 0,
    total: day?.total ?? 0,
    methods,
    ...(day?.qr === undefined ? {} : { qr: day.qr }),
    barSales: day?.barSales ?? 0,
    barPurchases: day?.barPurchases ?? 0,
    barExpenses: day?.barExpenses ?? 0,
    barLeft: day?.barLeft ?? 0,
    debtPaymentsTotal: debtPayments.reduce((total, line) => total + line.amount, 0),
    debtPayments,
  };
}

/** Reads and counts one business day of the club as Reports does. Throws when a ledger cannot be read. */
export async function loadCollectedDayMoney(db: PeriodLedgerDb, clubId: string, date: string): Promise<CollectedDayMoney> {
  const range = { from: date, to: date };
  const ledgers = await fetchMoneyReportRows(db, clubId, range, {
    dollarAmounts: true, collectedPaid: true, debtsWritten: true, snapshot: false,
  });
  const day = buildPeriodMoneyReport(ledgers).days.find((item) => item.date === date);
  return summarizeCollectedDay(day, ledgers.debtPayments.filter((row) => row.date === date));
}
