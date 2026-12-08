import { wholeSumLimit } from '@/lib/withdrawalInput';
import type { ExpensePaymentMethod } from '@/types';
import { tillSpendableAmount, type CollectionBalances } from './collectedMoney';
import type { ExpenseMoneySource } from './expenseMoneySource';

/**
 * What a "Paid from" source can pay, read once for a form: the expense form's
 * and the salary record form's (212). Each figure is null while unknown or
 * before the migration that adds it, and then nothing is limited.
 */
export interface MoneySourceHoldings {
  /** Game Club money left per method for the month, and every dollar held (get_expense_method_balances, 125). */
  methodLeft: Readonly<Record<ExpensePaymentMethod, number>> | null;
  /** What the till and collected money hold per line on the day, the bar's included (get_collection_balances, 169, 201). */
  collected: CollectionBalances | null;
  /** The reserve's sums (owners only; 155). */
  reserveSums: number | null;
}

export const NO_MONEY_SOURCE_HOLDINGS: MoneySourceHoldings = { methodLeft: null, collected: null, reserveSums: null };

export interface MoneySourceHeldOptions {
  /**
   * Show what the bar till holds in cash for Bar money. The expense form
   * leaves Bar money unlimited (a bar expense never checks the till); the
   * salary form shows it and only warns.
   */
  barTill?: boolean;
}

/**
 * A sums balance as a form offers it: whole sums, rounded down (bar money can
 * hold a fraction and an amount is whole). A balance below zero keeps its own
 * figure, so the form still shows how far short it is.
 */
export function wholeSums(value: number | null): number | null {
  return value === null || value <= 0 ? value : wholeSumLimit(value);
}

/**
 * What a source still holds in a method, or null when it is not limited:
 * - the reserve: its sums for any method but dollars, and every dollar held for `usd`;
 * - collected bar money: its cash (201);
 * - collected money: the method's collected money (169), never dollars;
 * - Bar money: the bar till's cash, only with `barTill`;
 * - Game Club money: the month's money left, capped by what the till holds on
 *   that day and every later one (`tillSpendableAmount`).
 */
export function moneySourceHeld(
  source: ExpenseMoneySource,
  method: ExpensePaymentMethod,
  holdings: MoneySourceHoldings,
  { barTill = false }: MoneySourceHeldOptions = {},
): number | null {
  if (source === 'reserve') return method === 'usd' ? holdings.methodLeft?.usd ?? null : wholeSums(holdings.reserveSums);
  if (source === 'collected_bar') return method === 'cash' ? wholeSums(holdings.collected?.bar.collected ?? null) : null;
  if (source === 'collected') return method === 'usd' ? null : wholeSums(holdings.collected?.[method].collected ?? null);
  if (source === 'bar') return barTill && method === 'cash' ? wholeSums(holdings.collected?.bar.till ?? null) : null;
  return wholeSums(tillSpendableAmount(holdings.methodLeft?.[method] ?? null, holdings.collected, method));
}
