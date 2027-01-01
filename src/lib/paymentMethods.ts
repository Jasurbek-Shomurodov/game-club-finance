import {
  PAYMENT_METHODS,
  type EntryPaymentMethod,
  type ExpensePaymentMethod,
  type ExpensePaymentSource,
} from '../types';

export function normalizePaymentMethods(value: unknown): EntryPaymentMethod[] {
  if (!Array.isArray(value)) return [...PAYMENT_METHODS];

  const requested = new Set(value);
  const methods = PAYMENT_METHODS.filter((method) => requested.has(method));

  return methods.length > 0 ? methods : [...PAYMENT_METHODS];
}

/** How an expense entered by hand may be paid: bar money is cash only (276); Game Club money by the club's enabled methods, plus PlayStation money and US dollars. */
export function expensePaymentMethods(
  enabled: readonly EntryPaymentMethod[],
  source: ExpensePaymentSource,
): ExpensePaymentMethod[] {
  return source === 'game_club' ? [...enabled, 'playstation', 'usd'] : enabled.filter((method) => method === 'cash');
}

/** The methods a member may spend: Terminal money is the owner's to spend (migration 262). An owner gets the same list back. */
export function spendablePaymentMethods<M extends string>(methods: readonly M[], isOwner: boolean): readonly M[] {
  return isOwner ? methods : methods.filter((method) => method !== 'terminal');
}

/** Migration 262: someone who is not an owner of the club tried to spend Terminal money. */
export function isTerminalOwnerOnlyError(error: { hint?: string | null } | null | undefined): boolean {
  return error?.hint === 'terminal_owner_only';
}

/** Migration 276: bar items were to be paid with Game Club money, or bar money by anything but cash. */
export function isBarMoneyOnlyError(error: { hint?: string | null } | null | undefined): boolean {
  return error?.hint === 'bar_money_only';
}

/** Expense amount in sums for dollars at a rate, as the 124 constraint stores it. */
export function dollarExpenseAmount(usdAmount: number, rate: number): number | null {
  if (!Number.isFinite(usdAmount) || !Number.isFinite(rate) || usdAmount <= 0 || rate <= 0) return null;
  const amount = Math.round(usdAmount * rate);
  return amount > 0 ? amount : null;
}

export function defaultPaymentMethod(methods: readonly EntryPaymentMethod[]): EntryPaymentMethod {
  return methods[0] ?? PAYMENT_METHODS[0];
}
