import { describe, expect, it } from 'vitest';
import { wholeSumLimit } from '@/lib/withdrawalInput';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  type OwnerProfitCarryover,
  type OwnerReserveEntry,
  type OwnerWithdrawal,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import { sumAvailableMoneyResults, type AvailableMoneyByMonth } from './availableMoney';
import { buildOwnerMonthSeries } from './analysisSeries';
import type { CollectedLine, CollectionBalances } from './collectedMoney';
import { emptyMoneyLeftByPaymentMethod, type MoneyLeftByPaymentMethod } from './dashboardMetrics';
import { dollarsForMonth, type DollarExpenseRow, type MoneyExchangeRow } from './moneyExchanges';
import {
  availableForPaymentMethod,
  carryoversForMonth,
  gameClubWithdrawalsByMethod,
  ownerLeftToTake,
  sumOwnerBalances,
} from './ownerProfitSnapshot';
import {
  planGameClubDepositAll,
  reserveForMonth,
  reservedNet,
  reserveWithdrawnForMonth,
  type ReservePaidExpense,
  type ReserveWithdrawalRow,
} from './ownerReserve';
import {
  NOTHING_COLLECTED,
  collectedBreakdown,
  collectedHeldByLine,
  collectedHeldForMonth,
  collectedWithdrawalLimit,
  collectedWithdrawalLines,
  collectedWithdrawnForMonth,
  monthHoldsCollected,
  monthProfitOutsideCollected,
  type BarShareReads,
  type CollectedHeldByLine,
} from './ownerWithdrawalPools';
import {
  buildOwnerProfitBalances,
  buildOwnerProfitHistory,
  buildOwnerProfitMonth,
  collectedLineLimits,
  ownerProfitCollected,
  ownerProfitMonthBalance,
  profitWithdrawable,
  withdrawnShare,
  type OwnerProfitCollectedStatus,
  type OwnerProfitMonthData,
} from './ownerProfitView';

/**
 * Golden test for Owner Profit's month moving out of the page into one view
 * (docs/plans/unified-repositories-use-cases.md, slice 5a). Each oracle below
 * is the code a surface ran itself at HEAD 20db3f8 (13 December 2026): the
 * memo chain of MoneyTakenPage.tsx (the side cards, OWN-R05; the breakdown,
 * OWN-R07; Month profit, OWN-R10 and OWN-R61; "All" and the limits, OWN-R24
 * and OWN-R25; "Put all in", OWN-R31; the pools' taken figures), Financial
 * Analysis' owner money (FA-R20) and the assistant's outlook month, copied
 * verbatim with `useMemo` unwrapped and its variables bound to the use case's
 * result. The view must give every one of them, to the last bit, on generated
 * months: with and without methods (066), with collected money unknown, none
 * or some, carryovers, the reserve, dollars and pool withdrawals.
 *
 * Changed on purpose on 2 January 2027 (docs/plans/owner-profit-left-includes-collected.md):
 * what is shown as left to take (the side cards, the top line, the PlayStation
 * strip and the breakdown's remaining) holds collected money, so those lines of
 * the oracle are the new rule. Every limit and "Put all in" is still the old code.
 */

// --- The oracles: verbatim copies of the old surface code. ---

/** The page's local helper (MoneyTakenPage.tsx). */
function oldWithdrawnShare(withdrawn: number, earned: number) {
  return earned > 0 ? Math.min(1, withdrawn / earned) : 0;
}

/** MoneyTakenPage.tsx: what collected money holds for the month's lines. */
function oldMonthCollected(
  collectedStatus: OwnerProfitCollectedStatus,
  collectedBalances: CollectionBalances | null,
  barShareReads: BarShareReads | null,
  balancesByMonth: AvailableMoneyByMonth,
  form: { month: string },
) {
  if (collectedStatus === 'none') return NOTHING_COLLECTED;
  if (collectedStatus !== 'ready') return null;
  return collectedHeldForMonth({
    onDay: collectedHeldByLine(collectedBalances),
    barReads: barShareReads,
    barLeftByMonth: Object.fromEntries(Object.entries(balancesByMonth).map(([month, balance]) => [month, balance.bar.available])),
    month: form.month,
  });
}

