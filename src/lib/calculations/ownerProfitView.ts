import { wholeSumLimit } from '@/lib/withdrawalInput';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  type OwnerProfitCarryover,
  type OwnerReserveEntry,
  type OwnerWithdrawal,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import {
  calculateAvailableMoneyByMonth,
  sumAvailableMoneyResults,
  type AvailableMoneyByMonth,
  type AvailableMoneyResult,
} from './availableMoney';
import type { StockPurchaseCostRow } from './barMoney';
import type { CollectedLine, CollectionBalances } from './collectedMoney';
import {
  emptyMoneyLeftByPaymentMethod,
  type DailyCashRow,
  type DebtPaymentValueRow,
  type ExpenseRow,
  type MoneyLeftByPaymentMethod,
  type StockCountRow,
} from './dashboardMetrics';
import { dollarsForMonth, withExchangesByMonth, type DollarExpenseRow, type DollarsForMonth, type MoneyExchangeRow } from './moneyExchanges';
import {
  applyOwnerProfitCarryovers,
  availableForPaymentMethod,
  buildOwnerProfitSnapshot,
  carryoversForMonth,
  gameClubMoneyLeftByPaymentMethodByMonth,
  gameClubWithdrawalsByMethod,
  ownerLeftToTake,
  sumOwnerBalances,
  type GameClubWithdrawalsByMethod,
  type MonthCarryovers,
  type OwnerProfitSnapshotPayload,
  type PaymentMethodWithdrawalBalance,
} from './ownerProfitSnapshot';
import {
  applyOwnerReserve,
  planGameClubDepositAll,
  reserveForMonth,
  reservedNet,
  reserveWithdrawnForMonth,
  type MonthReserve,
  type ReservePaidExpense,
  type ReserveWithdrawalRow,
} from './ownerReserve';
import {
  NOTHING_COLLECTED,
  collectedBreakdown,
  collectedHeldByLine,
  collectedHeldForMonth,
  collectedWithdrawalLimit,
  collectedWithdrawnForMonth,
  monthHoldsCollected,
  monthProfitOutsideCollected,
  type BarShareReads,
  type CollectedHeldByLine,
  type CollectedSplit,
  type MonthProfitOutsideCollected,
} from './ownerWithdrawalPools';
import { buildOwnerMonthSeries, type OwnerMonthRow } from './analysisSeries';

/**
 * Every owner profit figure (docs/plans/unified-repositories-use-cases.md,
 * slice 5a), computed once from what the owner profit repository read:
 * `buildOwnerProfitBalances` turns the read into every month's balances (the
 * Owner Profit page, Financial Analysis' owner money, the assistant's outlook),
 * `buildOwnerProfitMonth` gives one month as Owner Profit shows it (the month
 * card's top line, the side cards, the breakdown, the form's limits and
 * "Put all in"), and `buildOwnerProfitHistory` the all-time totals and months
 * Financial Analysis shows. Pure, so a page re-derives a month after picking
 * another one without reading anything again.
 */

/** The raw ledgers a database before migration 050 gives instead of the snapshot. */
export interface OwnerProfitLedgerRows {
  cashRows: DailyCashRow[];
  stockRows: StockCountRow[];
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DebtPaymentValueRow[];
  withdrawalRows: OwnerWithdrawal[];
}

/** Where the month balances come from: the snapshot RPC's payload, or the raw ledgers (before 050). */
export type OwnerProfitBalanceRows =
  | { kind: 'snapshot'; payload: OwnerProfitSnapshotPayload }
  | { kind: 'ledgers'; rows: OwnerProfitLedgerRows };

/** Every month's owner profit: what the owner profit use case computes from its read. */
export interface OwnerProfitBalances {
  balancesByMonth: AvailableMoneyByMonth;
  paymentMethodBalancesByMonth: Record<string, MoneyLeftByPaymentMethod>;
  /** Month-profit withdrawals (Game Club and Bar), each with its payment method or null. */
  withdrawals: OwnerWithdrawal[];
}

/** Only these withdrawals are a month's profit; a 'reserve' row (218) never is. */
const isMonthWithdrawal = (row: Pick<OwnerWithdrawal, 'source'>) => row.source === 'game_club' || row.source === 'bar';

