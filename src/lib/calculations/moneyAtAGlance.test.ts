import { describe, expect, it } from 'vitest';
import type { OwnerProfitCarryover, OwnerReserveEntry, OwnerWithdrawal } from '@/types';
import type { ExpenseRow } from './dashboardMetrics';
import { buildFinancialAnalysis } from './financialAnalysis';
import {
  buildMoneyAtAGlance,
  investedBySide,
  ownerGlanceFromMonth,
  ownerGlanceFromTotals,
  reserveGlanceFromView,
  type GlanceRow,
  type GlanceRowKey,
  type MoneyAtAGlanceInput,
} from './moneyAtAGlance';
import type { ReservePaidExpense } from './ownerReserve';
import { buildOwnerProfitBalances, buildOwnerProfitHistory, buildOwnerProfitMonth, type OwnerProfitMonthData } from './ownerProfitView';
import { buildReserveView } from './reserveView';

const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };
const everything = () => true;
const nothing = () => false;

const expense = (date: string, amount: number, category: string, payment_source: 'game_club' | 'bar' | null, extra: Partial<ExpenseRow> = {}): ExpenseRow => ({
  date, amount, category, payment_source, payment_method: 'cash', comment: null, ...extra,
} as ExpenseRow);

const base = (overrides: Partial<MoneyAtAGlanceInput> = {}): MoneyAtAGlanceInput => ({
  scope: 'month',
  range: NOVEMBER,
  indicators: {
    gameClub: { income: 10_000_000, spent: 4_000_000, left: 6_000_000 },
    bar: { income: 3_000_000, spent: 3_500_000, left: -500_000 },
  },
  invested: { gameClub: 1_000_000, bar: 0 },
  owner: null,
  reserve: null,
  openDebts: 250_000,
  canOpen: everything,
  ...overrides,
});

const rowOf = (rows: GlanceRow[], key: GlanceRowKey) => {
  const row = rows.find((entry) => entry.key === key);
  if (!row) throw new Error(`no ${key} row`);
  return row;
};

// --- An owner-money fixture through the real pipeline: snapshot balances, carryovers and the reserve. ---

const withdrawal = (id: string, month: string, source: 'game_club' | 'bar', amount: number): OwnerWithdrawal => ({
  id, club_id: 'club', period_month: `${month}-01`, source, payment_method: source === 'game_club' ? 'cash' : null,
  amount, comment: null, created_by: 'u', created_at: `${month}-20T10:00:00Z`, updated_at: `${month}-20T10:00:00Z`,
});

const reserveEntry = (id: string, month: string, kind: 'deposit' | 'return', source: 'game_club' | 'bar', amount: number): OwnerReserveEntry => ({
  id, club_id: 'club', kind, period_month: `${month}-01`, source, payment_method: source === 'game_club' ? 'cash' : null,
  amount, comment: null, collection_date: null, entry_date: `${month}-15`, created_by: 'u', created_at: `${month}-15T10:00:00Z`,
});

const carryover = (id: string, from: string, to: string, source: 'game_club' | 'bar', amount: number): OwnerProfitCarryover => ({
  id, club_id: 'club', from_month: `${from}-01`, to_month: `${to}-01`, source, payment_method: source === 'game_club' ? 'cash' : null,
  amount, comment: null, created_by: 'u', created_at: `${from}-28T10:00:00Z`,
});

const reservePurchase: ReservePaidExpense = {
  id: 'rp1', date: '2026-11-10', amount: 300_000, payment_source: 'game_club', payment_method: 'cash',
  category: 'repair', comment: null, created_at: '2026-11-10T10:00:00Z',
};

function ownerFixture(throughDate: string): OwnerProfitMonthData {
  const withdrawals = [
    withdrawal('w1', '2026-10', 'game_club', 2_000_000),
    withdrawal('w2', '2026-11', 'game_club', 1_500_000),
    withdrawal('w3', '2026-11', 'bar', 400_000),
    withdrawal('w4', '2026-12', 'bar', 100_000),
  ];
  const carryovers = [
    carryover('c1', '2026-10', '2026-11', 'game_club', 700_000),
    // Out of the business month into one not reached yet: still left to take.
    carryover('c2', '2026-12', '2027-01', 'bar', 50_000),
  ];
  const reserveEntries = [
    reserveEntry('r1', '2026-10', 'deposit', 'game_club', 1_000_000),
    reserveEntry('r2', '2026-11', 'deposit', 'bar', 600_000),
    reserveEntry('r3', '2026-11', 'return', 'game_club', 200_000),
  ];
  const reserveExpenses = [reservePurchase];
  const balances = buildOwnerProfitBalances({
    balances: {
      kind: 'snapshot',
      payload: {
        monthlyBalances: [
          { period_month: '2026-10-01', game_club_earned: 5_000_000, bar_earned: 1_200_000, game_club_withdrawn: 2_000_000, bar_withdrawn: 0 },
          { period_month: '2026-11-01', game_club_earned: 4_000_000, bar_earned: 900_000, game_club_withdrawn: 1_500_000, bar_withdrawn: 400_000 },
          { period_month: '2026-12-01', game_club_earned: 1_000_000, bar_earned: 300_000, game_club_withdrawn: 0, bar_withdrawn: 100_000 },
        ],
        withdrawalRows: withdrawals,
      },
    },
    withdrawalMethods: null,
    carryovers,
    reserveEntries,
    reserveExpenses,
    exchangeRows: [],
    throughDate,
  });
  return {
    ...balances,
    carryovers,
    exchangeRows: [],
    dollarExpenses: [],
    reserveEntries,
    reserveExpenses,
    reserveWithdrawals: [],
    methodsSupported: true,
  };
}

