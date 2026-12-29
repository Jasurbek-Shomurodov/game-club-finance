import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectedMoneyMove, CollectionBalances } from '@/lib/calculations/collectedMoney';
import { barShareReadDates, collectedHeldByLine, type BarShareReads } from '@/lib/calculations/ownerWithdrawalPools';
import {
  EMPTY_COLLECTED_MONEY,
  NO_MONEY_WHEREABOUTS_READS,
  loadBarShareReads,
  loadBarTillNow,
  loadCollectedMoney,
  readMoneyWhereabouts,
} from './moneyWhereabouts';

/**
 * The collected money use case: the reads Reports, the Collected page and
 * Owner Profit made themselves, through the same readers, in the same number.
 * The figures are `moneyWhereaboutsView.ts`'s, whose golden test holds them to
 * the old surface code.
 */

const reads = vi.hoisted(() => ({
  moves: vi.fn(),
  balances: vi.fn(),
  categories: vi.fn(),
  names: vi.fn(),
  till: vi.fn(),
  reserveSums: vi.fn(),
  flows: vi.fn(),
}));
vi.mock('@/lib/supabase/moneyCollections', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/moneyCollections')>(),
  fetchCollectedMoneyMoves: reads.moves,
  fetchCollectionBalances: reads.balances,
  fetchExpenseCategories: reads.categories,
}));
vi.mock('@/lib/supabase/profileNames', () => ({ fetchProfileNames: reads.names }));
vi.mock('@/lib/supabase/barTillBreakdown', () => ({ fetchBarTillBreakdown: reads.flows }));
vi.mock('./moneyReport', () => ({ loadTillBalance: reads.till }));
vi.mock('./reserve', () => ({ loadReserveSumsOn: reads.reserveSums }));

const db = {} as SupabaseClient;
const CLUB = 'club-1';
const TODAY = '2026-12-13';
const NO_FLOWS = { carriedIn: 0, sales: 0, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0 };

const balances = (barTill: number, barCollected: number, monthSales = 0): CollectionBalances => ({
  cash: { till: 10, collected: 20 },
  terminal: { till: 0, collected: 0 },
  card: { till: 0, collected: 0 },
  playstation: { till: 0, collected: 0 },
  bar: { till: barTill, shownTill: barTill, collected: barCollected, collectedSpendable: barCollected, monthSales },
});

const move = (values: Partial<CollectedMoneyMove>): CollectedMoneyMove => ({
  kind: 'collect', id: 'c1', date: '2026-12-02', method: 'cash', amount: 100, comment: null, createdBy: 'u1', createdAt: '2026-12-02T09:00:00Z', ...values,
});

beforeEach(() => {
  for (const read of Object.values(reads)) read.mockReset();
  reads.balances.mockResolvedValue(balances(5_000, 1_700));
  reads.till.mockResolvedValue({ methods: {}, collectedMoves: [] });
  reads.reserveSums.mockResolvedValue(900_000);
  reads.flows.mockResolvedValue(NO_FLOWS);
});