interface OldForm {
  month: string;
  source: OwnerWithdrawalSource | 'all';
  paymentMethod: OwnerWithdrawalPaymentMethod | '';
  pool: 'profit' | 'collected' | 'reserve';
  line: CollectedLine | '';
}

/** MoneyTakenPage.tsx: the month's memo chain and every block that shows a figure of it. */
function oldMonth(
  data: OwnerProfitMonthData & { poolWithdrawalsSupported: boolean },
  form: OldForm,
  monthCollected: CollectedHeldByLine | null,
  collectedBalances: CollectionBalances | null,
  collectedDate: string | null,
) {
  const {
    balancesByMonth, paymentMethodBalancesByMonth, withdrawals, carryovers, exchangeRows, dollarExpenses,
    methodsSupported, reserveEntries, reserveExpenses, reserveWithdrawals, poolWithdrawalsSupported,
  } = data;
  const paymentMethodBalances = paymentMethodBalancesByMonth[form.month] ?? emptyMoneyLeftByPaymentMethod;
  const monthlyBalance = balancesByMonth[form.month];
  const monthReserve = reserveForMonth(reserveEntries, reserveExpenses, form.month, reserveWithdrawals);
  const monthHasReserve = [monthReserve.bySource.game_club, monthReserve.bySource.bar]
    .some((flow) => flow.deposited !== 0 || flow.returned !== 0 || flow.spent !== 0);
  const methodBreakdown = gameClubWithdrawalsByMethod(paymentMethodBalances, withdrawals, form.month, carryovers, monthReserve);
  const monthDollars = dollarsForMonth(exchangeRows, form.month, dollarExpenses);
  const monthCarried = carryoversForMonth(carryovers, form.month);
  const monthHasCarryovers = carryovers.some((row) => (
    row.from_month.slice(0, 7) === form.month || row.to_month.slice(0, 7) === form.month
  ));
  const pool = poolWithdrawalsSupported ? form.pool : 'profit';
  const usesPaymentMethod = pool === 'profit' && methodsSupported && form.source === 'game_club';
  const methodAvailable = (() => {
    const gameClubAvailable = Math.max(0, monthlyBalance?.gameClub.available ?? 0);
    return Object.fromEntries(methodBreakdown.methods.map((row) => [
      row.method,
      availableForPaymentMethod(row.available, gameClubAvailable),
    ])) as Record<OwnerWithdrawalPaymentMethod, number>;
  })();
  const methodWithdrawable = Object.fromEntries(
    Object.entries(methodAvailable).map(([method, amount]) => [method, wholeSumLimit(amount)]),
  ) as Record<OwnerWithdrawalPaymentMethod, number>;
  const allByMethod = pool === 'profit' && methodsSupported && form.source === 'all';
  const monthHasCollected = monthHoldsCollected(monthCollected);
  const profitOutside = monthProfitOutsideCollected({
    gameClub: monthlyBalance?.gameClub.available ?? 0,
    bar: monthlyBalance?.bar.available ?? 0,
    methods: methodsSupported ? methodAvailable : null,
    held: monthCollected,
  });
  const allBlocked = monthHasCollected;
  const profitMethodWithdrawable = Object.fromEntries(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [
    method,
    profitOutside ? wholeSumLimit(profitOutside.methods[method]) : 0,
  ])) as Record<OwnerWithdrawalPaymentMethod, number>;
  const barMonthLeft = monthlyBalance?.bar.available ?? 0;
  const collectedLines = collectedWithdrawalLines(OWNER_WITHDRAWAL_PAYMENT_METHODS, collectedDate);
  const collectedLimits = Object.fromEntries(collectedLines.map((line) => [
    line,
    collectedWithdrawalLimit(line, collectedBalances, { methods: methodAvailable, bar: barMonthLeft }),
  ])) as Partial<Record<CollectedLine, number>>;
  const profitWithdrawable = !profitOutside
    ? 0
    : usesPaymentMethod
      ? (form.paymentMethod ? profitOutside.methods[form.paymentMethod] : 0)
      : allByMethod || form.source === 'all'
        ? (allBlocked ? 0 : profitOutside.total)
        : form.source === 'bar' ? profitOutside.bar : profitOutside.gameClub;
  const headlineSources = (['game_club', 'bar'] as const).map((source) => {
    const balance = source === 'game_club' ? monthlyBalance?.gameClub : monthlyBalance?.bar;
    return {
      source,
      earned: balance?.earned ?? 0,
      withdrawn: balance?.withdrawn ?? 0,
      available: balance?.available ?? 0,
      carried: monthCarried.bySource[source],
    };
  });
  const playstationProfit = methodBreakdown.methods.find((row) => row.method === 'playstation') ?? null;
  const overall = headlineSources.reduce(
    (sum, side) => ({ ...sum, earned: sum.earned + side.earned, withdrawn: sum.withdrawn + side.withdrawn }),
    { earned: 0, withdrawn: 0 },
  );
  const playstationWithdrawable = methodWithdrawable.playstation;
  const collectedSplit = monthCollected ? collectedBreakdown({
    methods: methodsSupported ? methodBreakdown.methods : null,
    gameClub: monthlyBalance?.gameClub.available ?? 0,
    bar: monthlyBalance?.bar.available ?? 0,
    held: monthCollected,
  }) : null;
  const breakdownRows = [
    {
      key: 'game_club',
      earned: monthlyBalance?.gameClub.earned ?? 0,
      carried: monthCarried.bySource.game_club,
      reserved: reservedNet(monthReserve.bySource.game_club),
      withdrawn: monthlyBalance?.gameClub.withdrawn ?? 0,
      collected: collectedSplit?.game_club.collected ?? null,
      available: monthlyBalance?.gameClub.available ?? 0,
    },
    ...methodBreakdown.methods.map((row) => ({
      key: `method:${row.method}`,
      earned: row.earned,
      carried: row.carried,
      reserved: row.reserved,
      withdrawn: row.withdrawn,
      collected: collectedSplit?.methods[row.method].collected ?? null,
      available: row.available,
      nested: true,
    })),
    ...(methodBreakdown.unassignedWithdrawn > 0 ? [{
      key: 'method:unassigned',
      earned: null,
      carried: 0,
      reserved: 0,
      withdrawn: methodBreakdown.unassignedWithdrawn,
      collected: null,
      available: null,
      nested: true,
    }] : []),
    ...(monthDollars.usd !== 0 || monthDollars.heldUsd !== 0 ? [{
      key: 'method:usd',
      earned: monthDollars.uzs + monthReserve.byMethod.usd.spent,
      carried: 0,
      reserved: reservedNet(monthReserve.byMethod.usd),
      withdrawn: 0,
      collected: null,
      available: monthDollars.uzs + monthReserve.byMethod.usd.spent - reservedNet(monthReserve.byMethod.usd),
      nested: true,
      dashZeros: true,
    }] : []),
    {
      key: 'bar',
      earned: monthlyBalance?.bar.earned ?? 0,
      carried: monthCarried.bySource.bar,
      reserved: reservedNet(monthReserve.bySource.bar),
      withdrawn: monthlyBalance?.bar.withdrawn ?? 0,
      collected: collectedSplit?.bar.collected ?? null,
      available: monthlyBalance?.bar.available ?? 0,
    },
  ];
  const depositAllPlan = {
    game_club: profitOutside
      ? planGameClubDepositAll(
        methodBreakdown.methods.map((row) => ({ method: row.method, available: profitOutside.methods[row.method] ?? 0 })),
        profitOutside.gameClub,
      )
      : [],
    bar: profitOutside ? wholeSumLimit(profitOutside.bar) : 0,
  };
  const depositAllAmounts: Record<OwnerWithdrawalSource, number> = {
    game_club: depositAllPlan.game_club.reduce((sum, row) => sum + row.amount, 0),
    bar: depositAllPlan.bar,
  };
  const sideCards = headlineSources.map((side) => ({
    source: side.source,
    available: side.available,
    collected: collectedSplit ? collectedSplit[side.source].collected : null,
    earned: side.earned,
    withdrawn: side.withdrawn,
    withdrawnShare: oldWithdrawnShare(side.withdrawn, side.earned),
    reserved: reservedNet(monthReserve.bySource[side.source]),
    carried: monthHasCarryovers && side.carried !== 0 ? side.carried : null,
    playstation: side.source === 'game_club' && playstationProfit
      && (playstationProfit.earned !== 0 || playstationProfit.withdrawn !== 0 || playstationProfit.available !== 0)
      ? { withdrawable: playstationWithdrawable, withdrawn: playstationProfit.withdrawn, earned: playstationProfit.earned }
      : null,
  }));
  const left = ownerLeftToTake({ gameClub: headlineSources[0].available, bar: headlineSources[1].available });
  const profit = {
    leftToTake: left.total,
    earned: overall.earned,
    withdrawn: overall.withdrawn,
    withdrawnShare: oldWithdrawnShare(overall.withdrawn, overall.earned),
    shares: { game_club: left.shares[0], bar: left.shares[1] },
  };
  return {
    monthReserve, monthHasReserve, methodBreakdown, monthDollars, monthCarried, monthHasCarryovers, methodAvailable, methodWithdrawable,
    monthHasCollected, profitOutside, profitMethodWithdrawable, collectedLimits, profitWithdrawable, collectedSplit, breakdownRows,
    depositAllPlan, depositAllAmounts, sideCards, profit,
    collectedTaken: collectedWithdrawnForMonth(withdrawals, form.month),
    reserveTaken: reserveWithdrawnForMonth(reserveWithdrawals, form.month),
  };
}