const reserveLedgers = (data: OwnerProfitMonthData) => ({
  reserveEntries: [...data.reserveEntries],
  reserveExpenses: [...data.reserveExpenses],
  exchangeRows: [],
  dollarExpenses: [],
  reserveWithdrawals: [],
  reserveSupported: true,
});

describe('buildMoneyAtAGlance', () => {
  it('lays out the period per side, never adding the two together', () => {
    const glance = buildMoneyAtAGlance(base());
    expect(glance.groups).toEqual(['period', 'today']);
    expect(glance.rows.map((row) => row.key)).toEqual(['moneyIn', 'spent', 'invested', 'profit', 'openDebts']);
    expect(rowOf(glance.rows, 'moneyIn').gameClub?.amount).toBe(10_000_000);
    expect(rowOf(glance.rows, 'moneyIn').bar?.amount).toBe(3_000_000);
    expect(rowOf(glance.rows, 'spent').bar).toMatchObject({ amount: 3_500_000, tone: 'danger' });
    expect(rowOf(glance.rows, 'profit')).toMatchObject({ result: true, gameClub: { amount: 6_000_000, tone: 'success' }, bar: { amount: -500_000, tone: 'danger' } });
    expect(rowOf(glance.rows, 'invested')).toMatchObject({ nested: true, gameClub: { amount: 1_000_000 }, bar: { amount: 0 } });
    // Two columns, each side's own figure: there is no total across the sides.
    expect(glance.rows.every((row) => !('total' in row))).toBe(true);
  });

  it('puts customer debts in the game club column only', () => {
    const row = rowOf(buildMoneyAtAGlance(base()).rows, 'openDebts');
    expect(row.group).toBe('today');
    expect(row.gameClub).toMatchObject({ amount: 250_000, tone: 'danger', href: '/debts' });
    expect(row.bar).toBeNull();
  });

  it('leaves the owner group out without owner money, and marks rows pending while they load', () => {
    expect(buildMoneyAtAGlance(base()).rows.some((row) => row.group === 'owner')).toBe(false);
    expect(buildMoneyAtAGlance(base()).ownerGap).toBeNull();
    const loading = buildMoneyAtAGlance(base({ owner: 'loading', reserve: 'loading', openDebts: 'loading', indicators: null }));
    expect(loading.groups).toEqual(['period', 'owner', 'today']);
    expect(loading.rows.every((row) => row.pending && row.gameClub === null && row.bar === null)).toBe(true);
  });

  it('links each figure to the page behind it, and nothing the member cannot open', () => {
    const owner = { gameClub: { earned: 5, withdrawn: 2, reserved: 1, carried: 0, overdrawn: 0, left: 2 }, bar: { earned: 3, withdrawn: 1, reserved: 0, carried: 0, overdrawn: 0, left: 2 } };
    const open = buildMoneyAtAGlance(base({ owner, reserve: { held: { gameClub: 800_000, bar: 600_000 }, usd: 120 } }));
    expect(rowOf(open.rows, 'moneyIn').gameClub?.href).toBe('/reports?from=2026-11-01&to=2026-11-30&category=income');
    expect(rowOf(open.rows, 'moneyIn').bar?.href).toBe('/bar-money-details?from=2026-11-01&to=2026-11-30');
    expect(rowOf(open.rows, 'spent').gameClub?.href).toBe('/reports?from=2026-11-01&to=2026-11-30&category=expense&source=game_club');
    expect(rowOf(open.rows, 'spent').bar?.href).toBeUndefined();
    expect(rowOf(open.rows, 'profit').gameClub?.href).toBeUndefined();
    expect(rowOf(open.rows, 'invested').gameClub?.href).toBe('/reports?from=2026-11-01&to=2026-11-30&category=expense%3Ainvestments&source=game_club');
    // Nothing invested: no list to open.
    expect(rowOf(open.rows, 'invested').bar?.href).toBeUndefined();
    for (const key of ['earned', 'withdrawn', 'left'] as const) expect(rowOf(open.rows, key).gameClub?.href).toBe('/money-taken');
    expect(rowOf(open.rows, 'reserved').bar?.href).toBe('/reserve');
    expect(rowOf(open.rows, 'reserveHeld')).toMatchObject({ usdHeld: 120, gameClub: { amount: 800_000, href: '/reserve' } });

    const closed = buildMoneyAtAGlance(base({ owner, reserve: { held: { gameClub: 1, bar: 1 }, usd: 0 }, canOpen: nothing }));
    expect(closed.rows.flatMap((row) => [row.gameClub?.href, row.bar?.href]).filter(Boolean)).toEqual([]);
    expect(rowOf(closed.rows, 'reserveHeld').usdHeld).toBeUndefined();
  });

  it('shows the moved row only when something moved', () => {
    const owner = { gameClub: { earned: 5, withdrawn: 2, reserved: 1, carried: 0, overdrawn: 0, left: 2 }, bar: { earned: 3, withdrawn: 1, reserved: 0, carried: 0, overdrawn: 0, left: 2 } };
    expect(buildMoneyAtAGlance(base({ owner })).rows.some((row) => row.key === 'carried')).toBe(false);
    const moved = { ...owner, bar: { ...owner.bar, carried: -1, left: 1 } };
    expect(rowOf(buildMoneyAtAGlance(base({ owner: moved })).rows, 'carried').bar?.amount).toBe(-1);
  });
});