describe('readMoneyWhereabouts (Reports)', () => {
  it('reads the reserve on the whereabouts day for owners, no till balance for a period that already is it, and the bar till today', async () => {
    const result = await readMoneyWhereabouts(db, CLUB, { period: { from: '2026-12-01', to: '2026-12-31' }, businessToday: TODAY, reserve: true });
    expect(reads.reserveSums).toHaveBeenCalledWith(db, CLUB, { day: TODAY, businessToday: TODAY });
    expect(reads.till).not.toHaveBeenCalled();
    expect(reads.balances).toHaveBeenCalledTimes(1);
    expect(reads.balances).toHaveBeenCalledWith(db, CLUB, TODAY);
    expect(result).toEqual({ reserveSums: 900_000, tillBalance: null, barMoneyNow: { till: 5_000, collected: 1_700, shortfall: 0 }, barTillOnBalanceDay: 5_000, barCollectedOnBalanceDay: 1_700 });
  });

  it('reads the till balance from the 1st of an earlier whereabouts day\'s month, no reserve for a member, and no bar line on an earlier day', async () => {
    const tillBalance = { methods: { cash: { left: 1 } }, collectedMoves: [move({})] };
    reads.till.mockResolvedValue(tillBalance);
    const result = await readMoneyWhereabouts(db, CLUB, { period: { from: '2026-11-10', to: '2026-11-20' }, businessToday: TODAY, reserve: false });
    expect(reads.till).toHaveBeenCalledWith(db, CLUB, { from: '2026-11-01', to: '2026-11-20' });
    expect(reads.reserveSums).not.toHaveBeenCalled();
    // The bar's cash is still today's: "Bar money now" shows it whatever the period.
    expect(reads.balances).toHaveBeenCalledWith(db, CLUB, TODAY);
    expect(result).toEqual({ reserveSums: null, tillBalance, barMoneyNow: { till: 5_000, collected: 1_700, shortfall: 0 }, barTillOnBalanceDay: null, barCollectedOnBalanceDay: null });
  });

  it('reads an unknown bar till for a club with no bar activity, before 169 and on a failed read; a failed till balance rejects', async () => {
    const period = { from: '2026-12-01', to: TODAY };
    for (const answer of [Promise.resolve(balances(0, 0)), Promise.resolve(null), Promise.reject(new Error('down'))]) {
      reads.balances.mockReturnValueOnce(answer);
      expect(await readMoneyWhereabouts(db, CLUB, { period, businessToday: TODAY, reserve: false }))
        .toMatchObject({ barMoneyNow: null, barTillOnBalanceDay: null, barCollectedOnBalanceDay: null });
    }
    expect(reads.flows).not.toHaveBeenCalled();
    // A bar that only sold this month still has a till to show.
    reads.balances.mockResolvedValueOnce(balances(0, 0, 40_000));
    expect(await readMoneyWhereabouts(db, CLUB, { period, businessToday: TODAY, reserve: false }))
      .toMatchObject({ barMoneyNow: { till: 0, collected: 0, shortfall: 0 }, barTillOnBalanceDay: 0, barCollectedOnBalanceDay: 0 });
    reads.till.mockRejectedValue(new Error('snapshot down'));
    await expect(readMoneyWhereabouts(db, CLUB, { period: { from: '2026-12-05', to: TODAY }, businessToday: TODAY, reserve: false })).rejects.toThrow('snapshot down');
    expect(NO_MONEY_WHEREABOUTS_READS).toEqual({ tillBalance: null, reserveSums: null, barMoneyNow: null, barTillOnBalanceDay: null, barCollectedOnBalanceDay: null });
  });

  it("passes the till's shortfall on for any period, and With the admin's Bar till line stays the till shown, 0", async () => {
    reads.balances.mockResolvedValue(balances(0, 3_117_348));
    reads.flows.mockResolvedValue({ ...NO_FLOWS, sales: 1_000_000, purchases: 2_079_586 });
    const barMoneyNow = { till: 0, collected: 3_117_348, shortfall: 1_079_586 };
    expect(await readMoneyWhereabouts(db, CLUB, { period: { from: '2026-12-01', to: '2026-12-31' }, businessToday: TODAY, reserve: false }))
      .toMatchObject({ barMoneyNow, barTillOnBalanceDay: 0, barCollectedOnBalanceDay: 3_117_348 });
    expect(await readMoneyWhereabouts(db, CLUB, { period: { from: '2026-11-10', to: '2026-11-20' }, businessToday: TODAY, reserve: false }))
      .toMatchObject({ barMoneyNow, barTillOnBalanceDay: null, barCollectedOnBalanceDay: null });
  });
});