/** OverallAnalysis.tsx: Financial Analysis' owner money. */
function oldOverallAnalysis(ownerMoney: { balancesByMonth: AvailableMoneyByMonth; carryovers: OwnerProfitCarryover[] }, businessToday: string, months: { month: string }[]) {
  const { balancesByMonth, carryovers } = ownerMoney;
  const ownerTotals = sumOwnerBalances(balancesByMonth, carryovers, businessToday.slice(0, 7));
  const ownerMonths = buildOwnerMonthSeries(balancesByMonth);
  const tableRows = months.map((row) => {
    const balance = balancesByMonth[row.month.slice(0, 7)];
    return {
      ...row,
      gameClubWithdrawn: ownerMoney ? balance?.gameClub.withdrawn ?? 0 : null,
      barWithdrawn: ownerMoney ? balance?.bar.withdrawn ?? 0 : null,
    };
  });
  return { ownerTotals, ownerMonths, tableRows };
}

/** loaders.ts: the assistant's outlook month. */
function oldOutlookMonth(owner: { balancesByMonth: AvailableMoneyByMonth }, yearMonth: string) {
  return owner.balancesByMonth[yearMonth] ?? sumAvailableMoneyResults([]);
}

// --- Generated months ---

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11'];
const METHODS = OWNER_WITHDRAWAL_PAYMENT_METHODS;

