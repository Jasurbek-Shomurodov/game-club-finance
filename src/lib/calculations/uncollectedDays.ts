/**
 * The closed days whose Game Club money is still not collected, for the daily
 * Telegram report (owner's ask, 12 Dec 2026). A day counts when the admin
 * closed it (it has a daily cash row) and it is not ticked collected
 * (`daily_cash_collections`). What is still due of it, per method, is the
 * day's net left in the till (`calculateGameClubDayByPaymentMethod`, plus that
 * day's exchanges between methods, less its reserve deposits from the till:
 * `entryDayMoney`), never below zero, less the collections that cover it:
 * a collection pays off the oldest dues up to its own date first, so one that
 * swept several days covers the earliest of them. Ticking a later day collects whatever the
 * till holds, earlier days' money included, so the days' dues are capped by
 * what the admin still holds of each method (Reports' "With the admin"),
 * handed to the newest days first: the total never exceeds the till, and an
 * older day whose money a later tick swept away drops out. Game Club money
 * starts each month at zero, so the days are those of one business month.
 * The bar's cash is not in it.
 */
import { calculateGameClubDayByPaymentMethod, type DailyCashRow, type DebtPaymentValueRow, type ExpenseRow } from './dashboardMetrics';
import { COLLECTED_METHODS, type CollectedMethod, type CollectedMoneyMove } from './collectedMoney';
import { entryDayMoney } from './entryCollect';
import type { ReserveMove } from './reserveMoves';
import { exchangeNetByMethod, type MoneyExchangeRow } from './moneyExchanges';

export interface UncollectedDay {
  date: string;
  /** Whole sums still due of the day, every Game Club method together. */
  amount: number;
  /** The same per method; methods with nothing due are left out. */
  byMethod: Partial<Record<CollectedMethod, number>>;
}

export function listUncollectedDays(input: {
  /** The business month's first day and the last day to look at (the report date). */
  from: string;
  to: string;
  cashRows: readonly DailyCashRow[];
  expenseRows: readonly ExpenseRow[];
  debtPaymentRows?: readonly DebtPaymentValueRow[];
  /** Money exchanges between methods: they move a day's money from one method to another. */
  exchangeRows?: readonly MoneyExchangeRow[];
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount'>[];
  reserveMoves?: readonly ReserveMove[];
  /** Days ticked collected. */
  collectedDates: readonly string[];
  /** What the admin still holds per method at the end of `to`; null: no cap. */
  tillHeld: Readonly<Record<CollectedMethod, number>> | null;
}): UncollectedDay[] {
  const inRange = (date: string) => date >= input.from && date <= input.to;
  const closed = new Set(input.cashRows.map((row) => row.date).filter(inRange));
  const collectDates = input.collectedMoves
    .filter((move) => move.kind === 'collect' && inRange(move.date))
    .map((move) => move.date);
  const dates = Array.from(new Set([...closed, ...collectDates])).sort();
  const cashRows = [...input.cashRows];
  const expenseRows = [...input.expenseRows];
  const debtPaymentRows = [...(input.debtPaymentRows ?? [])];
  const exchangeRows = input.exchangeRows ?? [];

  // Oldest first: each closed day's due joins the queue, then that day's
  // collections pay off the oldest dues first (a collect takes the oldest
  // money in the till, so a sweep over several days covers the earliest).
  const due = new Map<string, Record<CollectedMethod, number>>();
  const queue: { date: string; dues: Record<CollectedMethod, number> }[] = [];
  for (const date of dates) {
    const flow = calculateGameClubDayByPaymentMethod(date, cashRows, expenseRows, debtPaymentRows);
    const exchanged = exchangeNetByMethod(exchangeRows.filter((row) => row.date === date));
    const day = entryDayMoney(
      {
        date,
        cash: flow.cash.net + exchanged.cash,
        terminal: flow.terminal.net + exchanged.terminal,
        card: flow.card.net + exchanged.card,
        playstation: flow.playstation.net,
      },
      input.collectedMoves,
      input.reserveMoves ?? [],
    );
    if (closed.has(date)) {
      const dues = Object.fromEntries(COLLECTED_METHODS.map((method) => [
        method,
        Math.max(0, Math.floor(day.left[method] ?? 0)),
      ])) as Record<CollectedMethod, number>;
      queue.push({ date, dues });
      due.set(date, dues);
    }
    COLLECTED_METHODS.forEach((method) => {
      let collected = Math.floor(day.collected[method] ?? 0);
      for (const open of queue) {
        if (collected <= 0) break;
        const take = Math.min(open.dues[method], collected);
        open.dues[method] -= take;
        collected -= take;
      }
    });
  }

  const ticked = new Set(input.collectedDates);
  const cap = Object.fromEntries(COLLECTED_METHODS.map((method) => [
    method,
    input.tillHeld ? Math.max(0, Math.floor(Number(input.tillHeld[method] ?? 0))) : Number.POSITIVE_INFINITY,
  ])) as Record<CollectedMethod, number>;
  const days: UncollectedDay[] = [];
  for (const date of [...due.keys()].sort().reverse()) {
    if (ticked.has(date)) continue;
    const dues = due.get(date)!;
    const byMethod: Partial<Record<CollectedMethod, number>> = {};
    let amount = 0;
    COLLECTED_METHODS.forEach((method) => {
      const take = Math.min(dues[method], cap[method]);
      if (take <= 0) return;
      cap[method] -= take;
      byMethod[method] = take;
      amount += take;
    });
    if (amount > 0) days.push({ date, amount, byMethod });
  }
  return days.reverse();
}
