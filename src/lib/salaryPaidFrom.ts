import { expenseMoneySource, type ExpenseMoneySource } from '@/lib/calculations/expenseMoneySource';
import type { EntryPaymentMethod } from '@/types';

/**
 * Where a salary payment, advance or loan takes its money from: the sources of
 * the expense form's "Paid from" (Game Club or Bar money, the collected money
 * of either, or the reserve), migration 212.
 */
export type SalaryPaymentSource = ExpenseMoneySource;
/** Sent as `paidFrom` to /api/salaries when the till does not pay. */
export type SalaryPaidFrom = 'reserve' | 'collected';

/** In the expense form's order. */
export const SALARY_PAYMENT_SOURCES: readonly SalaryPaymentSource[] = ['game_club', 'collected', 'bar', 'collected_bar', 'reserve'];

/** The reserve has no payment methods: its sums are stored as Game Club cash, as /api/expenses stores them (155). */
export const RESERVE_SUMS_METHOD = 'cash' satisfies EntryPaymentMethod;

export const isSalaryPaymentSource = (value: unknown): value is SalaryPaymentSource => (
  typeof value === 'string' && (SALARY_PAYMENT_SOURCES as readonly string[]).includes(value)
);

export interface SalaryPaymentSourceOptions {
  isOwner: boolean;
  /** Owners, and members with the `collection` feature (169). */
  canPayFromCollected: boolean;
  /** What collected bar money holds on the payment's day (201); null while unknown. */
  collectedBarHeld: number | null;
  /** The source chosen now, kept offered so the select never loses it. */
  current: SalaryPaymentSource;
  /** The club's enabled payment methods: the reserve's sums are saved as cash, so it needs cash (153). */
  enabledMethods: readonly EntryPaymentMethod[];
}

/**
 * The sources the record form offers, the expense form's for a salary
 * expense: collected money only to whoever may collect (collected bar money
 * while it holds something on the day, or once chosen), and the reserve only
 * to owners, since only its sums can pay a salary.
 */
export function salaryPaymentSources({ isOwner, canPayFromCollected, collectedBarHeld, current, enabledMethods }: SalaryPaymentSourceOptions): SalaryPaymentSource[] {
  return SALARY_PAYMENT_SOURCES.filter((source) => {
    if ((source === 'collected' || source === 'collected_bar') && !canPayFromCollected) return false;
    if (source === 'collected_bar') return current === source || (collectedBarHeld ?? 0) > 0;
    if (source === 'reserve') return isOwner && enabledMethods.includes(RESERVE_SUMS_METHOD);
    return true;
  });
}

/** The methods a source offers: none for the reserve (its sums), cash for collected bar money (201), else the club's. */
export function salaryPaymentMethods(source: SalaryPaymentSource, enabled: readonly EntryPaymentMethod[]): EntryPaymentMethod[] {
  if (source === 'reserve') return [];
  if (source === 'collected_bar') return ['cash'];
  return [...enabled];
}

/**
 * The record form after "Paid from" changes: the method stays when the new
 * source offers it, else its first; and a new request id, so a retry of what
 * was sent from the old source is never answered as this one (212).
 */
export function withSalaryPaymentSource<T extends { id: string; payment_source: SalaryPaymentSource; payment_method: EntryPaymentMethod }>(
  form: T,
  source: SalaryPaymentSource,
  enabled: readonly EntryPaymentMethod[],
  newId: () => string,
): T {
  if (source === form.payment_source) return form;
  const methods = salaryPaymentMethods(source, enabled);
  const method = methods.length === 0 || methods.includes(form.payment_method) ? form.payment_method : methods[0];
  return { ...form, id: newId(), payment_source: source, payment_method: method };
}

/** What /api/salaries is sent for a source and method: the side the row lives on, its method, and `paidFrom` when the till does not pay. */
export function salaryPaymentRequest(source: SalaryPaymentSource, method: EntryPaymentMethod): {
  paymentSource: 'game_club' | 'bar';
  paymentMethod: EntryPaymentMethod;
  paidFrom?: SalaryPaidFrom;
} {
  if (source === 'reserve') return { paymentSource: 'game_club', paymentMethod: RESERVE_SUMS_METHOD, paidFrom: 'reserve' };
  if (source === 'collected_bar') return { paymentSource: 'bar', paymentMethod: 'cash', paidFrom: 'collected' };
  if (source === 'collected') return { paymentSource: 'game_club', paymentMethod: method, paidFrom: 'collected' };
  return { paymentSource: source, paymentMethod: method };
}

/** Where a recorded payment's money came from, read from its linked expense's marks (212). */
export function salaryEntryMoneySource(entry: {
  payment_source?: string | null;
  paid_from_reserve?: boolean | null;
  paid_from_collected?: boolean | null;
}): SalaryPaymentSource {
  return expenseMoneySource({
    paidFromReserve: entry.paid_from_reserve,
    // A salary entry is never paid in dollars: its method says nothing about the source.
    paymentMethod: null,
    paymentSource: entry.payment_source === 'bar' ? 'bar' : 'game_club',
    paidFromCollected: entry.paid_from_collected === true,
  });
}