function generate(seed: number) {
  const next = random(seed);
  const pick = <T,>(values: readonly T[]) => values[Math.floor(next() * values.length)];
  const sum = (max: number) => Math.round(next() * max) * 1_000 + (next() < 0.2 ? 0.37 : 0);
  const day = (month: string) => `${month}-${String(1 + Math.floor(next() * 28)).padStart(2, '0')}`;
  const side = () => {
    const earned = sum(2_000) - (next() < 0.1 ? 2_500_000 : 0);
    const withdrawn = sum(800);
    const available = earned - withdrawn + (next() < 0.5 ? sum(200) : -sum(200));
    return { earned, withdrawn, available, overdrawnBy: Math.max(0, -available) };
  };
  const balancesByMonth: AvailableMoneyByMonth = Object.fromEntries(MONTHS.filter(() => next() < 0.9).map((month) => [month, {
    gameClub: side(), bar: side(), hasOverWithdrawal: false, invalidWithdrawals: [],
  }]));
  const paymentMethodBalancesByMonth: Record<string, MoneyLeftByPaymentMethod> = Object.fromEntries(MONTHS.filter(() => next() < 0.9).map((month) => [
    month,
    Object.fromEntries(METHODS.map((method) => [method, sum(900) - (next() < 0.2 ? 1_000_000 : 0)])) as unknown as MoneyLeftByPaymentMethod,
  ]));
  const withdrawals: OwnerWithdrawal[] = Array.from({ length: 10 }, (_, index) => {
    const month = pick(MONTHS);
    const source = pick(['game_club', 'game_club', 'bar'] as const);
    return {
      id: `w${index}`, club_id: 'club-1', period_month: `${month}-01`, source,
      payment_method: source === 'game_club' ? pick([...METHODS, null]) : null,
      amount: sum(300), comment: null, created_by: 'u1', created_at: `${day(month)}T10:00:00Z`, updated_at: `${day(month)}T10:00:00Z`,
      paid_from_collected: next() < 0.3, taken_on: null,
    };
  });
  const carryovers: OwnerProfitCarryover[] = Array.from({ length: Math.floor(next() * 4) }, (_, index) => {
    const from = MONTHS[index % 3];
    const source = pick(['game_club', 'bar'] as const);
    return {
      id: `c${index}`, club_id: 'club-1', from_month: `${from}-01`, to_month: `${MONTHS[(index % 3) + 1]}-01`, source,
      payment_method: source === 'game_club' ? pick(METHODS) : null, amount: sum(200), comment: null, created_by: 'u1', created_at: `${from}-28T10:00:00Z`,
    } as OwnerProfitCarryover;
  });
  const reserveEntries = Array.from({ length: 5 }, (_, index) => {
    const month = pick(MONTHS);
    const source = pick(['game_club', 'bar'] as const);
    return {
      id: `r${index}`, club_id: 'club-1', kind: pick(['deposit', 'deposit', 'return'] as const), period_month: `${month}-01`, source,
      payment_method: source === 'game_club' ? pick([...METHODS, 'usd'] as const) : null, amount: sum(300), comment: null, collection_date: null,
      entry_date: day(month), from_collected: next() < 0.2, created_by: 'u1', created_at: `${month}-15T10:00:00Z`,
    } as OwnerReserveEntry;
  });
  const reserveExpenses: ReservePaidExpense[] = MONTHS.filter(() => next() < 0.5).map((month, index) => ({
    id: `e${index}`, date: day(month), amount: sum(100), payment_source: pick(['game_club', 'bar'] as const), payment_method: pick(['cash', 'usd']),
    category: 'equipment', comment: null, created_at: `${month}-10T10:00:00Z`, usd_amount: null,
  }));
  const exchangeRows: MoneyExchangeRow[] = MONTHS.filter(() => next() < 0.5).map((month, index) => ({
    id: `x${index}`, date: day(month), from_method: 'cash', to_method: 'usd', from_amount: 240_000, to_amount: 20, rate: 12_000,
  }));
  const dollarExpenses: DollarExpenseRow[] = MONTHS.filter(() => next() < 0.3).map((month, index) => ({
    id: `d${index}`, date: day(month), amount: 120_000, payment_method: 'usd', usd_amount: 10, usd_rate: 12_000,
  } as DollarExpenseRow));
  const reserveWithdrawals: ReserveWithdrawalRow[] = MONTHS.filter(() => next() < 0.4).map((month, index) => ({
    id: `rw${index}`, amount: sum(50), comment: 'took', taken_on: day(month), created_at: `${month}-05T10:00:00Z`,
  }));
  const data = {
    balancesByMonth, paymentMethodBalancesByMonth, withdrawals, carryovers, exchangeRows, dollarExpenses,
    reserveEntries, reserveExpenses, reserveWithdrawals, methodsSupported: next() < 0.75, poolWithdrawalsSupported: next() < 0.75,
  };
  const line = () => sum(400) - (next() < 0.1 ? 600_000 : 0);
  const balances = {
    cash: { till: line(), collected: line() }, terminal: { till: line(), collected: line() }, card: { till: line(), collected: line() },
    playstation: { till: line(), collected: line() }, bar: { till: line(), collected: line(), monthSales: sum(500) },
  } as CollectionBalances;
  const barReads: BarShareReads = {
    takeableByMonth: Object.fromEntries(MONTHS.slice(0, 3).filter(() => next() < 0.7).map((month) => [month, sum(300)])),
    heldToday: next() < 0.5 ? sum(300) : null,
  };
  const status = pick(['none', 'loading', 'error', 'ready', 'ready', 'ready'] as const);
  const form: OldForm = {
    month: pick([...MONTHS, '2026-07']),
    source: pick(['game_club', 'bar', 'all'] as const),
    paymentMethod: pick([...METHODS, ''] as const),
    pool: pick(['profit', 'collected', 'reserve'] as const),
    line: pick([...METHODS, 'bar', ''] as const),
  };
  return { data, balances: next() < 0.1 ? null : balances, barReads: next() < 0.1 ? null : barReads, status, form, collectedDate: next() < 0.2 ? null : `${form.month}-28` };
}

