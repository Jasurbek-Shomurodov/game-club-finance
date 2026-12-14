import { expenseMoneySource, type ExpenseMoneySource } from '@/lib/calculations/expenseMoneySource';
import {
  moneySourceHeld,
  suggestedMoneySource,
  type MoneySourceChoice,
  type MoneySourceHoldings,
  type MoneySourceSuggestion,
} from '@/lib/calculations/moneySourceHeld';
import { formatCurrencyInput, parseCurrencyInput } from '@/lib/formatters';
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

/**
 * The record form after the source and method are chosen together (the
 * suggestion of SAL-R79, or its switch button): through
 * `withSalaryPaymentSource`, so a new source gets a new request id (212), then
 * the method when the source offers it.
 */
export function withSalaryPaymentChoice<T extends { id: string; payment_source: SalaryPaymentSource; payment_method: EntryPaymentMethod }>(
  form: T,
  { source, method }: MoneySourceChoice<EntryPaymentMethod>,
  enabled: readonly EntryPaymentMethod[],
  newId: () => string,
): T {
  const moved = withSalaryPaymentSource(form, source, enabled, newId);
  return moved.payment_method === method || !salaryPaymentMethods(source, enabled).includes(method)
    ? moved
    : { ...moved, payment_method: method };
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

/**
 * What the chosen source holds in the method the payment is sent with
 * (`salaryPaymentRequest`: the reserve's sums, collected bar money's cash),
 * as the expense form reads it (`moneySourceHeld`), plus the bar till's cash
 * for Bar money. Null when unknown or not limited.
 */
export function salaryPaymentHeld(source: SalaryPaymentSource, method: EntryPaymentMethod, holdings: MoneySourceHoldings): number | null {
  return moneySourceHeld(source, salaryPaymentRequest(source, method).paymentMethod, holdings, { barTill: true });
}

/**
 * Where the record form's money is when the chosen source and method hold
 * nothing (SAL-R79): the expense form's rule (`suggestedMoneySource`) over the
 * sources this member is offered, read as the record form reads them
 * (`salaryPaymentHeld`). Null when nothing needs saying.
 */
export function salaryPaymentSuggestion({ sources, source, method, enabledMethods, holdings }: {
  sources: readonly SalaryPaymentSource[];
  source: SalaryPaymentSource;
  method: EntryPaymentMethod;
  enabledMethods: readonly EntryPaymentMethod[];
  holdings: MoneySourceHoldings;
}): MoneySourceSuggestion<EntryPaymentMethod> | null {
  return suggestedMoneySource<EntryPaymentMethod>({
    offered: sources,
    current: { source, method },
    methodsOf: (candidate) => salaryPaymentMethods(candidate, enabledMethods),
    heldOf: (candidate, candidateMethod) => salaryPaymentHeld(candidate, candidateMethod, holdings),
  });
}

/**
 * Whether the database refuses a payment above what its source holds, so the
 * form does not send it, as the expense form does: the Game Club till (146,
 * 169), collected money (169, 201) and the reserve (155). A Bar money payment
 * never checks the bar till in the database; the form caps the amount at it
 * anyway (SAL-R76, `capSalaryPaymentAmount`).
 */
export const salaryOverdrawRefused = (source: SalaryPaymentSource): boolean => source !== 'bar';

export interface SalaryPaymentLimit {
  /** What the chosen source and method hold; null when unknown or not limited. */
  available: number | null;
  /** The amount is above `available`. */
  over: boolean;
  /** Over, and the database would refuse it (`salaryOverdrawRefused`). */
  blocked: boolean;
}

/** The record form's check of a typed amount against what its source and method hold. */
export function salaryPaymentLimit(
  source: SalaryPaymentSource,
  method: EntryPaymentMethod,
  amount: number,
  holdings: MoneySourceHoldings,
): SalaryPaymentLimit {
  const available = salaryPaymentHeld(source, method, holdings);
  const over = available !== null && amount > 0 && amount > available;
  return { available, over, blocked: over && salaryOverdrawRefused(source) };
}

/**
 * A typed amount capped at what the chosen source and method hold (SAL-R76): above it, the field
 * takes the whole available amount instead (0 when nothing is left). Unchanged while nothing is known.
 */
export function capSalaryPaymentAmount(amount: string, available: number | null): string {
  if (available === null) return amount;
  const max = Math.max(0, Math.floor(available));
  return parseCurrencyInput(amount) > max ? formatCurrencyInput(max) || '0' : amount;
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
