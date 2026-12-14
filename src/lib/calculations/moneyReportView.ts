import type { StockPurchaseCostRow } from './barMoney';
import type { CollectedMoneyMove } from './collectedMoney';
import type { ExpenseRow } from './dashboardMetrics';
import type { MoneyExchangeRow } from './moneyExchanges';
import {
  buildMoneyReport,
  collectedPaidBarPurchases,
  type MoneyReport,
  type MoneyReportBarSalesRow,
  type MoneyReportCashRow,
  type MoneyReportDebtPaymentRow,
  type MoneyReportDebtRow,
} from './moneyReport';
import type { ReserveMove } from './reserveMoves';

/**
 * Every ledger a period's money report is built from, as the period-ledger
 * repository (`src/lib/repositories/periodLedgers.ts`) reads them.
 */
export interface MoneyReportLedgers {
  cash: MoneyReportCashRow[];
  expenses: ExpenseRow[];
  debtPayments: MoneyReportDebtPaymentRow[];
  /** The debts written in the period: each day's "On debt" and income (D8); empty when they were not read. */
  debts: MoneyReportDebtRow[];
  barSales: MoneyReportBarSalesRow[];
  stockPurchases: StockPurchaseCostRow[];
  exchanges: MoneyExchangeRow[];
  /** Money moved into or out of the owner reserve (156): kept out of money left. */
  reserveMoves: ReserveMove[];
  /** Collected money's moves (169); empty when they were not read. */
  collectedMoves: CollectedMoneyMove[];
}

export const EMPTY_MONEY_REPORT_LEDGERS: MoneyReportLedgers = {
  cash: [],
  expenses: [],
  debtPayments: [],
  debts: [],
  barSales: [],
  stockPurchases: [],
  exchanges: [],
  reserveMoves: [],
  collectedMoves: [],
};

/**
 * A period's whole money report (no category filter), as Reports shows it and
 * the assistant reads it: the stock collected bar money paid never left the
 * bar till, so a day's "Bar left" leaves it out. Without collected moves this
 * is `buildMoneyReport` of the same rows.
 */
export function buildPeriodMoneyReport(ledgers: MoneyReportLedgers): MoneyReport {
  return buildMoneyReport(
    ledgers.cash,
    ledgers.expenses,
    ledgers.debtPayments,
    ledgers.barSales,
    ledgers.stockPurchases,
    ledgers.exchanges,
    ledgers.reserveMoves,
    collectedPaidBarPurchases(ledgers.collectedMoves, ledgers.expenses),
    ledgers.debts,
  );
}

/** The report of no rows: what a page shows before its first load, after a failed one, or for a superseded request. */
export const EMPTY_PERIOD_MONEY_REPORT: MoneyReport = buildPeriodMoneyReport(EMPTY_MONEY_REPORT_LEDGERS);
