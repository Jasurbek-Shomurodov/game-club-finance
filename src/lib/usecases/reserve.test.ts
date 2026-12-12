import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { EMPTY_RESERVE_LEDGERS, type ReserveLedgers } from '@/lib/repositories/reserve';
import { emptyReserve, loadReserve, loadReserveSumsOn } from './reserve';

/**
 * The reserve use case: the strict or lenient repository read the surfaces
 * made themselves, then `buildReserveView` (whose golden test holds it to the
 * old surface code), and Reports' choice between the two balance RPCs.
 */

const reads = vi.hoisted(() => ({ strict: vi.fn(), lenient: vi.fn() }));
vi.mock('@/lib/repositories/reserve', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/repositories/reserve')>(),
  fetchReserveLedgers: reads.strict,
  fetchReserveLedgersLenient: reads.lenient,
}));

const LEDGERS: ReserveLedgers = {
  ...EMPTY_RESERVE_LEDGERS,
  reserveSupported: true,
  reserveEntries: [
    { id: 'r1', club_id: 'club-1', kind: 'deposit', period_month: '2026-11-01', source: 'game_club', payment_method: 'cash', amount: 400_000, comment: null, collection_date: null, entry_date: '2026-11-05', created_by: 'u', created_at: '2026-11-05T09:00:00Z' },
    { id: 'r2', club_id: 'club-1', kind: 'deposit', period_month: '2026-12-01', source: 'bar', payment_method: null, amount: 50_000, comment: null, collection_date: null, entry_date: '2026-12-02', created_by: 'u', created_at: '2026-12-02T09:00:00Z' },
  ],
  reserveExpenses: [{ id: 'e1', date: '2026-11-16', amount: 300_000, payment_source: 'game_club', payment_method: 'cash', category: 'equipment', comment: null, created_at: '2026-11-16T09:00:00Z' }],
};

const db = {} as SupabaseClient;

beforeEach(() => {
  reads.strict.mockReset().mockResolvedValue(LEDGERS);
  reads.lenient.mockReset().mockResolvedValue(LEDGERS);
});

describe('loadReserve', () => {
  it('reads leniently by default (Reserve page, assistant) and computes the view at the business date', async () => {
    const reserve = await loadReserve(db, 'club-1', { throughDate: '2026-12-13' });
    expect(reads.lenient).toHaveBeenCalledWith(db, 'club-1', '2026-12-13');
    expect(reads.strict).not.toHaveBeenCalled();
    expect(reserve).toStrictEqual(buildReserveView(LEDGERS, { asOf: '2026-12-13' }));
    expect(reserve.sumsHeld).toBe(150_000);
  });

  it('reads strictly when asked (Dashboard, Telegram), through the business date, counting at another day', async () => {
    const reserve = await loadReserve(db, 'club-1', { throughDate: '2026-12-13', asOf: '2026-11-30' }, { strict: true });
    expect(reads.strict).toHaveBeenCalledWith(db, 'club-1', '2026-12-13');
    expect(reads.lenient).not.toHaveBeenCalled();
    expect(reserve.asOf).toBe('2026-11-30');
    // The December bar deposit is after the day: not in its figure.
    expect(reserve.on).toEqual({ sums: 100_000, usd: 0 });
    expect(reserve.monthMoves).toEqual({ in: 400_000, out: 300_000 });
  });

  it('rejects what the repository rejects', async () => {
    reads.strict.mockRejectedValue(new Error('purchases unavailable'));
    await expect(loadReserve(db, 'club-1', { throughDate: '2026-12-13' }, { strict: true })).rejects.toThrow('purchases unavailable');
  });

  it('a superseded load returns the empty reserve', async () => {
    await expect(loadReserve(db, 'club-1', { throughDate: '2026-12-13' }, { isCurrent: () => false }))
      .resolves.toStrictEqual(emptyReserve('2026-12-13'));
    expect(emptyReserve('2026-12-13')).toMatchObject({ supported: false, sumsHeld: 0, dollarsHeld: 0, on: { sums: 0, usd: 0 }, monthMoves: { in: 0, out: 0 } });
  });
});

describe('loadReserveSumsOn (Reports\' "In the reserve", REP-R21)', () => {
  function rpcDb(answers: Record<string, { data: unknown; error: unknown }>) {
    const rpc = vi.fn(async (name: string) => answers[name] ?? { data: null, error: null });
    return { db: { rpc } as unknown as SupabaseClient, rpc };
  }

  it('reads the balance now on the business today', async () => {
    const { db: client, rpc } = rpcDb({ get_owner_reserve_balances: { data: { sums: '1250000', game_club: {}, bar: {} }, error: null } });
    expect(await loadReserveSumsOn(client, 'club-1', { day: '2026-12-13', businessToday: '2026-12-13' })).toBe(1_250_000);
    expect(rpc).toHaveBeenCalledWith('get_owner_reserve_balances', { p_club_id: 'club-1' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('reads the balance on an earlier day (195)', async () => {
    const { db: client, rpc } = rpcDb({ get_owner_reserve_sums_on: { data: 900_000, error: null } });
    expect(await loadReserveSumsOn(client, 'club-1', { day: '2026-11-30', businessToday: '2026-12-13' })).toBe(900_000);
    expect(rpc).toHaveBeenCalledWith('get_owner_reserve_sums_on', { p_club_id: 'club-1', p_date: '2026-11-30' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('is unknown (null) for a member the database refuses', async () => {
    const refused = { data: null, error: { code: '42501', message: 'owners only' } };
    const { db: client } = rpcDb({ get_owner_reserve_balances: refused, get_owner_reserve_sums_on: refused });
    expect(await loadReserveSumsOn(client, 'club-1', { day: '2026-12-13', businessToday: '2026-12-13' })).toBeNull();
    expect(await loadReserveSumsOn(client, 'club-1', { day: '2026-11-30', businessToday: '2026-12-13' })).toBeNull();
  });
});
