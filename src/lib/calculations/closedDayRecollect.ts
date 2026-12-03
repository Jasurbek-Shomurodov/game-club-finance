import { DAY_REOPEN_METHODS } from './dayReopen';

/** A method whose money sits in the admin's Game Club till (169): never the bar's cash or dollars. */
export function isGameClubTillMethod(method: unknown): boolean {
  return typeof method === 'string' && (DAY_REOPEN_METHODS as readonly string[]).includes(method);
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

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const monthOf = (isoDate: string) => isoDate.slice(0, 7);

/**
 * The closed days that collect money which came back to the till on `dates`:
 * for each date, every closed day on or before it in the same month (Game
 * Club till balances start again each month). Each collect is capped by that
 * day's own running balance, so an earlier capped day takes back its own
 * leftover and the later days take the rest. A date with no such day
 * collects nothing. Distinct days, ascending, so an earlier day collects first.
 */
export function closedDaysToRecollect(dates: readonly string[], closedDays: readonly string[]): string[] {
  const closed = [...new Set(closedDays.filter((day) => ISO_DATE.test(day)))];
  const days = new Set<string>();
  for (const date of dates) {
    if (!ISO_DATE.test(date)) continue;
    for (const day of closed) {
      if (day <= date && monthOf(day) === monthOf(date)) days.add(day);
    }
  }
  return [...days].sort();
}
