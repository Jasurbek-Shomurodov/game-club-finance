import { wholeSumLimit } from '@/lib/withdrawalInput';
import type { ExpensePaymentMethod } from '@/types';
import { BAR_BALANCE_START, tillSpendableAmount, type CollectionBalances } from './collectedMoney';
import type { ExpenseMoneySource } from './expenseMoneySource';

/**
 * What a "Paid from" source can pay, read once for a form: the expense form's
 * and the salary record form's (212). Each figure is null while unknown or
 * before the migration that adds it, and then nothing is limited.
 */
export interface MoneySourceHoldings {
  /** The payment's day the figures are for; null when none was read. */
  date: string | null;
  /** Game Club money left per method for the month, and every dollar held (get_expense_method_balances, 125). */
  methodLeft: Readonly<Record<ExpensePaymentMethod, number>> | null;
  /** What the till and collected money hold per line on the day, the bar's included (get_collection_balances, 169, 201). */
  collected: CollectionBalances | null;
  /** The reserve's sums (owners only; 155). */
  reserveSums: number | null;
}

export const NO_MONEY_SOURCE_HOLDINGS: MoneySourceHoldings = { date: null, methodLeft: null, collected: null, reserveSums: null };

/**
 * The three reads behind `MoneySourceHoldings` as they come back
 * (`loadMoneySourceHoldings`): any of them null before its migration, and the
 * reserve null for anyone but an owner.
 */
export interface MoneySourceReads {
  methodBalances: { balances: Readonly<Record<ExpensePaymentMethod, number>> } | null;
  collected: CollectionBalances | null;
  reserve: { sums: number } | null;
}