const SEEDS = Array.from({ length: 300 }, (_, index) => index + 1);

describe('Owner Profit month (golden against MoneyTakenPage at HEAD 20db3f8)', () => {
  it.each(SEEDS)('seed %i', (seed) => {
    const { data, balances, barReads, status, form, collectedDate } = generate(seed);
    const collected = ownerProfitCollected({ status, balances, barReads, balancesByMonth: data.balancesByMonth, month: form.month });
    expect(collected).toEqual(oldMonthCollected(status, balances, barReads, data.balancesByMonth, form));

    const old = oldMonth(data, form, collected, balances, collectedDate);
    const view = buildOwnerProfitMonth(data, { month: form.month, collected });
    const pool = data.poolWithdrawalsSupported ? form.pool : 'profit';
    const usesPaymentMethod = pool === 'profit' && data.methodsSupported && form.source === 'game_club';
    const allByMethod = pool === 'profit' && data.methodsSupported && form.source === 'all';

    expect(view.reserve).toEqual(old.monthReserve);
    expect(view.hasReserve).toBe(old.monthHasReserve);
    expect(view.methods).toEqual(old.methodBreakdown);
    expect(view.dollars).toEqual(old.monthDollars);
    expect(view.carried).toEqual(old.monthCarried);
    expect(view.hasCarryovers).toBe(old.monthHasCarryovers);
    expect(view.methodAvailable).toEqual(old.methodAvailable);
    expect(view.methodWithdrawable).toEqual(old.methodWithdrawable);
    expect(view.holdsCollected).toBe(old.monthHasCollected);
    expect(view.outside).toEqual(old.profitOutside);
    expect(view.outsideMethodWithdrawable).toEqual(old.profitMethodWithdrawable);
    expect(view.split).toEqual(old.collectedSplit);
    expect(collectedLineLimits(view, collectedWithdrawalLines(OWNER_WITHDRAWAL_PAYMENT_METHODS, collectedDate), balances)).toEqual(old.collectedLimits);
    expect(profitWithdrawable(view, { source: form.source, usesPaymentMethod, allByMethod, paymentMethod: form.paymentMethod })).toBe(old.profitWithdrawable);
    // The page's rows add only labels, icons and hints; `nested` and `dashZeros` are read for truthiness.
    expect(view.breakdown.map(({ key, earned, carried, reserved, withdrawn, collected, available, nested, dashZeros }) => ({
      key, earned, carried, reserved, withdrawn, collected, available, ...(nested ? { nested } : {}), ...(dashZeros ? { dashZeros } : {}),
    }))).toEqual(old.breakdownRows);
    expect(view.depositAll).toEqual({ plan: old.depositAllPlan, amounts: old.depositAllAmounts });
    expect(view.sideCards).toEqual(old.sideCards);
    expect(view.profitPool).toEqual(old.profit);
    expect(view.collectedTaken).toEqual(old.collectedTaken);
    expect(view.reserveTaken).toBe(old.reserveTaken);
    expect(view.overall).toEqual({ earned: old.profit.earned, withdrawn: old.profit.withdrawn, withdrawnShare: old.profit.withdrawnShare });
  });

  it('the generated months reach every branch the page has', () => {
    const views = SEEDS.map((seed) => {
      const { data, balances, barReads, status, form } = generate(seed);
      const collected = ownerProfitCollected({ status, balances, barReads, balancesByMonth: data.balancesByMonth, month: form.month });
      return { data, collected, view: buildOwnerProfitMonth(data, { month: form.month, collected }) };
    });
    expect(views.some(({ collected }) => collected === null)).toBe(true);
    expect(views.some(({ collected }) => collected === NOTHING_COLLECTED)).toBe(true);
    expect(views.some(({ view }) => view.holdsCollected && view.outside !== null)).toBe(true);
    expect(views.some(({ view, data }) => data.methodsSupported && view.outside !== null && view.outside.total > 0)).toBe(true);
    expect(views.some(({ view }) => view.breakdown.some((row) => row.kind === 'usd'))).toBe(true);
    expect(views.some(({ view }) => view.breakdown.some((row) => row.kind === 'unassigned'))).toBe(true);
    expect(views.some(({ view }) => view.sideCards[0].carried !== null)).toBe(true);
    expect(views.some(({ view }) => view.sideCards[0].playstation !== null)).toBe(true);
    expect(views.some(({ view }) => view.depositAll.amounts.game_club > 0)).toBe(true);
    expect(views.some(({ view }) => view.reserveTaken > 0 && view.collectedTaken.game_club > 0)).toBe(true);
  });

  it('withdrawnShare is the page helper', () => {
    for (const [withdrawn, earned] of [[0, 0], [50, 100], [150, 100], [10, -5], [3, 7]]) {
      expect(withdrawnShare(withdrawn, earned)).toBe(oldWithdrawnShare(withdrawn, earned));
    }
  });
});

