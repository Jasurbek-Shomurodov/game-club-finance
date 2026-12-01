import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchEntryCollectMarks } from './entryCollectMarks';

/** A client whose `money_collections` reads answer `results` in order, recording each read's filters. */
const client = (...results: Array<{ data?: unknown; error?: unknown } | Error>) => {
  const reads: Array<{ table: string; columns: string; eq: [string, unknown][]; in: [string, unknown[]][] }> = [];
  const from = vi.fn((table: string) => {
    const read = { table, columns: '', eq: [] as [string, unknown][], in: [] as [string, unknown[]][] };
    reads.push(read);
    const builder = {
      select(columns: string) { read.columns = columns; return builder; },
      eq(column: string, value: unknown) { read.eq.push([column, value]); return builder; },
      in(column: string, values: unknown[]) {
        read.in.push([column, values]);
        const result = results.shift() ?? { data: [] };
        return result instanceof Error
          ? Promise.reject(result)
          : Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
      },
    };
    return builder;
  });
  return { supabase: { from } as unknown as SupabaseClient, from, reads };
};

describe('fetchEntryCollectMarks', () => {
  it('asks nothing for no ids', async () => {
    const { supabase, from } = client();
    expect(await fetchEntryCollectMarks(supabase, 'club', [])).toEqual({});
    expect(from).not.toHaveBeenCalled();
  });

  it('reads the ids once each, scoped to the club, and answers what each stored one collected', async () => {
    const { supabase, reads } = client({ data: [{ request_id: 'a', amount: 1_200_000 }, { request_id: 'c', amount: '270000' }, { request_id: 'b', amount: null }] });
    expect(await fetchEntryCollectMarks(supabase, 'club', ['a', 'b', 'a', 'c'])).toEqual({ a: 1_200_000, b: 0, c: 270_000 });
    expect(reads).toEqual([{ table: 'money_collections', columns: 'request_id,amount', eq: [['club_id', 'club']], in: [['request_id', ['a', 'b', 'c']]] }]);
  });

  it('answers none before migration 169, on a refusal or a failure', async () => {
    const missing = { code: 'PGRST205', message: 'Could not find the table public.money_collections' };
    expect(await fetchEntryCollectMarks(client({ error: missing }).supabase, 'club', ['a'])).toEqual({});
    expect(await fetchEntryCollectMarks(client({ error: { code: '42501' } }).supabase, 'club', ['a'])).toEqual({});
    expect(await fetchEntryCollectMarks(client(new Error('offline')).supabase, 'club', ['a'])).toEqual({});
  });

  it('reads at most 100 ids at a time', async () => {
    const ids = Array.from({ length: 250 }, (_, n) => `id-${n}`);
    const { supabase, reads } = client({ data: [{ request_id: 'id-1', amount: 5 }] }, { data: [] }, { data: [{ request_id: 'id-240', amount: 7 }] });
    expect(await fetchEntryCollectMarks(supabase, 'club', ids)).toEqual({ 'id-1': 5, 'id-240': 7 });
    expect(reads.map((read) => read.in[0][1].length)).toEqual([100, 100, 50]);
  });
});