/** What each source can pay on `date`, from the three reads. */
export function moneySourceHoldingsOf(date: string, { methodBalances, collected, reserve }: MoneySourceReads): MoneySourceHoldings {
  return { date, methodLeft: methodBalances?.balances ?? null, collected, reserveSums: reserve?.sums ?? null };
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
 * - collected bar money: its cash (201), less what the bar till is short by (255);
 * - collected money: the method's collected money (169), never dollars;
 * - Bar money: the bar till as shown ("In the bar till now", every stock
 *   purchase taken off on its own day, 225), whatever the method: the till is
 *   one pot (255). Not limited before `BAR_BALANCE_START`: the till does not
 *   count that day (230), and the database checks nothing on it;
 * - Game Club money: the month's money left, capped by what the till holds on
 *   that day and every later one (`tillSpendableAmount`).
 */
export function moneySourceHeld(
  source: ExpenseMoneySource,
  method: ExpensePaymentMethod,
  holdings: MoneySourceHoldings,
): number | null {
  if (source === 'reserve') return method === 'usd' ? holdings.methodLeft?.usd ?? null : wholeSums(holdings.reserveSums);
  if (source === 'collected_bar') return method === 'cash' ? wholeSums(holdings.collected?.bar.collectedSpendable ?? null) : null;
  if (source === 'collected') return method === 'usd' ? null : wholeSums(holdings.collected?.[method].collected ?? null);
  if (source === 'bar') return method === 'usd' || (holdings.date !== null && holdings.date < BAR_BALANCE_START) ? null : wholeSums(holdings.collected?.bar.shownTill ?? null);
  return wholeSums(tillSpendableAmount(holdings.methodLeft?.[method] ?? null, holdings.collected, method));
}

/**
 * The `expenses` message for a payment the bar till cannot make (255): the
 * day's closing stock first, since a sale is in the till once it is counted,
 * or, only for a member who may pay from it, collected bar money.
 */
export const barTillShortKey = (canPayFromCollected: boolean) => (
  canPayFromCollected ? 'barTillInsufficientCollected' as const : 'barTillInsufficient' as const
);

/**
 * The money a till's money becomes once it is collected (169, 201): closing a
 * day moves the Game Club till into collected money, and a collector takes the
 * bar's cash. The only other source a form moves to on its own.
 */
const COLLECTED_SOURCE_OF: Partial<Record<ExpenseMoneySource, ExpenseMoneySource>> = { game_club: 'collected', bar: 'collected_bar' };

/** A "Paid from" source and the method within it. */
export interface MoneySourceChoice<M extends string> {
  source: ExpenseMoneySource;
  method: M;
}

/** Where the money is when the chosen source and method hold nothing. */
export interface MoneySourceSuggestion<M extends string> extends MoneySourceChoice<M> {
  /** What it holds, in whole sums, above 0. */
  held: number;
  /**
   * False when it is collected money the member may not pay from (no
   * `collection` feature, 169): the form then only says the money has been
   * collected, names no amount and offers no switch.
   */
  offered: boolean;
}

export interface SuggestedMoneySourceInput<M extends string> {
  /** The sources the form offers this member, in the form's order. */
  offered: readonly ExpenseMoneySource[];
  /** The source and method chosen now. */
  current: MoneySourceChoice<M>;
  /** The methods a source offers in the form. */
  methodsOf: (source: ExpenseMoneySource) => readonly M[];
  /** What a source holds in a method as the form shows it (`moneySourceHeld`); null when unknown or not limited. */
  heldOf: (source: ExpenseMoneySource, method: M) => number | null;
}

/**
 * Where a pay-out form should look when the chosen source and method hold
 * nothing: null while they hold something, while that is unknown or not
 * limited, for the reserve, and when nothing else holds anything. Otherwise
 * the first that holds more than 0 of:
 * 1. the same method in the collected money of the chosen till (Game Club
 *    money to Collected money, Bar money to Collected bar money: the same
 *    money before and after collecting);
 * 2. another method of the chosen source;
 * 3. another method of that collected money.
 * Never the reserve or the till of the other side. Collected money the member
 * may not pay from is returned only when nothing offered holds money, marked
 * `offered: false`.
 */
export function suggestedMoneySource<M extends string>({ offered, current, methodsOf, heldOf }: SuggestedMoneySourceInput<M>): MoneySourceSuggestion<M> | null {
  if (current.source === 'reserve') return null;
  const held = heldOf(current.source, current.method);
  if (held === null || held > 0) return null;
  const collected = COLLECTED_SOURCE_OF[current.source];
  const otherMethods = (source: ExpenseMoneySource) => methodsOf(source)
    .filter((method) => method !== current.method)
    .map((method) => ({ source, method }));
  const candidates: MoneySourceChoice<M>[] = [
    ...(collected && methodsOf(collected).includes(current.method) ? [{ source: collected, method: current.method }] : []),
    ...otherMethods(current.source),
    ...(collected ? otherMethods(collected) : []),
  ];
  let notOffered: MoneySourceSuggestion<M> | null = null;
  for (const candidate of candidates) {
    const candidateHeld = heldOf(candidate.source, candidate.method);
    if (candidateHeld === null || candidateHeld <= 0) continue;
    if (offered.includes(candidate.source)) return { ...candidate, held: candidateHeld, offered: true };
    notOffered ??= { ...candidate, held: candidateHeld, offered: false };
  }
  return notOffered;
}

export interface MoneySourceMoveState {
  /** The user picked the source or method themselves (or pressed the alert's switch). */
  touched: boolean;
  /** A save is on its way, or its balances are being read again. */
  busy: boolean;
  /** The form still carries a request id that was already sent: a retry must stay that request. */
  requestSent: boolean;
}

/**
 * Whether a pay-out form moves to the suggestion on its own (SAL-R79,
 * REP-R91): only an offered suggestion, and never once the user chose, while
 * a save or its re-read is under way, or while the form's request id was
 * already sent (a lost or refused save keeps its id so the retry is answered
 * as the same entry; moving the source would give it a new one). Otherwise
 * the form only shows the alert.
 */
export function autoMoneySourceMove<M extends string>(
  suggestion: Pick<MoneySourceSuggestion<M>, 'source' | 'method' | 'offered'> | null,
  { touched, busy, requestSent }: MoneySourceMoveState,
): MoneySourceChoice<M> | null {
  if (!suggestion?.offered || touched || busy || requestSent) return null;
  return { source: suggestion.source, method: suggestion.method };
}