/**
 * Every month's balances through `throughDate`: the snapshot's (or, before 050,
 * `calculateAvailableMoneyByMonth` over the raw ledgers), with carryovers then
 * the reserve applied per month (`applyOwnerProfitCarryovers`, `applyOwnerReserve`)
 * and the month's exchanges added to the method balances (`withExchangesByMonth`).
 * Withdrawals keep month profit only, each with its payment method (read apart
 * from a 050 snapshot, `withdrawalMethods`).
 */
export function buildOwnerProfitBalances(input: {
  balances: OwnerProfitBalanceRows;
  withdrawalMethods: ReadonlyMap<string, OwnerWithdrawalPaymentMethod> | null;
  carryovers: readonly OwnerProfitCarryover[];
  reserveEntries: readonly OwnerReserveEntry[];
  reserveExpenses: readonly ReservePaidExpense[];
  exchangeRows: MoneyExchangeRow[];
  throughDate: string;
}): OwnerProfitBalances {
  const currentMonth = input.throughDate.slice(0, 7);
  const { withdrawalMethods: methodById } = input;
  const withCarryovers = (byMonth: AvailableMoneyByMonth) => applyOwnerReserve(
    applyOwnerProfitCarryovers(byMonth, input.carryovers, currentMonth), input.reserveEntries, input.reserveExpenses, currentMonth,
  );
  // A reserve withdrawal (218) is no month's profit: the snapshot (124) already leaves it out.
  const withMethods = (rows: OwnerWithdrawal[]) => rows.filter(isMonthWithdrawal).map((row) => ({
    ...row,
    payment_method: (methodById ? methodById.get(row.id) : row.payment_method) ?? null,
  }));
  if (input.balances.kind === 'snapshot') {
    const snapshot = buildOwnerProfitSnapshot(input.balances.payload);
    return {
      balancesByMonth: withCarryovers(snapshot.byMonth),
      paymentMethodBalancesByMonth: withExchangesByMonth(snapshot.paymentMethodBalancesByMonth, input.exchangeRows),
      withdrawals: withMethods(snapshot.withdrawals),
    };
  }
  const { rows } = input.balances;
  return {
    balancesByMonth: withCarryovers(calculateAvailableMoneyByMonth({ ...rows, throughDate: input.throughDate })),
    paymentMethodBalancesByMonth: withExchangesByMonth(gameClubMoneyLeftByPaymentMethodByMonth(
      rows.cashRows,
      rows.expenseRows,
      rows.debtPaymentRows,
    ), input.exchangeRows),
    withdrawals: withMethods(rows.withdrawalRows),
  };
}

/** What one month of Owner Profit is computed from: the owner profit use case's result. */
export interface OwnerProfitMonthData {
  balancesByMonth: AvailableMoneyByMonth;
  paymentMethodBalancesByMonth: Record<string, MoneyLeftByPaymentMethod>;
  withdrawals: readonly OwnerWithdrawal[];
  carryovers: readonly OwnerProfitCarryover[];
  exchangeRows: readonly MoneyExchangeRow[];
  dollarExpenses: readonly DollarExpenseRow[];
  reserveEntries: readonly OwnerReserveEntry[];
  reserveExpenses: readonly ReservePaidExpense[];
  reserveWithdrawals: readonly ReserveWithdrawalRow[];
  /** Migration 066 is applied: Game Club money is taken by payment method. */
  methodsSupported: boolean;
}

/** Withdrawn as a share of what was earned, 0-1, never above the whole. */
export function withdrawnShare(withdrawn: number, earned: number) {
  return earned > 0 ? Math.min(1, withdrawn / earned) : 0;
}

/**
 * Whether collected money for the month's lines is known: 'none' when there is
 * none to read (no withdrawal day, before 169, or the read answers unsupported),
 * 'loading' or 'error' while the month's own read or the bar share's reads are
 * not in, 'ready' once both are.
 */
export type OwnerProfitCollectedStatus = 'none' | 'loading' | 'error' | 'ready';

/**
 * What collected money holds for the month's lines (`collectedHeldForMonth`):
 * each Game Club method on the month's day and the bar's share of its running
 * balance, counted once, oldest month first. Null while unknown (loading or
 * failed); nothing at all (`NOTHING_COLLECTED`) when there is none to read.
 */
