import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteReserveEntry, depositToReserve, fetchReserveHoldings, fetchReserveSumsOn, reserveErrorCode, returnFromReserve } from './ownerReserve';

const client = (result: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(() => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }));
  return { supabase: { rpc } as unknown as SupabaseClient, rpc };
};
const move = { id: 'id', month: '2026-11', source: 'game_club' as const, method: 'cash' as const, amount: 500_000, comment: '  For new PCs ' };

describe('reserve RPC wrappers', () => {
  it('sends a Game Club deposit to 198 and a Bar deposit to 201, with the month as its first day and the note trimmed', async () => {
    const { supabase, rpc } = client({});
    expect(await depositToReserve(supabase, 'club', move)).toEqual({ failure: null, created: true });
    expect(rpc).toHaveBeenCalledWith('deposit_owner_profit_to_reserve', {
      p_club_id: 'club', p_id: 'id', p_period_month: '2026-11-01', p_payment_method: 'cash', p_amount: 500_000, p_comment: 'For new PCs', p_date: null,
    });
    await depositToReserve(supabase, 'club', { ...move, source: 'bar', method: null, date: '2026-11-11' });
    expect(rpc).toHaveBeenLastCalledWith('deposit_bar_profit_to_reserve', {
      p_club_id: 'club', p_id: 'id', p_period_month: '2026-11-01', p_amount: 500_000, p_comment: 'For new PCs', p_date: '2026-11-11',
    });
    await returnFromReserve(supabase, 'club', { ...move, source: 'bar', comment: '' });
    expect(rpc).toHaveBeenLastCalledWith('return_owner_reserve', expect.objectContaining({ p_source: 'bar', p_payment_method: null, p_comment: null }));
  });

  it('sends the day the money moved, and falls back to the till-only RPC before migration 198', async () => {
    const { supabase, rpc } = client({});
    await depositToReserve(supabase, 'club', { ...move, date: '2026-11-11' });
    expect(rpc).toHaveBeenLastCalledWith('deposit_owner_profit_to_reserve', expect.objectContaining({ p_date: '2026-11-11' }));

    const missing = { code: 'PGRST202', message: 'Could not find the function public.deposit_owner_profit_to_reserve' };
    const old = vi.fn()
      .mockResolvedValueOnce({ data: null, error: missing })
      .mockResolvedValueOnce({ data: true, error: null });
    const result = await depositToReserve({ rpc: old } as unknown as SupabaseClient, 'club', { ...move, date: '2026-11-11' });
    expect(result).toEqual({ failure: null, created: true });
    expect(old).toHaveBeenLastCalledWith('move_owner_profit_to_reserve', expect.objectContaining({ p_source: 'game_club', p_date: '2026-11-11' }));
  });

  it('falls back to the till-only RPC for the Bar before migration 201', async () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function public.deposit_bar_profit_to_reserve' };
    const old = vi.fn()
      .mockResolvedValueOnce({ data: null, error: missing })
      .mockResolvedValueOnce({ data: true, error: null });
    const result = await depositToReserve({ rpc: old } as unknown as SupabaseClient, 'club', { ...move, source: 'bar', method: null });
    expect(result).toEqual({ failure: null, created: true });
    expect(old).toHaveBeenLastCalledWith('move_owner_profit_to_reserve', expect.objectContaining({ p_source: 'bar', p_payment_method: null }));
  });

  it('maps database refusals to what the page says', async () => {
    expect((await depositToReserve(client({ error: { hint: 'reserve_exceeds_available' } }).supabase, 'club', move)).failure).toBe('exceeds_available');
    expect(await depositToReserve(client({ data: false }).supabase, 'club', move)).toEqual({ failure: null, created: false });
    expect(await deleteReserveEntry(client({ error: { hint: 'reserve_already_used' } }).supabase, 'club', 'id')).toBe('already_used');
    expect(await deleteReserveEntry(client({ error: { code: '42501' } }).supabase, 'club', 'id')).toBe('forbidden');
    expect(reserveErrorCode({ hint: 'reserve_insufficient' }, 'x')).toBe('insufficient');
    // 194: the same id sent again with another amount or day.
    expect(reserveErrorCode({ code: 'P0001', hint: 'reserve_request_reused', message: 'This request has already been used for a different reserve entry.' }, 'x')).toBe('request_reused');
    expect(reserveErrorCode({ hint: 'INSUFFICIENT_BALANCE', message: 'Insufficient payment method balance: card would be negative by 1877000.00' }, 'x')).toBe('day_balance');
    expect(reserveErrorCode({ code: 'PGRST202', message: 'Could not find the function public.x' }, 'x')).toBe('migration_required');
    expect(reserveErrorCode({ code: 'XX000' }, 'x')).toBe('failed');
  });

  it('reads holdings as numbers, and nothing for non-owners', async () => {
    const holdings = await fetchReserveHoldings(client({ data: {
      game_club: { total: '750000', cash: '450000', terminal: '300000', card: 0, playstation: 0 }, bar: { total: '0' },
    } }).supabase, 'club');
    expect(holdings).toEqual({ sums: 750_000, game_club: { total: 750_000, cash: 450_000, terminal: 300_000, card: 0, playstation: 0 }, bar: { total: 0 } });
    expect(await fetchReserveHoldings(client({ error: { code: '42501' } }).supabase, 'club')).toBeNull();
  });

  it('reads nothing when the RPC answers without a payload', async () => {
    const { supabase, rpc } = client({ data: null });
    expect(await fetchReserveHoldings(supabase, 'club')).toBeNull();
    expect(rpc).toHaveBeenCalledWith('get_owner_reserve_balances', { p_club_id: 'club' });
  });

  it('counts a side or method missing from the payload as holding nothing', async () => {
    expect(await fetchReserveHoldings(client({ data: { game_club: { total: '450000', cash: 450_000 } } }).supabase, 'club'))
      .toEqual({ sums: 450_000, game_club: { total: 450_000, cash: 450_000, terminal: 0, card: 0, playstation: 0 }, bar: { total: 0 } });
    expect(await fetchReserveHoldings(client({ data: { bar: { total: '120000' } } }).supabase, 'club'))
      .toEqual({ sums: 120_000, game_club: { total: 0, cash: 0, terminal: 0, card: 0, playstation: 0 }, bar: { total: 120_000 } });
  });

  it('reads the reserve sums as one pot from 155, both sides and no dollars', async () => {
    const holdings = await fetchReserveHoldings(client({ data: {
      sums: '900000', game_club: { total: '1200000', cash: '400000', usd: '500000' }, bar: { total: '200000' },
    } }).supabase, 'club');
    expect(holdings?.sums).toBe(900_000);
    expect(holdings?.game_club.total).toBe(700_000);
  });

  it('deletes an entry through the RPC scoped to the club', async () => {
    const { supabase, rpc } = client({});
    expect(await deleteReserveEntry(supabase, 'club', 'entry-1')).toBeNull();
    expect(rpc).toHaveBeenCalledWith('delete_owner_reserve_entry', { p_club_id: 'club', p_entry_id: 'entry-1' });
  });

  it('reports a missing migration and an overdrawn return', async () => {
    expect((await depositToReserve(client({ error: { code: 'PGRST202', message: 'not found' } }).supabase, 'club', move)).failure).toBe('migration_required');
    expect((await returnFromReserve(client({ error: { hint: 'reserve_insufficient' } }).supabase, 'club', move)).failure).toBe('insufficient');
  });

  it('reads the sums held on a day as a number, and nothing when refused or missing', async () => {
    const { supabase, rpc } = client({ data: '1250000' });
    expect(await fetchReserveSumsOn(supabase, 'club', '2026-10-31')).toBe(1_250_000);
    expect(rpc).toHaveBeenCalledWith('get_owner_reserve_sums_on', { p_club_id: 'club', p_date: '2026-10-31' });
    expect(await fetchReserveSumsOn(client({ data: 0 }).supabase, 'club', '2026-10-31')).toBe(0);
    expect(await fetchReserveSumsOn(client({ error: { code: '42501' } }).supabase, 'club', '2026-10-31')).toBeNull();
    expect(await fetchReserveSumsOn(client({ error: { code: 'PGRST202' } }).supabase, 'club', '2026-10-31')).toBeNull();
  });
});
