import type { EntryPaymentMethod } from '@/types';
import type { CollectionBalances } from './collectedMoney';
import type { ExpenseMoneySource } from './expenseMoneySource';
import { moneySourceHeld, NO_MONEY_SOURCE_HOLDINGS, suggestedMoneySource } from './moneySourceHeld';

/**
 * Which bar money pays for a stock purchase (203, 255), read the way the
 * expense and salary forms read their "Paid from" sources (`moneySourceHeld`,
 * `suggestedMoneySource`), so the three forms never disagree.
 */

/** Where a purchase's money comes from: the bar till, or collected bar money (203). */
export type PurchasePaidFrom = 'till' | 'collected';

/** The purchase's day and what `get_collection_balances` answered for it. */
export interface PurchaseBarMoney {
  date: string;
  balances: CollectionBalances | null;
}

const SOURCE_OF = { till: 'bar', collected: 'collected_bar' } as const satisfies Record<PurchasePaidFrom, ExpenseMoneySource>;

/** What the chosen bar money can pay on the purchase's day, in whole sums; null while unknown (before 201), or for the till on a day it does not count (`moneySourceHeld`), and then nothing is limited. */
export function purchaseHeld(paidFrom: PurchasePaidFrom, { date, balances }: PurchaseBarMoney): number | null {
  return moneySourceHeld(SOURCE_OF[paidFrom], 'cash', { ...NO_MONEY_SOURCE_HOLDINGS, date, collected: balances });
}

/**
 * Whether the form offers paying from collected bar money: only to whoever may
 * pay from collected money (the `collection` feature or the owner), while it
 * can pay something on the purchase's day, or once chosen, so a date change
 * never hides the choice that is in force.
 */
export function offersCollectedBarPurchase(canPayFromCollected: boolean, money: PurchaseBarMoney, chosen: boolean): boolean {
  if (!canPayFromCollected) return false;
  return chosen || (purchaseHeld('collected', money) ?? 0) > 0;
}

/**
 * Whether a purchase costs more than its source holds on its day, which the
 * database refuses (203, 255). Unknown balances never block: the database decides.
 */
export function purchaseOverHeld(cost: number, paidFrom: PurchasePaidFrom, money: PurchaseBarMoney): boolean {
  const held = purchaseHeld(paidFrom, money);
  return held !== null && cost > 0 && cost > held;
}

/**
 * What collected bar money can pay when the bar till holds nothing and this
 * member may pay from it (`suggestedMoneySource`, SAL-R79, REP-R91): the form
 * then moves there. Null otherwise.
 */
export function suggestedCollectedPurchase({ paidFrom, paymentMethod, canPayFromCollected, date, balances }: PurchaseBarMoney & {
  paidFrom: PurchasePaidFrom;
  paymentMethod: EntryPaymentMethod;
  canPayFromCollected: boolean;
}): number | null {
  const suggestion = suggestedMoneySource<EntryPaymentMethod>({
    offered: canPayFromCollected ? ['bar', 'collected_bar'] : ['bar'],
    current: { source: SOURCE_OF[paidFrom], method: paymentMethod },
    // Collected bar money is cash (201).
    methodsOf: (source) => (source === 'collected_bar' ? ['cash'] : [paymentMethod]),
    heldOf: (source, method) => moneySourceHeld(source, method, { ...NO_MONEY_SOURCE_HOLDINGS, date, collected: balances }),
  });
  return suggestion?.offered ? suggestion.held : null;
}
