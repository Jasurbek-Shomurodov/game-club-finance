import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { loadMoneySourceHoldings, loadMoneySourceReserve } from './moneySources';

/**
 * The money sources use case: the three reads the expense form, the salary
 * record form and Owner Profit make for "Paid from" (`useMoneySourceHoldings`),
 * with their arguments, and the holdings `moneySourceHeld` reads.
 */

const reads = vi.hoisted(() => ({ methodBalances: vi.fn(), collected: vi.fn(), reserve: vi.fn() }));
vi.mock('@/lib/supabase/expenseBalances', () => ({ fetchExpenseMethodBalances: reads.methodBalances }));
vi.mock('@/lib/supabase/moneyCollections', () => ({ fetchCollectionBalances: reads.collected }));
vi.mock('@/lib/supabase/ownerReserve', () => ({ fetchReserveHoldings: reads.reserve }));

const db = {} as SupabaseClient;
const BALANCES = { balances: { cash: 900_000, terminal: 0, card: 0, playstation: 0, usd: 12 }, usdRate: 12_800, usdCostRate: 12_500 };
const COLLECTED = parseCollectionBalances({ cash: { till: 0, collected: 4_538_000 }, terminal: { till: 0, collected: 14_514_000 }, bar: { till: 0, collected: 0 } });
const RESERVE = { sums: 2_000_000, game_club: { total: 2_000_000, cash: 2_000_000, terminal: 0, card: 0, playstation: 0, usd: 0 }, bar: { total: 0 } };

beforeEach(() => {
  reads.methodBalances.mockReset().mockResolvedValue(BALANCES);
  reads.collected.mockReset().mockResolvedValue(COLLECTED);
  reads.reserve.mockReset().mockResolvedValue(RESERVE);
});

describe('loadMoneySourceHoldings', () => {
  it('reads the month balances and collected money for the date, and the reserve now, for an owner', async () => {
    const result = await loadMoneySourceHoldings(db, 'club-1', '2026-12-14', { isOwner: true });
    expect(reads.methodBalances).toHaveBeenCalledWith(db, 'club-1', '2026-12-14');
    expect(reads.collected).toHaveBeenCalledWith(db, 'club-1', '2026-12-14');
    expect(reads.reserve).toHaveBeenCalledWith(db, 'club-1');
    expect(result).toEqual({
      methodBalances: BALANCES,
      collected: COLLECTED,
      reserve: RESERVE,
      holdings: { date: '2026-12-14', methodLeft: BALANCES.balances, collected: COLLECTED, reserveSums: 2_000_000 },
    });
  });

  it('never reads the reserve for a member', async () => {
    const result = await loadMoneySourceHoldings(db, 'club-1', '2026-12-14', { isOwner: false });
    expect(reads.reserve).not.toHaveBeenCalled();
    expect(reads.collected).toHaveBeenCalledWith(db, 'club-1', '2026-12-14');
    expect(result.reserve).toBeNull();
    expect(result.holdings.reserveSums).toBeNull();
    expect(await loadMoneySourceReserve(db, 'club-1', { isOwner: false })).toBeNull();
  });

  it('keeps a read that is not there yet (before its migration) as null, so nothing is limited', async () => {
    reads.methodBalances.mockResolvedValue(null);
    reads.collected.mockResolvedValue(null);
    const result = await loadMoneySourceHoldings(db, 'club-1', '2026-12-14', { isOwner: true });
    expect(result.holdings).toEqual({ date: '2026-12-14', methodLeft: null, collected: null, reserveSums: 2_000_000 });
  });

  it('rejects what a read rejects', async () => {
    reads.collected.mockRejectedValue(new Error('Not authorized for this club.'));
    await expect(loadMoneySourceHoldings(db, 'club-1', '2026-12-14', { isOwner: false })).rejects.toThrow('Not authorized for this club.');
  });
});