export function ownerProfitCollected(input: {
  status: OwnerProfitCollectedStatus;
  /** `get_collection_balances` on the month's withdrawal day. */
  balances: CollectionBalances | null;
  /** The bar share's extra reads (`loadBarShareReads`). */
  barReads: BarShareReads | null;
  balancesByMonth: AvailableMoneyByMonth;
  month: string;
}): CollectedHeldByLine | null {
  if (input.status === 'none') return NOTHING_COLLECTED;
  if (input.status !== 'ready') return null;
  return collectedHeldForMonth({
    onDay: collectedHeldByLine(input.balances),
    barReads: input.barReads,
    barLeftByMonth: Object.fromEntries(Object.entries(input.balancesByMonth).map(([month, balance]) => [month, balance.bar.available])),
    month: input.month,
  });
}

/** One side's month as its card shows it (OWN-R05, OWN-R06), before the page adds what other reads give. */
export interface OwnerProfitSideFigures {
  source: OwnerWithdrawalSource;
  /** Left to take: the side's month balance, collected money included (the owner, 2 Jan 2027). Never waits for collected money. */
  available: number;
  /** The part of `available` already in collected money; null while unknown. Shown only to whoever may open /collected. */
  collected: number | null;
  earned: number;
  withdrawn: number;
  withdrawnShare: number;
  /** Net put into the reserve this month. */
  reserved: number;
  /** Carried in (+) or on (−); null when the month has no carryovers or this side none. */
  carried: number | null;
  /** The PlayStation strip of the Game Club card; null when it has nothing to show. `withdrawable` is `methodWithdrawable.playstation`. */
  playstation: { withdrawable: number; withdrawn: number; earned: number } | null;
}

/** One line of the breakdown table's figures (OWN-R07); the page adds labels and icons by `kind`. */
export interface OwnerProfitBreakdownLine {
  key: string;
  kind: 'side' | 'method' | 'unassigned' | 'usd';
  /** The side of a 'side' line, the method of a 'method' line. */
  source?: OwnerWithdrawalSource;
  method?: OwnerWithdrawalPaymentMethod;
  /** Null when the line has no earnings of its own (withdrawals without a method). */
  earned: number | null;
  carried: number;
  reserved: number;
  withdrawn: number;
  /** The part of `available` already in collected money; null on lines collected money has no line for, or while unknown. */
  collected: number | null;
  /** The line's own remaining, collected money included; null when the line has none of its own. */
  available: number | null;
  nested: boolean;
  /** Show "—" instead of 0 in the money cells. */
  dashZeros: boolean;
}

/** One month of Owner Profit: every figure the page shows for it. */
export interface OwnerProfitMonth {
  month: string;
  /** Each side's month balance: earned, withdrawn, available (after carryovers and the reserve), carried net. */
  sides: Record<OwnerWithdrawalSource, { earned: number; withdrawn: number; available: number; carried: number }>;
  /** Both sides' earned and withdrawn (the owner-approved exception, OWN-R11). */
  overall: { earned: number; withdrawn: number; withdrawnShare: number };
  reserve: MonthReserve;
  /** The month moved reserve money (deposits, returns or purchases). */
  hasReserve: boolean;
  methods: GameClubWithdrawalsByMethod;
  dollars: DollarsForMonth;
  carried: MonthCarryovers;
  hasCarryovers: boolean;
  /** Per method: its own left, capped by the Game Club's month left. */
  methodAvailable: Record<OwnerWithdrawalPaymentMethod, number>;
  /** The same in whole sums (whether a switched-off method still holds money). */
  methodWithdrawable: Record<OwnerWithdrawalPaymentMethod, number>;
  /** What collected money holds for the month's lines; null while unknown. */
  collected: CollectedHeldByLine | null;
  /** Some line of the month really holds collected money (the table column, "All" blocked, the form's Month profit hint). */
  holdsCollected: boolean;
  /** What a withdrawal from Month profit can give: money not collected (OWN-R25); null while collected money is unknown. */
  outside: MonthProfitOutsideCollected | null;
  /** What the month-profit method picker offers per method, in whole sums; 0 while unknown. */
  outsideMethodWithdrawable: Record<OwnerWithdrawalPaymentMethod, number>;
  /** Each line split into its collected part (shown as a part of what is left, OWN-R05, OWN-R07) and the rest; null while unknown. */
  split: { methods: Record<OwnerWithdrawalPaymentMethod, CollectedSplit>; game_club: CollectedSplit; bar: CollectedSplit } | null;
  /** The month card's top line (OWN-R10, OWN-R11, OWN-R61): `ownerLeftToTake` of the two side cards' figures. */
  profitPool: { leftToTake: number; earned: number; withdrawn: number; withdrawnShare: number; shares: Record<OwnerWithdrawalSource, number> };
  sideCards: OwnerProfitSideFigures[];
  breakdown: OwnerProfitBreakdownLine[];
  /** The reserve card's "Put all in" per side (OWN-R31): month profit outside collected money; nothing while unknown. */
  depositAll: {
    plan: { game_club: { method: OwnerWithdrawalPaymentMethod; amount: number }[]; bar: number };
    amounts: Record<OwnerWithdrawalSource, number>;
  };
  /** What the owner took out of collected money in the month, per side (218). */
  collectedTaken: Record<OwnerWithdrawalSource, number>;
  /** What the owner took out of the reserve in the month (218). */
  reserveTaken: number;
}

