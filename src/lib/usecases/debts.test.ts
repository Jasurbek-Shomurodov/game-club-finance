import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadDebtPayments, loadDebtPaymentsAfter, loadDebtRecords, loadDebts } from './debts';

/**
 * The debts use case with a plain (non-browser) client: the same function
 * serves the Debts page, the assistant and the Telegram cron. Each load reads
 * once and gives the rows, or the failure the surface handled before.
 */
function client(result: { data: unknown[] | null; error: unknown }) {
  const tables: string[] = [];
  const from = vi.fn((table: string) => {
    tables.push(table);
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'gt', 'order', 'returns']) chain[method] = () => chain;
    chain.range = () => Promise.resolve(result);
    return chain;
  });
  return { db: { from } as unknown as SupabaseClient, tables };
}

const FAILURE = { code: '57014', message: 'canceling statement due to statement timeout' };

describe('the debts use case', () => {
  it('loads the ledger, the later payments and one debt\'s payments, one read each', async () => {
    const rows = [{ id: 'x' }];
    for (const load of [
      (db: SupabaseClient) => loadDebts(db, 'club'),
      (db: SupabaseClient) => loadDebtPaymentsAfter(db, 'club', '2026-11-10'),
      (db: SupabaseClient) => loadDebtPayments(db, 'club', 'd1'),
    ]) {
      const { db, tables } = client({ data: rows, error: null });
      await expect(load(db)).resolves.toEqual(rows);
      expect(tables).toHaveLength(1);
      await expect(load(client({ data: null, error: FAILURE }).db)).rejects.toBe(FAILURE);
    }
  });

  it("gives the assistant its debts table rows, and an Error with the read's message on a failure", async () => {
    const rows = [{ person_name: 'Ali', date: '2026-11-01', amount: 100, paid_amount: 0, status: 'unpaid', comment: null }];
    await expect(loadDebtRecords(client({ data: rows, error: null }).db, 'club', 'open')).resolves.toEqual(rows);
    await expect(loadDebtRecords(client({ data: null, error: FAILURE }).db, 'club', 'all')).rejects.toThrow(new Error(FAILURE.message));
  });
});