describe('the owner rows close', () => {
  it("in a month: earned − withdrawn − put in the reserve ± moved = left, as Owner Profit's month gives them", () => {
    const data = ownerFixture('2026-12-14');
    const owner = ownerGlanceFromMonth(buildOwnerProfitMonth(data, { month: '2026-11', collected: null }));
    // October's carryover arrives, the bar put 600 000 in, the game club took 200 000 back, the reserve paid a 300 000 repair.
    expect(owner.gameClub).toEqual({ earned: 4_300_000, withdrawn: 1_500_000, reserved: -200_000, carried: 700_000, overdrawn: 0, left: 3_700_000 });
    expect(owner.bar).toEqual({ earned: 900_000, withdrawn: 400_000, reserved: 600_000, carried: 0, overdrawn: 0, left: -100_000 });
    const glance = buildMoneyAtAGlance(base({ owner }));
    expect(glance.ownerGap).toEqual({ gameClub: 0, bar: 0 });
    expect(rowOf(glance.rows, 'left')).toMatchObject({ result: true, gameClub: { tone: 'success' }, bar: { amount: -100_000, tone: 'danger' } });
    expect(rowOf(glance.rows, 'carried').gameClub?.amount).toBe(700_000);
  });

  it('over all time, with a carryover still on its way and the reserve from its own view', () => {
    const data = ownerFixture('2026-12-14');
    const reserveView = buildReserveView(reserveLedgers(data), { asOf: '2026-12-14' });
    const totals = buildOwnerProfitHistory(data, '2026-12').totals;
    const owner = ownerGlanceFromTotals(totals, reserveView.balances);
    expect(owner.gameClub.reserved).toBe(800_000);
    expect(owner.bar.reserved).toBe(600_000);
    expect(owner.gameClub.carried).toBe(0);
    // November's bar went 100 000 below zero: it counts as nothing left, and the overdrawn row says by how much.
    expect(owner.bar).toMatchObject({ earned: 2_400_000, withdrawn: 500_000, overdrawn: 100_000, left: 1_400_000 });
    const glance = buildMoneyAtAGlance(base({ scope: 'overall', owner }));
    expect(glance.ownerGap).toEqual({ gameClub: 0, bar: 0 });
    expect(glance.rows.some((row) => row.key === 'carried')).toBe(false);
    expect(rowOf(glance.rows, 'overdrawn')).toMatchObject({ gameClub: { amount: 0, tone: 'default' }, bar: { amount: 100_000, tone: 'danger' } });
    // Its left is the owner section's own figure (FA-R20).
    expect(rowOf(glance.rows, 'left').bar?.amount).toBe(totals.bar.available);
  });

  it("reads what the reserve holds from the reserve's own view, and nothing before the reserve exists", () => {
    const data = ownerFixture('2026-12-14');
    const view = buildReserveView(reserveLedgers(data), { asOf: '2026-12-14' });
    // Game club: 1 000 000 in, 200 000 back, a 300 000 purchase. Bar: 600 000 in.
    expect(reserveGlanceFromView(view)).toEqual({ held: { gameClub: 500_000, bar: 600_000 }, usd: 0 });
    expect(reserveGlanceFromView({ ...view, supported: false })).toBeNull();
  });
});

describe('investedBySide', () => {
  it("takes each side's investments out of the same rows its spent counts, so it is a part of spent", () => {
    const rows = [
      expense('2026-11-02', 1_000_000, 'investments', 'game_club'),
      expense('2026-11-03', 200_000, 'investments', null),
      expense('2026-11-04', 300_000, 'investments', 'bar'),
      expense('2026-11-05', 500_000, 'rent', 'game_club'),
      expense('2026-11-06', 50_000, 'investments', 'game_club', { paid_from_reserve: true } as Partial<ExpenseRow>),
    ];
    const invested = investedBySide(rows);
    expect(invested).toEqual({ gameClub: 1_250_000, bar: 300_000 });
    const analysis = buildFinancialAnalysis(NOVEMBER, { cashRows: [], stockRows: [], purchaseRows: [], expenseRows: rows, debtRows: [], debtPaymentRows: [] });
    expect(invested.gameClub).toBeLessThanOrEqual(analysis.indicators.gameClub.spent);
    expect(invested.bar).toBeLessThanOrEqual(analysis.indicators.bar.spent);
  });
});
