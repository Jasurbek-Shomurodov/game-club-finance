import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinancialReportInput, FinancialReportStockRow, FinancialReportExpenseRow } from '@/lib/calculations/dailyReport';
import { fetchFinanceReportSnapshot } from './financeReportSnapshot';
import { isMissingDatabaseColumn } from './errors';
import { fetchAllRows } from './pagination';
import { fetchShortageSalaryRows } from './shortageCharges';
import { sumDebtIncome } from '@/lib/calculations/clubMoney';
import { fetchDebtAmountsOn } from '@/lib/repositories/debts';

export type DailyCashSummary = Omit<FinancialReportInput, 'manualIncome'>;
export const emptyDailyCashSummary: DailyCashSummary = { stockRows: [], expenseRows: [], purchaseRows: [], debtIncome: 0, shortageSalaryRows: [] };

/**
 * Only request full profit inputs when the member can read all finance ledgers
 * (`canReadFinancialTotals`). `snapshot` says whether the member may call
 * `get_finance_report_snapshot` (dashboard or reports,
 * `canReadFinanceReportSnapshot`); a member with Owner Profit alone, whom the
 * function refuses, reads the same inputs from the ledgers instead.
 */
export async function loadDailyCashSummary(
  db: SupabaseClient,
  clubId: string,
  date: string,
  includeProfit: boolean,
  { snapshot = true }: { snapshot?: boolean } = {},
): Promise<DailyCashSummary> {
  // One call for the three profit inputs. Members without them need only the
  // bar totals, which the single stock read below already is.
  // Shortages repaid from salary that day: each side's profit (shortage-charge-bar-cost-credit.md).
  const repaid = includeProfit ? fetchShortageSalaryRows(db, clubId, date, date) : Promise.resolve([]);
  if (includeProfit && snapshot) {
    const [snapshot, shortageSalaryRows] = await Promise.all([
      fetchFinanceReportSnapshot(db, clubId, date, date, ['stock_totals', 'expenses', 'debts']),
      repaid,
    ]);
    if (snapshot.error) throw new Error(snapshot.error.message);
    if (snapshot.data) {
      return {
        stockRows: snapshot.data.stockTotalRows,
        expenseRows: snapshot.data.expenseRows,
        purchaseRows: [],
        debtIncome: sumDebtIncome(snapshot.data.debtRows),
        shortageSalaryRows,
      };
    }
    // Compatibility path while migration 049 is being deployed: the table reads below.
  }
  const [stock, expenses, debts, shortageSalaryRows] = await Promise.all([
    fetchDayStockTotals(db, clubId, date),
    includeProfit ? fetchAllRows<FinancialReportExpenseRow>(() => db.from('expenses')
      .select('amount,payment_source').eq('club_id', clubId).eq('date', date).order('id')) : null,
    includeProfit ? fetchDebtAmountsOn(db, clubId, date) : null,
    repaid,
  ]);
  const error = [stock.error, expenses?.error, debts?.error].find(Boolean);
  if (error) throw new Error(error.message);
  return {
    stockRows: stock.data ?? [], expenseRows: expenses?.data ?? [], purchaseRows: [],
    debtIncome: sumDebtIncome(debts?.data ?? []),
    shortageSalaryRows,
  };
}

/** The day's stock amounts with their charge credit (228); a database before it has none to read. */
async function fetchDayStockTotals(db: SupabaseClient, clubId: string, date: string) {
  const withCredit = await fetchAllRows<FinancialReportStockRow>(() => db.from('daily_stock_counts')
    .select('bar_income,bar_cost,charge_credit').eq('club_id', clubId).eq('date', date).order('id'));
  if (!isMissingDatabaseColumn(withCredit.error, 'charge_credit')) return withCredit;
  return fetchAllRows<FinancialReportStockRow>(() => db.from('daily_stock_counts')
    .select('bar_income,bar_cost').eq('club_id', clubId).eq('date', date).order('id'));
}