const methodRecord = (value: (method: OwnerWithdrawalPaymentMethod) => number) => Object.fromEntries(
  OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [method, value(method)]),
) as Record<OwnerWithdrawalPaymentMethod, number>;

/**
 * One month of Owner Profit from the owner profit use case's result and what
 * collected money holds for the month's lines (`ownerProfitCollected`; null
 * while unknown). What is shown as left to take (the top line, the side cards,
 * the breakdown) is the month's balance with collected money in it: money
 * collected from the admins is not money the owner took (the owner, 2 Jan
 * 2027), so it never waits for the collected read. What a withdrawal from month
 * profit offers, and "Put all in", stay what is left outside collected money
 * (`monthProfitOutsideCollected`), unknown while collected money is.
 */
export function buildOwnerProfitMonth(
  data: OwnerProfitMonthData,
  { month, collected }: { month: string; collected: CollectedHeldByLine | null },
): OwnerProfitMonth {
  const { balancesByMonth, withdrawals, carryovers, methodsSupported } = data;
  const paymentMethodBalances = data.paymentMethodBalancesByMonth[month] ?? emptyMoneyLeftByPaymentMethod;
  const balance: AvailableMoneyResult | undefined = balancesByMonth[month];
  const reserve = reserveForMonth(data.reserveEntries, data.reserveExpenses, month, data.reserveWithdrawals);
  const hasReserve = [reserve.bySource.game_club, reserve.bySource.bar]
    .some((flow) => flow.deposited !== 0 || flow.returned !== 0 || flow.spent !== 0);
  const methods = gameClubWithdrawalsByMethod(paymentMethodBalances, withdrawals, month, carryovers, reserve);
  const dollars = dollarsForMonth(data.exchangeRows, month, data.dollarExpenses);
  const carried = carryoversForMonth(carryovers, month);
  const hasCarryovers = carryovers.some((row) => row.from_month.slice(0, 7) === month || row.to_month.slice(0, 7) === month);
  const gameClubLeft = balance?.gameClub.available ?? 0;
  const barLeft = balance?.bar.available ?? 0;
  const gameClubAvailable = Math.max(0, gameClubLeft);
  const methodAvailable = Object.fromEntries(methods.methods.map((row) => [
    row.method,
    availableForPaymentMethod(row.available, gameClubAvailable),
  ])) as Record<OwnerWithdrawalPaymentMethod, number>;
  const methodWithdrawable = Object.fromEntries(
    Object.entries(methodAvailable).map(([method, amount]) => [method, wholeSumLimit(amount)]),
  ) as Record<OwnerWithdrawalPaymentMethod, number>;
  const holdsCollected = monthHoldsCollected(collected);
  const outside = monthProfitOutsideCollected({
    gameClub: gameClubLeft,
    bar: barLeft,
    methods: methodsSupported ? methodAvailable : null,
    held: collected,
  });
  const outsideMethodWithdrawable = methodRecord((method) => (outside ? wholeSumLimit(outside.methods[method]) : 0));
  const split = collected ? collectedBreakdown({
    methods: methodsSupported ? methods.methods : null,
    gameClub: gameClubLeft,
    bar: barLeft,
    held: collected,
  }) : null;

  const sides = {
    game_club: {
      earned: balance?.gameClub.earned ?? 0,
      withdrawn: balance?.gameClub.withdrawn ?? 0,
      available: gameClubLeft,
      carried: carried.bySource.game_club,
    },
    bar: {
      earned: balance?.bar.earned ?? 0,
      withdrawn: balance?.bar.withdrawn ?? 0,
      available: barLeft,
      carried: carried.bySource.bar,
    },
  };
  const overallEarned = sides.game_club.earned + sides.bar.earned;
  const overallWithdrawn = sides.game_club.withdrawn + sides.bar.withdrawn;
  const playstation: PaymentMethodWithdrawalBalance | null = methods.methods.find((row) => row.method === 'playstation') ?? null;
  const leftToTake = ownerLeftToTake({ gameClub: gameClubLeft, bar: barLeft });

  const sideCards: OwnerProfitSideFigures[] = (['game_club', 'bar'] as const).map((source) => ({
    source,
    available: sides[source].available,
    collected: split ? split[source].collected : null,
    earned: sides[source].earned,
    withdrawn: sides[source].withdrawn,
    withdrawnShare: withdrawnShare(sides[source].withdrawn, sides[source].earned),
    reserved: reservedNet(reserve.bySource[source]),
    carried: hasCarryovers && sides[source].carried !== 0 ? sides[source].carried : null,
    playstation: source === 'game_club' && playstation
      && (playstation.earned !== 0 || playstation.withdrawn !== 0 || playstation.available !== 0)
      ? { withdrawable: methodWithdrawable.playstation, withdrawn: playstation.withdrawn, earned: playstation.earned }
      : null,
  }));

  const breakdown: OwnerProfitBreakdownLine[] = [
    {
      key: 'game_club',
      kind: 'side',
      source: 'game_club',
      earned: sides.game_club.earned,
      carried: carried.bySource.game_club,
      reserved: reservedNet(reserve.bySource.game_club),
      withdrawn: sides.game_club.withdrawn,
      collected: split?.game_club.collected ?? null,
      available: sides.game_club.available,
      nested: false,
      dashZeros: false,
    },
    ...methods.methods.map((row): OwnerProfitBreakdownLine => ({
      key: `method:${row.method}`,
      kind: 'method',
      method: row.method,
      earned: row.earned,
      carried: row.carried,
      reserved: row.reserved,
      withdrawn: row.withdrawn,
      collected: split?.methods[row.method].collected ?? null,
      available: row.available,
      nested: true,
      dashZeros: false,
    })),
    ...(methods.unassignedWithdrawn > 0 ? [{
      key: 'method:unassigned',
      kind: 'unassigned' as const,
      earned: null,
      carried: 0,
      reserved: 0,
      withdrawn: methods.unassignedWithdrawn,
      collected: null,
      available: null,
      nested: true,
      dashZeros: false,
    }] : []),
    // Dollars go straight into the reserve (143), and the reserve pays dollar expenses.
    ...(dollars.usd !== 0 || dollars.heldUsd !== 0 ? [{
      key: 'method:usd',
      kind: 'usd' as const,
      earned: dollars.uzs + reserve.byMethod.usd.spent,
      carried: 0,
      reserved: reservedNet(reserve.byMethod.usd),
      withdrawn: 0,
      collected: null,
      available: dollars.uzs + reserve.byMethod.usd.spent - reservedNet(reserve.byMethod.usd),
      nested: true,
      dashZeros: true,
    }] : []),
    {
      key: 'bar',
      kind: 'side',
      source: 'bar',
      earned: sides.bar.earned,
      carried: carried.bySource.bar,
      reserved: reservedNet(reserve.bySource.bar),
      withdrawn: sides.bar.withdrawn,
      collected: split?.bar.collected ?? null,
      available: sides.bar.available,
      nested: false,
      dashZeros: false,
    },
  ];

  // Everything of the month's profit left outside collected money on each side (OWN-R31): money
  // sitting in collected money is its own pool and is never offered here.
  const plan = {
    game_club: outside
      ? planGameClubDepositAll(
        methods.methods.map((row) => ({ method: row.method, available: outside.methods[row.method] ?? 0 })),
        outside.gameClub,
      )
      : [],
    bar: outside ? wholeSumLimit(outside.bar) : 0,
  };

  return {
    month,
    sides,
    overall: { earned: overallEarned, withdrawn: overallWithdrawn, withdrawnShare: withdrawnShare(overallWithdrawn, overallEarned) },
    reserve,
    hasReserve,
    methods,
    dollars,
    carried,
    hasCarryovers,
    methodAvailable,
    methodWithdrawable,
    collected,
    holdsCollected,
    outside,
    outsideMethodWithdrawable,
    split,
    profitPool: {
      leftToTake: leftToTake.total,
      earned: overallEarned,
      withdrawn: overallWithdrawn,
      withdrawnShare: withdrawnShare(overallWithdrawn, overallEarned),
      shares: { game_club: leftToTake.shares[0], bar: leftToTake.shares[1] },
    },
    sideCards,
    breakdown,
    depositAll: {
      plan,
      amounts: { game_club: plan.game_club.reduce((sum, row) => sum + row.amount, 0), bar: plan.bar },
    },
    collectedTaken: collectedWithdrawnForMonth(withdrawals, month),
    reserveTaken: reserveWithdrawnForMonth(data.reserveWithdrawals, month),
  };
}