describe('left to take holds collected money (the owner, 2 January 2027)', () => {
  const MONTH = '2026-12';
  const withdrawal = (amount: number, fromCollected: boolean): OwnerWithdrawal => ({
    id: `w-${amount}`, club_id: 'club-1', period_month: `${MONTH}-01`, source: 'game_club', payment_method: 'cash', amount, comment: null,
    created_by: 'u1', created_at: '2026-12-31T10:00:00Z', updated_at: '2026-12-31T10:00:00Z', paid_from_collected: fromCollected, taken_on: '2026-12-31',
  });
  /** December 2026 from its ledgers: the Game Club earned 29 339 575, all in cash. */
  const december = (withdrawalRows: OwnerWithdrawal[] = []): OwnerProfitMonthData => ({
    ...buildOwnerProfitBalances({
      balances: { kind: 'ledgers', rows: {
        cashRows: [{ date: '2026-12-20', cash_income: 29_339_575, terminal_income: 0, card_income: 0 }],
        stockRows: [], purchaseRows: [], expenseRows: [], debtPaymentRows: [], withdrawalRows,
      } },
      withdrawalMethods: null, carryovers: [], reserveEntries: [], reserveExpenses: [], exchangeRows: [], throughDate: '2027-01-02',
    }),
    carryovers: [], exchangeRows: [], dollarExpenses: [], reserveEntries: [], reserveExpenses: [], reserveWithdrawals: [], methodsSupported: true,
  });
  const month = (data: OwnerProfitMonthData, cash: number | null) => buildOwnerProfitMonth(data, {
    month: MONTH, collected: cash === null ? null : { ...NOTHING_COLLECTED, cash },
  });
  const cashRow = (view: ReturnType<typeof month>) => view.breakdown.find((row) => row.key === 'method:cash')!;

  it('shows the whole 29 339 575 as left, 25 287 100 of it already collected, and offers only the rest from month profit', () => {
    const view = month(december(), 25_287_100);
    expect(view.profitPool).toMatchObject({ leftToTake: 29_339_575, earned: 29_339_575, withdrawn: 0, shares: { game_club: 1, bar: 0 } });
    expect(view.sideCards[0]).toMatchObject({ available: 29_339_575, collected: 25_287_100 });
    expect(cashRow(view)).toMatchObject({ available: 29_339_575, collected: 25_287_100 });
    // The withdrawal form's limits and "Put all in" do not change.
    expect(view.outside).toMatchObject({ gameClub: 4_052_475, total: 4_052_475 });
    expect(view.outsideMethodWithdrawable.cash).toBe(4_052_475);
    expect(view.depositAll.amounts).toEqual({ game_club: 4_052_475, bar: 0 });
    expect(view.holdsCollected).toBe(true);
  });

  it('a withdrawal from collected money lowers what is left exactly once', () => {
    const view = month(december([withdrawal(5_000_000, true)]), 20_287_100);
    expect(view.profitPool).toMatchObject({ leftToTake: 24_339_575, withdrawn: 5_000_000 });
    expect(view.sideCards[0]).toMatchObject({ available: 24_339_575, collected: 20_287_100, withdrawn: 5_000_000 });
    expect(cashRow(view)).toMatchObject({ available: 24_339_575, collected: 20_287_100, withdrawn: 5_000_000 });
    expect(view.outside?.total).toBe(4_052_475);
    expect(view.collectedTaken.game_club).toBe(5_000_000);
  });

  it('shows the same left while collected money is unknown, with only its part and the limits unknown', () => {
    const view = month(december(), null);
    expect(view.profitPool.leftToTake).toBe(29_339_575);
    expect(view.sideCards[0]).toMatchObject({ available: 29_339_575, collected: null });
    expect(cashRow(view)).toMatchObject({ available: 29_339_575, collected: null });
    expect(view.outside).toBeNull();
    expect(view.depositAll.amounts).toEqual({ game_club: 0, bar: 0 });
  });
});

describe('Financial Analysis owner money and the assistant month (golden)', () => {
  it.each(SEEDS.slice(0, 100))('seed %i', (seed) => {
    const { data } = generate(seed);
    const businessToday = '2026-11-20';
    const months = MONTHS.map((month) => ({ month: `${month}-01` }));
    const old = oldOverallAnalysis(data, businessToday, months);
    const history = buildOwnerProfitHistory(data, businessToday.slice(0, 7));
    expect(history.totals).toEqual(old.ownerTotals);
    expect(history.months).toEqual(old.ownerMonths);
    expect(months.map((row) => {
      const withdrawn = history.withdrawnByMonth[row.month.slice(0, 7)];
      return { ...row, gameClubWithdrawn: withdrawn?.gameClub ?? 0, barWithdrawn: withdrawn?.bar ?? 0 };
    })).toEqual(old.tableRows);
    for (const month of [...MONTHS, '2026-12']) expect(ownerProfitMonthBalance(data, month)).toEqual(oldOutlookMonth(data, month));
  });
});
