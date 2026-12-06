import { describe, expect, it } from 'vitest';
import { withDebtPaymentCreators } from './debtPaymentCreators';
import { buildMoneyReport } from '@/lib/calculations/moneyReport';

type Author = { id: string; created_by: string | null };

function fakeClient(authors: Author[], profiles: { id: string; full_name: string | null }[], authorError: unknown = null) {
  const filters: Array<[string, string, unknown]> = [];
  const from = (table: string) => {
    if (table === 'profiles') {
      return {
        select: () => ({
          in: (_column: string, ids: string[]) => Promise.resolve({ data: profiles.filter((row) => ids.includes(row.id)), error: null }),
        }),
      };
    }
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => { filters.push(['eq', column, value]); return chain; },
      gte: (column: string, value: unknown) => { filters.push(['gte', column, value]); return chain; },
      lte: (column: string, value: unknown) => { filters.push(['lte', column, value]); return chain; },
      order: () => chain,
      range: () => Promise.resolve(authorError ? { data: null, error: authorError } : { data: authors, error: null }),
    };
    return chain;
  };
  return { supabase: { from } as never, filters };
}

const payment = { id: 'p1', date: '2026-12-04', amount: 30000, payment_method: 'cash' as const, comment: 'qarz', created_at: '2026-12-04T09:23:00Z' };

describe('withDebtPaymentCreators', () => {
  it("names the member who recorded each payment, scoped to the club and period", async () => {
    const { supabase, filters } = fakeClient(
      [{ id: 'p1', created_by: 'u1' }, { id: 'p2', created_by: null }],
      [{ id: 'u1', full_name: 'Nodir' }],
    );
    const rows = await withDebtPaymentCreators(supabase, 'club-1', '2026-12-01', '2026-12-31', [payment, { ...payment, id: 'p2' }]);
    expect(filters).toEqual([['eq', 'club_id', 'club-1'], ['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-31']]);
    expect(rows.map((row) => row.creator_name)).toEqual(['Nodir', null]);

    const activity = buildMoneyReport([], [], rows).days[0].activities.find((item) => item.id === 'p1');
    expect(activity?.createdByName).toBe('Nodir');
  });

  it('leaves the rows unnamed when the author read fails', async () => {
    const { supabase } = fakeClient([], [], { message: 'boom' });
    const rows = await withDebtPaymentCreators(supabase, 'club-1', '2026-12-01', '2026-12-31', [payment]);
    expect(rows).toEqual([payment]);
  });

  it('makes no request without payments', async () => {
    const { supabase, filters } = fakeClient([], []);
    await expect(withDebtPaymentCreators(supabase, 'club-1', '2026-12-01', '2026-12-31', [])).resolves.toEqual([]);
    expect(filters).toEqual([]);
  });
});
