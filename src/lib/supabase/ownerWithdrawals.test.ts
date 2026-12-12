import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  isSureWithdrawalRefusal,
  isWithdrawalRequestReusedError,
  ownerWithdrawalRequestKey,
  ownerWithdrawalRpc,
  recordOwnerWithdrawal,
  type OwnerWithdrawalInput,
} from './ownerWithdrawals';

const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient;
const method: OwnerWithdrawalInput = { kind: 'method', clubId: 'club', month: '2026-12', paymentMethod: 'cash', amount: 50_000, comment: 'took it home' };

describe('ownerWithdrawalRpc', () => {
  it('names the RPC and the arguments each kind of withdrawal is saved with', () => {
    expect(ownerWithdrawalRpc(method)).toEqual({
      name: 'withdraw_owner_game_club_money_by_method',
      params: { p_club_id: 'club', p_period_month: '2026-12-01', p_payment_method: 'cash', p_amount: 50_000, p_comment: 'took it home' },
    });
    expect(ownerWithdrawalRpc({ kind: 'all_by_method', clubId: 'club', month: '2026-12', amount: 1, comment: null }).name)
      .toBe('withdraw_owner_money_all_by_method');
    expect(ownerWithdrawalRpc({ kind: 'month', clubId: 'club', month: '2026-12', source: 'bar', amount: 1, comment: null }))
      .toEqual({ name: 'withdraw_owner_money_for_month', params: { p_club_id: 'club', p_period_month: '2026-12-01', p_source: 'bar', p_amount: 1, p_comment: null } });
    expect(ownerWithdrawalRpc({ kind: 'collected', clubId: 'club', month: '2026-12', line: 'bar', amount: 1, comment: null, date: '2026-12-10' }).params)
      .toMatchObject({ p_payment_method: 'bar', p_date: '2026-12-10', p_period_month: '2026-12-01' });
    expect(ownerWithdrawalRpc({ kind: 'reserve', clubId: 'club', amount: 1, comment: null }))
      .toEqual({ name: 'withdraw_owner_money_from_reserve', params: { p_club_id: 'club', p_amount: 1, p_comment: null } });
  });

  it('gives the same form fill the same key and a changed one another', () => {
    expect(ownerWithdrawalRequestKey(method)).toBe(ownerWithdrawalRequestKey({ ...method }));
    expect(ownerWithdrawalRequestKey(method)).not.toBe(ownerWithdrawalRequestKey({ ...method, amount: 50_001 }));
    expect(ownerWithdrawalRequestKey(method)).not.toBe(ownerWithdrawalRequestKey({ ...method, clubId: 'other' }));
  });
});

describe('recordOwnerWithdrawal', () => {
  it('sends the request id once when the database has migration 222', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    await expect(recordOwnerWithdrawal(client(rpc), method, 'request')).resolves.toEqual({ error: null, rpcName: 'withdraw_owner_game_club_money_by_method' });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]).toEqual(['withdraw_owner_game_club_money_by_method', expect.objectContaining({ p_request_id: 'request', p_amount: 50_000 })]);
  });

  it('falls back to the older signature without the id when the overload is missing', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.withdraw_owner_money_from_reserve' } })
      .mockResolvedValueOnce({ data: null, error: null });
    const reserve: OwnerWithdrawalInput = { kind: 'reserve', clubId: 'club', amount: 1000, comment: 'took it home' };
    await expect(recordOwnerWithdrawal(client(rpc), reserve, 'request')).resolves.toEqual({ error: null, rpcName: 'withdraw_owner_money_from_reserve' });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1]).not.toHaveProperty('p_request_id');
  });

  it('returns a refusal as it is, without a second call', async () => {
    const refusal = { code: '23514', message: 'Withdrawal exceeds available profit' };
    const rpc = vi.fn().mockResolvedValue({ data: null, error: refusal });
    await expect(recordOwnerWithdrawal(client(rpc), method, 'request')).resolves.toEqual({ error: refusal, rpcName: 'withdraw_owner_game_club_money_by_method' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('withdrawal errors', () => {
  it('tells a sure refusal from a lost answer', () => {
    expect(isSureWithdrawalRefusal({ code: '23514' })).toBe(true);
    expect(isSureWithdrawalRefusal({ code: 'P0001' })).toBe(true);
    expect(isSureWithdrawalRefusal({ code: '' })).toBe(false);
    expect(isSureWithdrawalRefusal(null)).toBe(false);
  });

  it('recognises an id used for a different withdrawal', () => {
    expect(isWithdrawalRequestReusedError({ hint: 'withdrawal_request_reused' })).toBe(true);
    expect(isWithdrawalRequestReusedError({ message: 'This request has already been used for a different withdrawal.' })).toBe(true);
    expect(isWithdrawalRequestReusedError({ hint: 'reserve_insufficient' })).toBe(false);
    expect(isWithdrawalRequestReusedError(null)).toBe(false);
  });
});
