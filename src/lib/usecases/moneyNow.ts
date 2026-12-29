import type { SupabaseClient } from '@supabase/supabase-js';
import { barMoneyNowFigures } from '@/lib/calculations/barTillBreakdown';
import type { CollectedMethod } from '@/lib/calculations/collectedMoney';
import { dollarsHeldAtPeriodEnd, earlierDaysRange } from '@/lib/calculations/moneyReport';
import { buildPeriodMoneyWhereabouts } from '@/lib/calculations/moneyWhereaboutsView';
import { fetchDollarExpenses, fetchMoneyExchanges } from '@/lib/supabase/moneyExchanges';
import { monthRange } from '@/lib/utils';
import { loadMoneyReport } from './moneyReport';
import { readMoneyWhereabouts } from './moneyWhereabouts';

/** Game Club money in one place, per payment method. */
export type MoneyByMethod = Record<'cash' | 'terminal' | 'card' | 'playstation' | 'total', number>;

export type MoneyNowPart = 'gameClub' | 'bar' | 'barShortfall' | 'reserve' | 'dollars';

/** Where a club's money is today. A part that is not known is null and named in `unavailable`, never zero. */
export interface MoneyNow {
  /** Reports' "With the admin" and "Collected", Game Club alone. */
  gameClub: { withAdmin: MoneyByMethod; collected: MoneyByMethod } | null;
  /** Reports' "Bar money now": the till, what the collector holds, how much more was spent than the till had, and their total. */
  bar: { till: number; collected: number; shortfall: number | null; total: number | null } | null;
  /** What the owner reserve holds in sums; owners only. */
  reserveSums: number | null;
  /** US dollars held, never added to a sum. */
  dollars: number | null;
  unavailable: MoneyNowPart[];
}

const byMethod = (sums: Readonly<Record<CollectedMethod | 'total', number>>): MoneyByMethod => ({
  cash: sums.cash,
  terminal: sums.terminal,
  card: sums.card,
  playstation: sums.playstation,
  total: sums.total,
});

/** A read that fails leaves only its own part out. */
const orNull = <T>(part: string, read: Promise<T>): Promise<T | null> => read.catch((error: unknown) => {
  console.error(`[money now] ${part} read failed`, { message: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) });
  return null;
});

/**
 * Reports' "Where the money is" and "Bar money now" for the business today,
 * read and computed as Reports does for the running month (the MCP server's
 * `get_money_now`): the month's `loadMoneyReport` and `readMoneyWhereabouts`,
 * through `buildPeriodMoneyWhereabouts`. The debts written are not read, since
 * only a day's income uses them (D8). `reserve` is asked for owners, as on Reports.
 */
export async function loadMoneyNow(
  db: SupabaseClient,
  clubId: string,
  { businessToday, reserve }: { businessToday: string; reserve: boolean },
): Promise<MoneyNow> {
  const period = { from: monthRange(businessToday.slice(0, 7)).from, to: businessToday };
  const earlier = earlierDaysRange(period.from);
  const [money, reads, earlierDollars] = await Promise.all([
    orNull('game club', loadMoneyReport(db, clubId, period, { dollarAmounts: true, collectedPaid: true, debtsWritten: false })),
    orNull('bar and reserve', readMoneyWhereabouts(db, clubId, { period, businessToday, reserve })),
    orNull('dollars', earlier
      ? Promise.all([fetchMoneyExchanges(db, clubId, earlier.from, earlier.to), fetchDollarExpenses(db, clubId, earlier.from, earlier.to)])
      : Promise.resolve([[], []] as [[], []])),
  ]);

  const view = money && buildPeriodMoneyWhereabouts({
    period,
    businessToday,
    periodMethods: money.report.paymentMethods,
    periodCollectedMoves: money.ledgers.collectedMoves,
    // The month so far already is the till's balance today (`periodIsTillBalance`), so nothing was read for it.
    tillBalance: reads?.tillBalance ?? null,
    barTillOnDay: reads?.barTillOnBalanceDay ?? null,
    barCollectedOnDay: reads?.barCollectedOnBalanceDay ?? null,
  });
  const barNow = reads?.barMoneyNow ?? null;
  const barTotal = barNow && barMoneyNowFigures(barNow);
  const reserveSums = reads?.reserveSums ?? null;
  const dollars = money && earlierDollars && dollarsHeldAtPeriodEnd(earlierDollars[0], earlierDollars[1], money.report.usd);

  const unavailable: MoneyNowPart[] = [];
  if (!view) unavailable.push('gameClub');
  if (!barNow) unavailable.push('bar');
  else if (barNow.shortfall === null) unavailable.push('barShortfall');
  if (reserve && reserveSums === null) unavailable.push('reserve');
  if (dollars === null) unavailable.push('dollars');
  return {
    gameClub: view && { withAdmin: byMethod(view.tillByMethod), collected: byMethod(view.collectedByMethod) },
    bar: barNow && { till: barNow.till, collected: barNow.collected, shortfall: barNow.shortfall, total: barTotal?.total ?? null },
    reserveSums,
    dollars,
    unavailable,
  };
}
