import { isCollectedMethod } from './collectedMoney';

/** A method whose money sits in the admin's Game Club till (169): never the bar's cash or dollars. */
export function isGameClubTillMethod(method: unknown): boolean {
  return isCollectedMethod(method);
}

/** The columns of an expense that say where its money came from. */
export interface ExpenseMoneySource {
  payment_method?: string | null;
  payment_source?: string | null;
  paid_from_reserve?: boolean | null;
  paid_from_collected?: boolean | null;
}

/**
 * Whether an expense took its money out of the Game Club till, so removing or
 * moving it puts that money back there: Game Club, a till method, and not
 * paid from the reserve (136) or from collected money (169). Bar, reserve,
 * collected and USD-account expenses never took till money of these methods.
 */
export function expenseTookGameClubTill(expense: ExpenseMoneySource): boolean {
  return expense.payment_source === 'game_club'
    && isGameClubTillMethod(expense.payment_method)
    && expense.paid_from_reserve !== true
    && expense.paid_from_collected !== true;
}
