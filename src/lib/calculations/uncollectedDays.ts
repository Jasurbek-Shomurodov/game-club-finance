/**
 * The closed days whose Game Club money is still not collected, for the daily
 * Telegram report (owner's ask, 12 Dec 2026). A day counts when the admin
 * closed it (it has a daily cash row) and it is not ticked collected
 * (`daily_cash_collections`). What is still due of it, per method, is the
 * day's net left in the till (`calculateGameClubDayByPaymentMethod`, plus that
 * day's exchanges between methods, less its reserve deposits from the till:
 * `entryDayMoney`), never below zero, less the collections that cover it, by
 * the rule closing a day uses (`uncollectedByDay`): a day's own collection (a
 * close, an entry's one-tap collect) pays off that day, one by hand the oldest
 * days first. So closing a day leaves an earlier open one listed, and a
 * collection that swept several days (as closes did before 26 Dec 2026) still
 * covers them. The days' dues are
 * capped by what the admin still holds of each method (Reports' "With the
 * admin"), handed to the newest days first, so the total never exceeds the
 * till. Game Club money starts each month at zero, so the days are those of one
 * business month.
 * A day ticked collected is not listed, whatever its close left, but for one
 * that was closed without a terminal report and got one afterwards (275,
 * `lateTerminalDays`): its close could not take that money, so the day is listed
 * with its Terminal alone until somebody collects it.
 * The bar's cash is not in it.
 */
import { calculateGameClubDayByPaymentMethod, type DailyCashRow, type DebtPaymentValueRow, type ExpenseRow } from './dashboardMetrics';
import { COLLECTED_METHODS, type CollectedMethod, type CollectedMoneyMove } from './collectedMoney';
import { uncollectedByDay, type DayCollections } from './dayCloseMoney';
import { collectedByMethodOn, entryDayMoney } from './entryCollect';
import type { ReserveMove } from './reserveMoves';
import { exchangeNetByMethod, type MoneyExchangeRow } from './moneyExchanges';

const LATE_METHODS: readonly CollectedMethod[] = ['terminal'];

export interface UncollectedDay {
  date: string;
  /** Whole sums still due of the day, every Game Club method together. */
  amount: number;
  /** The same per method; methods with nothing due are left out. */
  byMethod: Partial<Record<CollectedMethod, number>>;
}

/**
 * The ticked days whose Terminal was filled after they were closed (275): it is
 * of the reports and the entry's last change is later than the tick. Only
 * `updated_at` itself can change otherwise on a closed day, and then the day is
 * listed only for Terminal money that is really still in the till.
 */
export function lateTerminalDays(
  cashRows: readonly Pick<DailyCashRow, 'date' | 'terminal_kind' | 'updated_at'>[],
  closings: readonly { date: string; collected_at: string }[],
): string[] {
  const closedAt = new Map(closings.map((row) => [row.date, Date.parse(row.collected_at)]));
  return cashRows
    .filter((row) => row.terminal_kind === 'report' && Date.parse(row.updated_at ?? '') > (closedAt.get(row.date) ?? NaN))
    .map(({ date }) => date);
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
  collectedMoves: readonly Pick<CollectedMoneyMove, 'kind' | 'date' | 'method' | 'amount' | 'ownDay'>[];
  reserveMoves?: readonly ReserveMove[];
  /** Days ticked collected. */
  collectedDates: readonly string[];
  /** Those of them whose Terminal was filled after the closing: what is left of it is listed. */
  lateTerminalDates?: readonly string[];
  /** What the admin still holds per method at the end of `to`; null: no cap. */
  tillHeld: Readonly<Record<CollectedMethod, number>> | null;
}): UncollectedDay[] {
  const inRange = (date: string) => date >= input.from && date <= input.to;
  const closed = new Set(input.cashRows.map((row) => row.date).filter(inRange));
  // Every day with money in or out: a day without a cash row is not listed, but a collection still pays it off.
  const dates = Array.from(new Set([
    ...input.cashRows,
    ...input.expenseRows,
    ...(input.debtPaymentRows ?? []),
    ...(input.exchangeRows ?? []),
    ...(input.reserveMoves ?? []),
    ...input.collectedMoves.filter((move) => move.kind === 'collect'),
  ].map(({ date }) => date))).filter(inRange).sort();
  const cashRows = [...input.cashRows];
  const expenseRows = [...input.expenseRows];
  const debtPaymentRows = [...(input.debtPaymentRows ?? [])];
  const exchangeRows = input.exchangeRows ?? [];

  const rows = Object.fromEntries(COLLECTED_METHODS.map((method) => [method, []])) as unknown as
    Record<CollectedMethod, DayCollections[]>;
  const ownMoves = input.collectedMoves.filter((move) => move.ownDay);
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
    const own = collectedByMethodOn(ownMoves, date);
    COLLECTED_METHODS.forEach((method) => {
      rows[method].push({
        day: date,
        net: Math.floor(day.left[method] ?? 0),
        collected: Math.floor(day.collected[method] ?? 0),
        collectedOwn: Math.floor(own[method] ?? 0),
      });
    });
  }
  const due = Object.fromEntries(COLLECTED_METHODS.map((method) => [method, uncollectedByDay(rows[method])])) as
    Record<CollectedMethod, Map<string, number>>;

  const ticked = new Set(input.collectedDates);
  const late = new Set(input.lateTerminalDates);
  const cap = Object.fromEntries(COLLECTED_METHODS.map((method) => [
    method,
    input.tillHeld ? Math.max(0, Math.floor(Number(input.tillHeld[method] ?? 0))) : Number.POSITIVE_INFINITY,
  ])) as Record<CollectedMethod, number>;
  const days: UncollectedDay[] = [];
  for (const date of [...closed].sort().reverse()) {
    if (ticked.has(date) && !late.has(date)) continue;
    const byMethod: Partial<Record<CollectedMethod, number>> = {};
    let amount = 0;
    (ticked.has(date) ? LATE_METHODS : COLLECTED_METHODS).forEach((method) => {
      const take = Math.min(due[method].get(date) ?? 0, cap[method]);
      if (take <= 0) return;
      cap[method] -= take;
      byMethod[method] = take;
      amount += take;
    });
    if (amount > 0) days.push({ date, amount, byMethod });
  }
  return days.reverse();
}
