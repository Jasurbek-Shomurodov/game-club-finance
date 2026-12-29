import type { SupabaseClient } from '@supabase/supabase-js';
import type { CollectionBalances } from '@/lib/calculations/collectedMoney';
import { moneySourceHoldingsOf, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import { fetchExpenseMethodBalances, type ExpenseMethodBalances } from '@/lib/supabase/expenseBalances';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { fetchReserveHoldings, type ReserveHoldings } from '@/lib/supabase/ownerReserve';

/**
 * What every "Paid from" source holds on a date (docs/plans/salary-balance-clarity.md):
 * one place that names the reads behind the expense form's, the salary record
 * form's and Owner Profit's balances (`useMoneySourceHoldings`), and what each
 * source can pay from them (`moneySourceHoldingsOf`, `moneySourceHeld`), so the
 * three never disagree.
 */

export interface MoneySourceAccess {
  /** The reserve is read for owners only (136, 155); anyone else gets null. */
  isOwner: boolean;
}

/** Game Club money left per method for the date's month, every dollar held and the dollar rates (125, 184). */
export function loadMoneySourceMethodBalances(db: SupabaseClient, clubId: string, date: string): Promise<ExpenseMethodBalances | null> {
  return fetchExpenseMethodBalances(db, clubId, date);
}

/** What the till and collected money can give per line from the date on, the bar's included (169, 201). */
export function loadMoneySourceCollected(db: SupabaseClient, clubId: string, date: string): Promise<CollectionBalances | null> {
  return fetchCollectionBalances(db, clubId, date);
}

/** What the reserve holds now (it is not the day's money); null for anyone but an owner. */
export async function loadMoneySourceReserve(db: SupabaseClient, clubId: string, { isOwner }: MoneySourceAccess): Promise<ReserveHoldings | null> {
  return isOwner ? fetchReserveHoldings(db, clubId) : null;
}

export interface ClubMoneySourceHoldings {
  methodBalances: ExpenseMethodBalances | null;
  collected: CollectionBalances | null;
  reserve: ReserveHoldings | null;
  /** The three together, for `moneySourceHeld`. */
  holdings: MoneySourceHoldings;
}

/** Every "Paid from" source's holdings for a payment dated `date`: the three reads together. */
export async function loadMoneySourceHoldings(
  db: SupabaseClient,
  clubId: string,
  date: string,
  access: MoneySourceAccess,
): Promise<ClubMoneySourceHoldings> {
  const [methodBalances, collected, reserve] = await Promise.all([
    loadMoneySourceMethodBalances(db, clubId, date),
    loadMoneySourceCollected(db, clubId, date),
    loadMoneySourceReserve(db, clubId, access),
  ]);
  return { methodBalances, collected, reserve, holdings: moneySourceHoldingsOf(date, { methodBalances, collected, reserve }) };
}
