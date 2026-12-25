import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import type { BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import type { CollectedMoneyMove, CollectionBalances } from '@/lib/calculations/collectedMoney';
import { loadBarMoneyNow, loadBarSummary, loadBarTillBridge, loadBarTillNow } from './bar';
import { loadBarTillNow as reportsBarTillNow } from './moneyWhereabouts';

/**
 * The bar's use case (docs/plans/one-bar-use-case.md): the period's report
 * rows and reserve moves, the bar till and the till's flows around the
 * period, read through their readers, the figures through `buildBarSummary`
 * and the bridge to the till through `buildBarTillBridge`. The till and its
 * bridge are reads of their own (`loadBarTillNow`, `loadBarTillBridge`), so a
 * failed period read never takes the till's line with it.
 */

const reads = vi.hoisted(() => ({ rows: vi.fn(), reserveMoves: vi.fn(), balances: vi.fn(), flows: vi.fn(), moves: vi.fn() }));
vi.mock('@/lib/supabase/financeReportSnapshot', () => ({ loadFinanceReportRows: reads.rows }));
vi.mock('@/lib/supabase/reserveMoves', () => ({ fetchReserveMoves: reads.reserveMoves }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageSalaryRows: async () => [] }));
vi.mock('@/lib/supabase/barTillBreakdown', () => ({ fetchBarTillBreakdown: reads.flows }));
vi.mock('@/lib/supabase/moneyCollections', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/moneyCollections')>(),
  fetchCollectionBalances: reads.balances,
  fetchCollectedMoneyMoves: reads.moves,
}));

const db = {} as SupabaseClient;
const CLUB = 'club-1';
const TODAY = '2027-01-14';
const RANGE = { from: '2027-01-01', to: '2027-01-31' };

/**
 * The balances RPC with the bar till as shown (`shownTill`, 225) at `barTill`;
 * what a collection may take (`till`, 205) adds back 1 000 000 of stock bought
 * after the last counted day, which no surface shows as the till.
 */
const balances = (barTill: number): CollectionBalances => ({
  cash: { till: 0, collected: 0 },
  terminal: { till: 0, collected: 0 },
  card: { till: 0, collected: 0 },
  playstation: { till: 0, collected: 0 },
  bar: { till: barTill + 1_000_000, shownTill: barTill, collected: 0, monthSales: 1 },
});

const ROWS = {
  cashRows: [],
  stockTotalRows: [{ date: '2027-01-02', bar_income: 8_196_500, bar_cost: 4_922_889 }],
  stockCountRows: [],
  purchaseRows: [{ date: '2027-01-03', quantity: 1, cost_price: 6_606_638 }],
  expenseRows: [
    { date: '2027-01-04', amount: 50_000, payment_source: 'bar', paid_from_reserve: true },
    { date: '2027-01-05', amount: 70_000, payment_source: 'game_club' },
  ],
  debtRows: [],
};
const MOVES = [{ date: '2027-01-06', source: 'bar' as const, method: null, amount: 100_000 }];

const flows = (overrides: Partial<BarTillFlows> = {}): BarTillFlows => ({
  carriedIn: 0, sales: 0, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0, ...overrides,
});
/** The till's flows through 31 December and through today: January's sales, stock and deposit, 1 500 000 collected. */
const TILL_FLOWS: Record<string, BarTillFlows> = {
  '2026-12-31': flows({ sales: 30_000_000, purchases: 24_000_000, collected: 3_436_509 }),
  [TODAY]: flows({ sales: 38_196_500, purchases: 30_606_638, reserve: 100_000, collected: 4_936_509 }),
  '2027-01-31': flows({ sales: 38_196_500, purchases: 30_606_638, reserve: 100_000, collected: 4_936_509 }),
};
const move = (fields: Pick<CollectedMoneyMove, 'kind' | 'date' | 'amount'> & Partial<CollectedMoneyMove>): CollectedMoneyMove => ({
  id: `${fields.kind}-${fields.date}`, method: 'bar', comment: null, createdBy: null, createdAt: `${fields.date}T10:00:00Z`, ...fields,
});
const COLLECTED_MOVES: CollectedMoneyMove[] = [move({ kind: 'collect', date: '2027-01-05', amount: 1_500_000 })];