/**
 * What a withdrawal from month profit can give (OWN-R25), before whole sums:
 * the chosen method's figure outside collected money, the side's, or, for "All"
 * (never while some of the month's money is collected, OWN-R24), both sides'.
 * Nothing while collected money is unknown.
 */
export function profitWithdrawable(
  view: Pick<OwnerProfitMonth, 'outside' | 'holdsCollected'>,
  choice: { source: OwnerWithdrawalSource | 'all'; usesPaymentMethod: boolean; allByMethod: boolean; paymentMethod: OwnerWithdrawalPaymentMethod | '' },
): number {
  const { outside } = view;
  if (!outside) return 0;
  if (choice.usesPaymentMethod) return choice.paymentMethod ? outside.methods[choice.paymentMethod] : 0;
  if (choice.allByMethod || choice.source === 'all') return view.holdsCollected ? 0 : outside.total;
  return choice.source === 'bar' ? outside.bar : outside.gameClub;
}

/**
 * Per collected line: what collected money holds on the day, never more than
 * the month lets the owner take from that method or the bar
 * (`collectedWithdrawalLimit`, the database's own limit, 218).
 */
export function collectedLineLimits(
  view: Pick<OwnerProfitMonth, 'methodAvailable' | 'sides'>,
  lines: readonly CollectedLine[],
  balances: CollectionBalances | null,
): Partial<Record<CollectedLine, number>> {
  return Object.fromEntries(lines.map((line) => [
    line,
    collectedWithdrawalLimit(line, balances, { methods: view.methodAvailable, bar: view.sides.bar.available }),
  ])) as Partial<Record<CollectedLine, number>>;
}