describe('loadBarTillNow (the till on Reports\' card and the bar money details line)', () => {
  it('reads the bar till today when the bar is collectable, and null with no bar activity, before 169 or on a failed read', async () => {
    reads.balances.mockResolvedValueOnce(balances(3_653_353, 0));
    expect(await loadBarTillNow(db, CLUB, TODAY)).toBe(3_653_353);
    expect(reads.balances).toHaveBeenCalledWith(db, CLUB, TODAY);
    for (const answer of [Promise.resolve(balances(0, 0)), Promise.resolve(null), Promise.reject(new Error('down'))]) {
      reads.balances.mockReturnValueOnce(answer);
      expect(await loadBarTillNow(db, CLUB, TODAY)).toBeNull();
    }
  });

  it('gives the same till as Reports\' "Bar money now" for the same club, whatever period Reports shows', async () => {
    reads.balances.mockResolvedValue(balances(3_653_353, 120_000));
    const detailsLine = await loadBarTillNow(db, CLUB, TODAY);
    for (const period of [{ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-11-10', to: '2026-11-20' }]) {
      const reportsCard = (await readMoneyWhereabouts(db, CLUB, { period, businessToday: TODAY, reserve: false })).barMoneyNow?.till;
      expect(reportsCard).toBe(detailsLine);
    }
  });
});

describe('loadCollectedMoney (the Collected page)', () => {
  const moves = [
    move({ id: 'c0', date: '2026-12-05', method: 'bar', createdBy: 'u3' }),
    move({ kind: 'expense', id: 'e-before', date: '2026-12-31', amount: -10 }),
    move({ kind: 'expense', id: 'e1', date: '2027-01-03', amount: -10, createdBy: null }),
    move({ kind: 'expense', id: 'e-bar', date: '2027-01-03', method: 'bar', amount: -10 }),
  ];

  it('reads the moves from the earlier of the month\'s 1st and the bar\'s start, then the names and the period\'s Game Club expense categories', async () => {
    reads.moves.mockResolvedValue(moves);
    reads.names.mockResolvedValue(new Map([['u1', 'Ali']]));
    reads.categories.mockResolvedValue(new Map([['e1', 'rent']]));
    const rows = await loadCollectedMoney(db, CLUB, { from: '2027-01-01', to: '2027-01-13' });
    expect(reads.moves).toHaveBeenCalledWith(db, CLUB, '2026-12-01', '2027-01-13');
    expect(reads.names).toHaveBeenCalledWith(db, ['u3', 'u1', 'u1']);
    expect(reads.categories).toHaveBeenCalledWith(db, CLUB, ['e1']);
    expect(rows).toEqual({ moves, names: new Map([['u1', 'Ali']]), categories: new Map([['e1', 'rent']]) });
  });

  it('a superseded load stops after the moves', async () => {
    reads.moves.mockResolvedValue(moves);
    expect(await loadCollectedMoney(db, CLUB, { from: '2027-01-01', to: '2027-01-13' }, { isCurrent: () => false })).toBe(EMPTY_COLLECTED_MONEY);
    expect(reads.names).not.toHaveBeenCalled();
    expect(reads.categories).not.toHaveBeenCalled();
  });
});

describe('loadBarShareReads (Owner Profit)', () => {
  /** MoneyTakenPage.tsx `loadBarShare` on 13 December 2026 (HEAD 38abd0e), verbatim, with its client and reader bound. */
  async function oldLoadBarShare(supabase: SupabaseClient, selectedClubId: string, barShareDates: ReturnType<typeof barShareReadDates>, fetchCollectionBalances: typeof reads.balances): Promise<BarShareReads> {
    const barHeld = async (date: string) => collectedHeldByLine(await fetchCollectionBalances(supabase, selectedClubId, date))?.bar ?? 0;
    const [heldToday, takeable] = await Promise.all([
      barShareDates.today ? barHeld(barShareDates.today) : null,
      Promise.all(barShareDates.months.map(({ date }) => barHeld(date))),
    ]);
    return { heldToday, takeableByMonth: Object.fromEntries(barShareDates.months.map(({ month }, index) => [month, takeable[index]])) };
  }

  it.each(['2026-12', '2027-01', '2027-03', '2027-04'])('reads one balance per date and gives what the page computed, for %s', async (month) => {
    const byDate = (date: string) => (date.endsWith('-31') ? null : balances(0, Number(date.slice(5, 7)) * 1_000 + Number(date.slice(8))));
    reads.balances.mockImplementation(async (_db: unknown, _club: string, date: string) => byDate(date));
    const dates = barShareReadDates(month, '2027-04-13');
    const result = await loadBarShareReads(db, CLUB, dates);
    const calls = reads.balances.mock.calls.length;
    expect(calls).toBe(dates.months.length + (dates.today ? 1 : 0));
    expect(result).toEqual(await oldLoadBarShare(db, CLUB, dates, reads.balances));
  });

  it('rejects a failed read', async () => {
    reads.balances.mockRejectedValue(new Error('down'));
    await expect(loadBarShareReads(db, CLUB, barShareReadDates('2027-01', '2027-04-13'))).rejects.toThrow('down');
  });
});