beforeEach(() => {
  for (const read of Object.values(reads)) read.mockReset();
  reads.rows.mockResolvedValue({ data: ROWS, error: null });
  reads.reserveMoves.mockResolvedValue(MOVES);
  reads.balances.mockResolvedValue(balances(2_553_353));
  reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => TILL_FLOWS[date] ?? null);
  reads.moves.mockResolvedValue(COLLECTED_MOVES);
});

describe('loadBarSummary', () => {
  it("reads the period's rows, its reserve moves and the till together, scoped to the club and the period", async () => {
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(reads.rows).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to, 'range');
    expect(reads.reserveMoves).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to);
    expect(reads.balances).toHaveBeenCalledWith(db, CLUB, TODAY);
    expect(result).toMatchObject({
      period: buildBarSummary({ stockRows: ROWS.stockTotalRows, purchaseRows: ROWS.purchaseRows, expenseRows: ROWS.expenseRows, reserveMoves: MOVES, shortageSalaryRows: [] }),
      tillNow: 2_553_353,
    });
    expect(result.period).toMatchObject({ profit: 3_223_611, moneyLeft: 1_489_862 });
  });

  it('reads the till on the day before the period, its last day and today, and collected money in the period, for the bridge to the till', async () => {
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(reads.flows.mock.calls.map(([, club, date]) => [club, date]).sort()).toEqual([[CLUB, '2026-12-31'], [CLUB, '2027-01-14'], [CLUB, '2027-01-31']]);
    expect(reads.moves).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to);
    // 2 563 491 in the till on 31 December, January's 1 489 862, 1 500 000 collected: 2 553 353.
    expect(result.tillBridge).toEqual([
      { key: 'carriedIn', amount: 2_563_491, date: '2027-01-01' },
      { key: 'periodLeft', amount: 1_489_862 },
      { key: 'collected', amount: -1_500_000 },
      { key: 'tillNow', amount: 2_553_353 },
    ]);
  });

  it('gives the bar money taken: only bar collections dated in the period, its first and last day included', async () => {
    reads.moves.mockResolvedValue([
      move({ kind: 'collect', date: '2026-12-31', amount: 1 }),
      move({ kind: 'collect', date: '2027-01-01', amount: 200_000 }),
      move({ kind: 'collect', date: '2027-01-31', amount: 300_000 }),
      move({ kind: 'collect', date: '2027-02-01', amount: 2 }),
      move({ kind: 'collect', date: '2027-01-05', method: 'cash', amount: 900_000 }),
      move({ kind: 'expense', date: '2027-01-06', amount: -40_000 }),
      move({ kind: 'reserve', date: '2027-01-07', amount: -50_000 }),
      move({ kind: 'withdrawal', date: '2027-01-08', amount: -60_000 }),
    ]);
    expect((await loadBarSummary(db, CLUB, RANGE, TODAY)).taken).toBe(500_000);
    // One read of the moves serves both what was taken and the bridge.
    expect(reads.moves).toHaveBeenCalledTimes(1);
    reads.moves.mockResolvedValue([]);
    expect((await loadBarSummary(db, CLUB, RANGE, TODAY)).taken).toBe(0);
  });

  it('gives what was taken as unknown, never 0, when collected money cannot be read, and still the period and the till', async () => {
    reads.moves.mockRejectedValue(new Error('moves failed'));
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY)).toMatchObject({ taken: null, tillNow: 2_553_353, period: { moneyLeft: 1_489_862 } });
  });

  it("skips the bridge's reads when the page does not show it, every other figure the same", async () => {
    const withBridge = await loadBarSummary(db, CLUB, RANGE, TODAY);
    reads.flows.mockClear();
    const without = await loadBarSummary(db, CLUB, RANGE, TODAY, { tillBridge: false });
    expect(reads.flows).not.toHaveBeenCalled();
    expect(without).toEqual({ ...withBridge, tillBridge: null });
    expect(without.taken).toBe(1_500_000);
  });

  it('explains a month with collected money paying stock and a deposit, an owner withdrawal and an expense dated after today', async () => {
    // January: 1 000 000 of the stock and a 40 000 deposit paid from collected bar money, 100 000 put into the
    // reserve from the till, 200 000 taken by the owner on 2 January, a 25 000 bar expense dated 20 January.
    reads.rows.mockResolvedValue({
      data: { ...ROWS, expenseRows: [...ROWS.expenseRows, { date: '2027-01-20', amount: 25_000, payment_source: 'bar', payment_method: 'cash' }] },
      error: null,
    });
    reads.reserveMoves.mockResolvedValue([...MOVES, { date: '2027-01-07', source: 'bar', method: null, amount: 40_000 }]);
    const till = {
      '2026-12-31': flows({ sales: 30_000_000, purchases: 24_000_000, expenses: 500_000, reserve: 300_000, withdrawals: 400_000, collected: 2_236_509 }),
      [TODAY]: flows({ sales: 38_196_500, purchases: 29_606_638, expenses: 500_000, reserve: 400_000, withdrawals: 600_000, collected: 3_736_509 }),
      '2027-01-31': flows({ sales: 38_196_500, purchases: 29_606_638, expenses: 525_000, reserve: 400_000, withdrawals: 600_000, collected: 3_736_509 }),
    } as Record<string, BarTillFlows>;
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => till[date] ?? null);
    reads.moves.mockResolvedValue([
      ...COLLECTED_MOVES,
      move({ kind: 'expense', date: '2027-01-03', amount: -1_000_000 }),
      move({ kind: 'reserve', date: '2027-01-07', amount: -40_000 }),
      move({ kind: 'expense', date: '2027-01-08', method: 'cash', amount: -77_000 }),
    ]);
    reads.balances.mockResolvedValue(balances(3_353_353));
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(result.period.moneyLeft).toBe(1_424_862);
    expect(result.tillBridge).toEqual([
      { key: 'carriedIn', amount: 2_563_491, date: '2027-01-01' },
      { key: 'periodLeft', amount: 1_424_862 },
      { key: 'collectedPaid', amount: 1_040_000 },
      { key: 'withdrawals', amount: -200_000 },
      { key: 'collected', amount: -1_500_000 },
      { key: 'datedAfterToday', amount: 25_000 },
      { key: 'tillNow', amount: 3_353_353 },
    ]);
  });

  it('reads no till before 1 December 2026 and no last day when the period ends today', async () => {
    reads.flows.mockResolvedValue(flows());
    reads.rows.mockResolvedValue({ data: { ...ROWS, stockTotalRows: [], purchaseRows: [], expenseRows: [] }, error: null });
    reads.reserveMoves.mockResolvedValue([]);
    reads.balances.mockResolvedValue(balances(0));
    await loadBarSummary(db, CLUB, { from: '2026-12-01', to: TODAY }, TODAY);
    expect(reads.flows.mock.calls.map(([, , date]) => date)).toEqual([TODAY]);
  });

  it('has no bridge to the till without the till, the breakdown (before 217) or a read, and still the period', async () => {
    reads.balances.mockResolvedValue({ ...balances(0), bar: { till: 0, shownTill: 0, collected: 0, monthSales: 0 } });
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY)).toMatchObject({ tillNow: null, tillBridge: null, period: { moneyLeft: 1_489_862 } });
    reads.balances.mockResolvedValue(balances(2_553_353));
    reads.flows.mockResolvedValue(null);
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY)).toMatchObject({ tillNow: 2_553_353, tillBridge: null });
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => TILL_FLOWS[date] ?? null);
    reads.moves.mockRejectedValue(new Error('moves failed'));
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY)).toMatchObject({ tillNow: 2_553_353, tillBridge: null, period: { moneyLeft: 1_489_862 } });
  });

  it('has no bridge to the till for a period after today', async () => {
    const result = await loadBarSummary(db, CLUB, { from: '2027-01-20', to: '2027-01-31' }, TODAY);
    expect(result.tillBridge).toBeNull();
    expect(reads.flows).not.toHaveBeenCalled();
  });

  it('reads a period that starts before the till against the till from 1 December 2026', async () => {
    // November and December: 100 000 sold and 30 000 put into the reserve in November, before the till; in December 400 000 sold,
    // 150 000 of stock (50 000 paid from collected money), 60 000 into the reserve (20 000 from collected money),
    // 70 000 taken by the owner, 30 000 collected; after December 1 000 000 sold and 600 000 collected.
    reads.rows.mockResolvedValue({
      data: {
        ...ROWS,
        stockTotalRows: [{ date: '2026-11-30', bar_income: 100_000, bar_cost: 0 }, { date: '2026-12-05', bar_income: 400_000, bar_cost: 0 }],
        purchaseRows: [{ date: '2026-12-10', quantity: 1, cost_price: 100_000 }, { date: '2026-12-11', quantity: 2, cost_price: 25_000 }],
        expenseRows: [],
      },
      error: null,
    });
    reads.reserveMoves.mockResolvedValue([
      { date: '2026-11-20', source: 'bar', method: null, amount: 30_000 },
      { date: '2026-12-15', source: 'bar', method: null, amount: 40_000 },
      { date: '2026-12-16', source: 'bar', method: null, amount: 20_000 },
    ]);
    const till = {
      '2026-12-31': flows({ sales: 400_000, purchases: 100_000, reserve: 40_000, withdrawals: 70_000, collected: 30_000 }),
      [TODAY]: flows({ sales: 1_400_000, purchases: 100_000, reserve: 40_000, withdrawals: 70_000, collected: 630_000 }),
    } as Record<string, BarTillFlows>;
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => till[date] ?? null);
    reads.moves.mockResolvedValue([
      move({ kind: 'collect', date: '2026-12-25', amount: 30_000 }),
      move({ kind: 'expense', date: '2026-12-11', amount: -50_000 }),
      move({ kind: 'reserve', date: '2026-12-16', amount: -20_000 }),
    ]);
    reads.balances.mockResolvedValue(balances(560_000));
    const result = await loadBarSummary(db, CLUB, { from: '2026-11-01', to: '2026-12-31' }, TODAY);
    // No till before 1 December: only the period's last day and today are read.
    expect(reads.flows.mock.calls.map(([, , date]) => date).sort()).toEqual(['2026-12-31', TODAY]);
    expect(reads.moves).toHaveBeenCalledWith(db, CLUB, '2026-11-01', '2026-12-31');
    expect(result.tillBridge).toEqual([
      { key: 'periodLeft', amount: 260_000 },
      { key: 'beforeTillStart', amount: -70_000, date: '2026-12-01' },
      { key: 'collectedPaid', amount: 70_000 },
      { key: 'withdrawals', amount: -70_000 },
      { key: 'collected', amount: -30_000 },
      { key: 'afterPeriod', amount: 400_000, date: '2026-12-31' },
      { key: 'tillNow', amount: 560_000 },
    ]);
  });

  it('still gives the period when the till cannot be read', async () => {
    reads.balances.mockRejectedValue(new Error('offline'));
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(result.tillNow).toBeNull();
    expect(result.tillBridge).toBeNull();
    expect(result.period.moneyLeft).toBe(1_489_862);
  });

  it('has no till for a club without bar activity', async () => {
    reads.balances.mockResolvedValue({ ...balances(0), bar: { till: 0, shownTill: 0, collected: 0, monthSales: 0 } });
    expect((await loadBarSummary(db, CLUB, RANGE, TODAY)).tillNow).toBeNull();
  });

  it('rejects when the period cannot be read', async () => {
    reads.rows.mockResolvedValue({ data: null, error: { message: 'snapshot failed' } });
    await expect(loadBarSummary(db, CLUB, RANGE, TODAY)).rejects.toThrow('snapshot failed');
    reads.rows.mockResolvedValue({ data: ROWS, error: null });
    reads.reserveMoves.mockRejectedValue(new Error('moves failed'));
    await expect(loadBarSummary(db, CLUB, RANGE, TODAY)).rejects.toThrow('moves failed');
  });
});