/** Financial Analysis' owner money (FA-R20): all-time per side, each month's series and withdrawals. */
export interface OwnerProfitHistory {
  /** All months together per side, with carryovers still on their way counted as left (`sumOwnerBalances`). */
  totals: AvailableMoneyResult;
  /** Each month's withdrawals and what is left, oldest first. */
  months: OwnerMonthRow[];
  /** Each month's withdrawals per side (YYYY-MM); a month without balances has none. */
  withdrawnByMonth: Record<string, { gameClub: number; bar: number }>;
}

/** Financial Analysis' owner money from the owner profit use case's balances through `throughMonth` (YYYY-MM). */
export function buildOwnerProfitHistory(
  data: { balancesByMonth: AvailableMoneyByMonth; carryovers: readonly OwnerProfitCarryover[] },
  throughMonth: string,
): OwnerProfitHistory {
  return {
    totals: sumOwnerBalances(data.balancesByMonth, data.carryovers, throughMonth),
    months: buildOwnerMonthSeries(data.balancesByMonth),
    withdrawnByMonth: Object.fromEntries(Object.entries(data.balancesByMonth).map(([month, balance]) => [
      month,
      { gameClub: balance.gameClub.withdrawn, bar: balance.bar.withdrawn },
    ])),
  };
}

/**
 * One month's balance (the assistant's outlook, OWN-R09): a month without any
 * owner-money activity has nothing earned or withdrawn yet.
 */
export function ownerProfitMonthBalance(data: { balancesByMonth: AvailableMoneyByMonth }, month: string): AvailableMoneyResult {
  return data.balancesByMonth[month] ?? sumAvailableMoneyResults([]);
}
