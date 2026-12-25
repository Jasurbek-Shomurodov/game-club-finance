import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchBarTillBreakdown } from './barTillBreakdown';

const client = (result: { data: unknown; error: { code?: string; message: string } | null }) => {
  const rpc = vi.fn(() => Promise.resolve(result));
  return { supabase: { rpc } as unknown as SupabaseClient, rpc };
};

describe('fetchBarTillBreakdown', () => {
  it('reads the bar till\'s flows (217), is null before 217 and throws otherwise', async () => {
    const { supabase, rpc } = client({
      data: { sales: 900, purchases: 100, purchases_uncounted: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 50, counted_through: null },
      error: null,
    });
    expect(await fetchBarTillBreakdown(supabase, 'c', '2026-12-12')).toEqual({
      carriedIn: 0, sales: 900, purchases: 100, expenses: 0, reserve: 0, withdrawals: 0, collected: 50,
    });
    expect(rpc).toHaveBeenCalledWith('get_bar_till_breakdown', { p_club_id: 'c', p_date: '2026-12-12' });
    // Migration 234's key.
    expect(await fetchBarTillBreakdown(client({ data: { carried_in: 700, sales: 900 }, error: null }).supabase, 'c', 'd')).toMatchObject({ carriedIn: 700, sales: 900 });
    const missing = { code: 'PGRST202', message: 'Could not find the function public.get_bar_till_breakdown in the schema cache' };
    expect(await fetchBarTillBreakdown(client({ data: null, error: missing }).supabase, 'c', 'd')).toBeNull();
    await expect(fetchBarTillBreakdown(client({ data: null, error: { message: 'boom' } }).supabase, 'c', 'd')).rejects.toThrow('boom');
  });
});