describe('loadBarTillBridge', () => {
  const period = buildBarSummary({ stockRows: ROWS.stockTotalRows, purchaseRows: ROWS.purchaseRows, expenseRows: ROWS.expenseRows, reserveMoves: MOVES, shortageSalaryRows: [] });
  const bridgeOf = (tillNow = 2_553_353) => loadBarTillBridge(db, CLUB, { range: RANGE, period, tillNow }, TODAY);

  it('takes the period the page already has and the till, and reads only the till\'s flows and collected money', async () => {
    expect(await bridgeOf()).toEqual([
      { key: 'carriedIn', amount: 2_563_491, date: '2027-01-01' },
      { key: 'periodLeft', amount: 1_489_862 },
      { key: 'collected', amount: -1_500_000 },
      { key: 'tillNow', amount: 2_553_353 },
    ]);
    expect(reads.rows).not.toHaveBeenCalled();
    expect(reads.reserveMoves).not.toHaveBeenCalled();
    expect(reads.balances).not.toHaveBeenCalled();
    expect(reads.flows).toHaveBeenCalledTimes(3);
    expect(reads.moves).toHaveBeenCalledWith(db, CLUB, RANGE.from, RANGE.to);
  });

  it('is null before migration 217 and rejects when a read fails', async () => {
    reads.flows.mockResolvedValue(null);
    expect(await bridgeOf()).toBeNull();
    reads.flows.mockRejectedValue(new Error('breakdown failed'));
    await expect(bridgeOf()).rejects.toThrow('breakdown failed');
  });
});

