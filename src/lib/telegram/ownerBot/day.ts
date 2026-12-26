import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarSummary, type BarSalesRow } from '../../calculations/barSummary';
import {
  calculateGameClubDayByPaymentMethod,
  type DailyCashRow,
  type DebtPaymentValueRow,
  type ExpenseRow,
} from '../../calculations/dashboardMetrics';
import type { MoneyExchangeRow } from '../../calculations/moneyExchanges';
import { loadOwnerBotDayRows } from '@/lib/usecases/ownerBot';
import type { EntryPaymentMethod } from '@/types';
import { sumQrIncome } from '../../calculations/qrMoney';
import { selectDayPaymentMethods } from '../dailyFinanceReport';
import { getClubBusinessDayStartHour, previousClubBusinessDateIso } from '../sendDailyFinanceReport';
import type { OwnerBotClub } from './accounts';
import type { OwnerBotDay } from './texts';

export interface OwnerBotDayRows {
  clubName: string;
  businessDate: string;
  enabledPaymentMethods: readonly EntryPaymentMethod[];
  cashRows: DailyCashRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  stockRows: BarSalesRow[];
  /** The day's money exchanges (D2); omitted means none. */
  exchangeRows?: MoneyExchangeRow[];
}

/**
 * One club's day as the daily report's "Оплаты за день" section and bar sales
 * count it: the same functions, so the bot and the report always agree, and
 * each method's day is Reports' day (`calculateGameClubDayByPaymentMethod`
 * with the day's exchanges, decision D2).
 */
export function summarizeOwnerBotDay(rows: OwnerBotDayRows): OwnerBotDay {
  return {
    clubName: rows.clubName,
    businessDate: rows.businessDate,
    methods: selectDayPaymentMethods(
      calculateGameClubDayByPaymentMethod(rows.businessDate, rows.cashRows, rows.expenseRows, rows.debtPaymentRows, rows.exchangeRows ?? []),
      rows.enabledPaymentMethods,
      sumQrIncome(rows.cashRows.filter(({ date }) => date === rows.businessDate)) ?? undefined,
    ),
    barSales: buildBarSummary({ stockRows: rows.stockRows, shortageSalaryRows: [] }).sales,
  };
}

/**
 * The club's most recently closed business day, the one the 08:00 report
 * covers (previousClubBusinessDateIso with the club's start hour), read for
 * that club only.
 */
export async function fetchOwnerBotDay(supabase: SupabaseClient, club: OwnerBotClub, now: Date): Promise<OwnerBotDay> {
  const startHour = await getClubBusinessDayStartHour(supabase, club.id);
  return fetchOwnerBotDayOn(supabase, club, previousClubBusinessDateIso(now, startHour));
}

/**
 * One given business day of the club, as fetchOwnerBotDay counts it: a
 * button press redraws the day its message was for, not today's.
 */
export async function fetchOwnerBotDayOn(supabase: SupabaseClient, club: OwnerBotClub, businessDate: string): Promise<OwnerBotDay> {
  // The day's reads, through the repositories (src/lib/usecases/ownerBot.ts).
  const rows = await loadOwnerBotDayRows(supabase, club.id, businessDate);
  return summarizeOwnerBotDay({
    clubName: club.name,
    businessDate,
    enabledPaymentMethods: rows.enabledPaymentMethods,
    cashRows: rows.cashRows,
    expenseRows: rows.expenseRows,
    debtPaymentRows: rows.debtPaymentRows,
    stockRows: rows.stockRows,
    exchangeRows: rows.exchangeRows,
  });
}
