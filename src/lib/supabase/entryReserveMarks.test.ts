import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchEntryReserveMarks } from './entryReserveMarks';

const client = (...results: Array<{ data?: unknown; error?: unknown } | Error>) => {
  const rpc = vi.fn();
  results.forEach((result) => {
    if (result instanceof Error) rpc.mockRejectedValueOnce(result);
    else rpc.mockResolvedValueOnce({ data: result.data ?? null, error: result.error ?? null });
  });
  return { supabase: { rpc } as unknown as SupabaseClient, rpc };
};

describe('fetchEntryReserveMarks', () => {
  it('asks nothing for no ids', async () => {
    const { supabase, rpc } = client();
    expect(await fetchEntryReserveMarks(supabase, 'club', [])).toEqual(new Set());
    expect(rpc).not.toHaveBeenCalled();
  });

  it('asks for the ids once each, scoped to the club, and answers the stored ones', async () => {
    const { supabase, rpc } = client({ data: ['a', 'c'] });
    expect(await fetchEntryReserveMarks(supabase, 'club', ['a', 'b', 'a', 'c'])).toEqual(new Set(['a', 'c']));
    expect(rpc).toHaveBeenCalledWith('get_entry_reserve_marks', { p_club_id: 'club', p_ids: ['a', 'b', 'c'] });
  });

  it('answers none before migration 196, on a refusal or a failure', async () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function public.get_entry_reserve_marks' };
    expect(await fetchEntryReserveMarks(client({ error: missing }).supabase, 'club', ['a'])).toEqual(new Set());
    expect(await fetchEntryReserveMarks(client({ error: { code: '42501' } }).supabase, 'club', ['a'])).toEqual(new Set());
    expect(await fetchEntryReserveMarks(client(new Error('offline')).supabase, 'club', ['a'])).toEqual(new Set());
  });

  it('asks at most 2000 ids a call', async () => {
    const ids = Array.from({ length: 2500 }, (_, n) => `id-${n}`);
    const { supabase, rpc } = client({ data: ['id-1'] }, { data: ['id-2400'] });
    expect(await fetchEntryReserveMarks(supabase, 'club', ids)).toEqual(new Set(['id-1', 'id-2400']));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect((rpc.mock.calls[0] as unknown as [string, { p_ids: string[] }])[1].p_ids).toHaveLength(2000);
    expect((rpc.mock.calls[1] as unknown as [string, { p_ids: string[] }])[1].p_ids).toHaveLength(500);
  });
});