describe('loadBarMoneyNow (Reports\' "Bar money now")', () => {
  const held = (shownTill: number, collected: number): CollectionBalances => {
    const read = balances(shownTill);
    return { ...read, bar: { ...read.bar, collected } };
  };

  it('gives the till and collected bar money from the one read while the till is above zero', async () => {
    reads.balances.mockResolvedValue(held(2_553_353, 700_000));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toEqual({ till: 2_553_353, collected: 700_000, shortfall: 0 });
    expect(reads.balances).toHaveBeenCalledTimes(1);
    expect(reads.flows).not.toHaveBeenCalled();
  });

  it("reads the till's flows today only when it shows 0, for how much it is short by", async () => {
    reads.balances.mockResolvedValue(held(0, 3_117_348));
    reads.flows.mockResolvedValue(flows({ sales: 1_000_000, purchases: 2_079_585.79 }));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toEqual({ till: 0, collected: 3_117_348, shortfall: 1_079_586 });
    expect(reads.flows.mock.calls).toEqual([[db, CLUB, TODAY]]);
  });

  it('is short only by what the money carried over does not cover', async () => {
    reads.balances.mockResolvedValue(held(0, 0));
    reads.flows.mockResolvedValue(flows({ carriedIn: 1_000_000, sales: 1_000_000, purchases: 2_079_585.79 }));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toMatchObject({ till: 0, shortfall: 79_586 });
  });

  it('has no shortfall when the till is 0 only because of later-dated entries', async () => {
    reads.balances.mockResolvedValue(held(0, 10_000));
    reads.flows.mockResolvedValue(flows({ sales: 500_000 }));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toEqual({ till: 0, collected: 10_000, shortfall: 0 });
  });

  it('leaves only the shortfall unknown when the flows cannot be read or are missing (before 217)', async () => {
    reads.balances.mockResolvedValue(held(0, 10_000));
    reads.flows.mockRejectedValueOnce(new Error('breakdown failed'));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toEqual({ till: 0, collected: 10_000, shortfall: null });
    reads.flows.mockResolvedValueOnce(null);
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toEqual({ till: 0, collected: 10_000, shortfall: null });
  });

  it('is unknown as a whole, with no second read, when the balance read fails or the club has no bar activity', async () => {
    reads.balances.mockRejectedValueOnce(new Error('offline'));
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toBeNull();
    reads.balances.mockResolvedValueOnce({ ...balances(0), bar: { till: 0, shownTill: 0, collected: 0, monthSales: 0 } });
    expect(await loadBarMoneyNow(db, CLUB, TODAY)).toBeNull();
    expect(reads.flows).not.toHaveBeenCalled();
  });
});

