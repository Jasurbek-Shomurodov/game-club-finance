import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchSalaryExpenseKinds } from './salaryExpenseKinds';

type Result = { data?: unknown; error?: unknown } | Error;

/** A client whose reads of each table answer that table's results in order, recording each read's filters. */
const client = (results: { salary_entries?: Result[]; expenses?: Result[] }) => {
  const reads: Array<{ table: string; columns: string; filters: unknown[][] }> = [];
  const from = vi.fn((table: 'salary_entries' | 'expenses') => {
    const read = { table, columns: '', filters: [] as unknown[][] };
    reads.push(read);
    const answer = () => {
      const result = results[table]?.shift() ?? { data: [] };
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
    };
    const builder = {
      select(columns: string) { read.columns = columns; return builder; },
      eq(column: string, value: unknown) { read.filters.push(['eq', column, value]); return builder; },
      gte(column: string, value: unknown) { read.filters.push(['gte', column, value]); return builder; },
      lte(column: string, value: unknown) { read.filters.push(['lte', column, value]); return builder; },
      or(filter: string) { read.filters.push(['or', filter]); return builder; },
      limit(count: number) { read.filters.push(['limit', count]); return answer(); },
      in(column: string, values: unknown[]) { read.filters.push(['in', column, values]); return answer(); },
    };
    return builder;
  });
  return { supabase: { from } as unknown as SupabaseClient, reads };
};

describe('fetchSalaryExpenseKinds', () => {
  it('names the expenses of the period\'s advances and loans, scoped to the club', async () => {
    const { supabase, reads } = client({
      salary_entries: [{ data: [
        { id: 'entry-advance', is_advance: true, is_loan: false },
        { id: 'entry-loan', is_advance: false, is_loan: true },
      ] }],
      expenses: [{ data: [
        { id: 'expense-1', salary_entry_id: 'entry-advance' },
        { id: 'expense-2', salary_entry_id: 'entry-loan' },
        { id: 'expense-3', salary_entry_id: 'entry-unknown' },
      ] }],
    });

    expect(await fetchSalaryExpenseKinds(supabase, 'club', '2026-12-01', '2026-12-31'))
      .toEqual({ 'expense-1': 'advance', 'expense-2': 'loan' });
    expect(reads).toEqual([
      {
        table: 'salary_entries',
        columns: 'id,is_advance,is_loan',
        filters: [
          ['eq', 'club_id', 'club'], ['eq', 'kind', 'payment'],
          ['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-31'],
          ['or', 'is_advance.eq.true,is_loan.eq.true'], ['limit', 1000],
        ],
      },
      {
        table: 'expenses',
        columns: 'id,salary_entry_id',
        filters: [['eq', 'club_id', 'club'], ['in', 'salary_entry_id', ['entry-advance', 'entry-loan']]],
      },
    ]);
  });

  it('reads no expenses when the period has no advance or loan', async () => {
    const { supabase, reads } = client({ salary_entries: [{ data: [] }] });
    expect(await fetchSalaryExpenseKinds(supabase, 'club', '2026-12-01', '2026-12-31')).toEqual({});
    expect(reads.map((read) => read.table)).toEqual(['salary_entries']);
  });

  it('answers none before migration 197, on a refusal or a failure', async () => {
    const missing = { code: '42703', message: 'column salary_entries.is_advance does not exist' };
    const range = ['2026-12-01', '2026-12-31'] as const;
    expect(await fetchSalaryExpenseKinds(client({ salary_entries: [{ error: missing }] }).supabase, 'club', ...range)).toEqual({});
    expect(await fetchSalaryExpenseKinds(client({ salary_entries: [new Error('offline')] }).supabase, 'club', ...range)).toEqual({});
    const entries = { data: [{ id: 'entry', is_advance: true, is_loan: false }] };
    expect(await fetchSalaryExpenseKinds(client({ salary_entries: [entries], expenses: [{ error: { code: '42501' } }] }).supabase, 'club', ...range)).toEqual({});
    expect(await fetchSalaryExpenseKinds(client({ salary_entries: [entries], expenses: [new Error('offline')] }).supabase, 'club', ...range)).toEqual({});
  });

  it('asks for at most 100 entries\' expenses at a time', async () => {
    const entries = Array.from({ length: 150 }, (_, n) => ({ id: `entry-${n}`, is_advance: true, is_loan: false }));
    const { supabase, reads } = client({
      salary_entries: [{ data: entries }],
      expenses: [{ data: [{ id: 'expense-a', salary_entry_id: 'entry-1' }] }, { data: [{ id: 'expense-b', salary_entry_id: 'entry-140' }] }],
    });
    expect(await fetchSalaryExpenseKinds(supabase, 'club', '2026-12-01', '2026-12-31'))
      .toEqual({ 'expense-a': 'advance', 'expense-b': 'advance' });
    expect(reads.slice(1).map((read) => (read.filters[1][2] as unknown[]).length)).toEqual([100, 50]);
  });
});