describe("the bridge to a till that is short (Reports' dialog)", () => {
  // January as above, but 5 000 000 collected instead of 1 500 000: 2 563 491 + 1 489 862 - 5 000 000 = -946 647.
  beforeEach(() => {
    const short = flows({ sales: 38_196_500, purchases: 30_606_638, reserve: 100_000, collected: 8_436_509 });
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => (date === '2026-12-31' ? TILL_FLOWS[date] : short));
    reads.moves.mockResolvedValue([move({ kind: 'collect', date: '2027-01-05', amount: 5_000_000 })]);
    reads.balances.mockResolvedValue(balances(0));
  });
  const LINES = [
    { key: 'carriedIn', amount: 2_563_491, date: '2027-01-01' },
    { key: 'periodLeft', amount: 1_489_862 },
    { key: 'collected', amount: -5_000_000 },
  ];

  it('ends in the shortfall when asked to, the till itself still 0', async () => {
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY, { tillShortfall: true });
    expect(result.tillNow).toBe(0);
    expect(result.tillBridge).toEqual([...LINES, { key: 'tillNow', amount: -946_647 }]);
  });

  it('ends in 0 with what the floor adds everywhere else', async () => {
    expect((await loadBarSummary(db, CLUB, RANGE, TODAY)).tillBridge)
      .toEqual([...LINES, { key: 'other', amount: 946_647 }, { key: 'tillNow', amount: 0 }]);
  });

  it('is the same bridge with or without the option while the till is above zero', async () => {
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => TILL_FLOWS[date] ?? null);
    reads.moves.mockResolvedValue(COLLECTED_MOVES);
    reads.balances.mockResolvedValue(balances(2_553_353));
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY, { tillShortfall: true })).toEqual(await loadBarSummary(db, CLUB, RANGE, TODAY));
  });
});

describe('the till line on its own', () => {
  it('a failed period read leaves the till line, and the bridge from the figures a page already has', async () => {
    reads.rows.mockResolvedValue({ data: null, error: { message: 'snapshot failed' } });
    reads.reserveMoves.mockRejectedValue(new Error('moves failed'));
    await expect(loadBarSummary(db, CLUB, RANGE, TODAY)).rejects.toThrow();
    // The Dashboard and the bar money details read the till by itself: one RPC, never the period.
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(2_553_353);
    const period = buildBarSummary({ stockRows: ROWS.stockTotalRows, purchaseRows: ROWS.purchaseRows, expenseRows: ROWS.expenseRows, reserveMoves: MOVES, shortageSalaryRows: [] });
    expect((await loadBarTillBridge(db, CLUB, { range: RANGE, period, tillNow: 2_553_353 }, TODAY))?.at(-1)).toEqual({ key: 'tillNow', amount: 2_553_353 });
  });

  it('a failed bridge read leaves the till line and the bridge from profit to money left', async () => {
    reads.flows.mockRejectedValue(new Error('breakdown failed'));
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(2_553_353);
    const result = await loadBarSummary(db, CLUB, RANGE, TODAY);
    expect(result.tillNow).toBe(2_553_353);
    expect(result.tillBridge).toBeNull();
    expect(result.period.bridge.at(-1)).toEqual({ key: 'moneyLeft', amount: 1_489_862 });
    reads.flows.mockImplementation(async (_db: unknown, _club: string, date: string) => TILL_FLOWS[date] ?? null);
    reads.moves.mockRejectedValue(new Error('moves failed'));
    expect(await loadBarSummary(db, CLUB, RANGE, TODAY)).toMatchObject({ tillNow: 2_553_353, tillBridge: null, period: { moneyLeft: 1_489_862 } });
  });
});

describe('loadBarTillNow', () => {
  it('is the one till read, re-exported for Reports', async () => {
    expect(reportsBarTillNow).toBe(loadBarTillNow);
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(2_553_353);
  });

  it('is one read even when the till shows 0: never the shortfall\'s', async () => {
    reads.balances.mockResolvedValue(balances(0));
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(0);
    expect(reads.balances).toHaveBeenCalledTimes(1);
    expect(reads.flows).not.toHaveBeenCalled();
  });

  it('is the till as shown, every stock purchase off on its own day, not what a collection may take (225)', async () => {
    // What can be collected still adds back the 1 000 000 bought after the last count (205).
    expect(balances(2_553_353).bar.till).toBe(3_553_353);
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(2_553_353);
  });
});
