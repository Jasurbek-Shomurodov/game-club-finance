import { describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';
import { fetchCountedPayments, fetchOnlinePaymentTotals } from './onlinePayments';

const CLUB = 'club-1';
const range = { start: new Date('2026-12-25T01:00:00.000Z'), end: new Date('2026-12-25T18:40:00.000Z') };
const payment = (paidAt: string, amount: number | string, clubId = CLUB) => (
  { club_id: clubId, source: 'Click', paid_at: paidAt, amount, payment_id: `p${paidAt}`, telegram_chat_id: -1, service_number: null }
);
const sum = (rows: Array<{ amount: number }>) => rows.reduce((total, { amount }) => total + amount, 0);

describe('fetchCountedPayments', () => {
  it('has the payments the totals add up: the start included, the end not, no other club\'s', async () => {
    const { supabase, reads } = fakeSupabase({ tables: { monitored_payments: [
      payment('2026-12-25T00:59:59.999Z', 1), payment('2026-12-25T01:00:00.000Z', '20.50'), payment('2026-12-25T18:39:59.999Z', 300), payment('2026-12-25T18:40:00.000Z', 4_000),
      payment('2026-12-25T10:00:00.000Z', 50_000, 'club-2'),
    ] } });
    const rows = await fetchCountedPayments(supabase, CLUB, range);
    expect(rows.map(({ amount }) => amount)).toEqual([300, 20.5]);
    expect(reads[0].filters).toEqual({ club_id: CLUB });
    expect(await fetchOnlinePaymentTotals(supabase, CLUB, [range])).toMatchObject([{ payment_count: rows.length, total: sum(rows) }]);
  });

  it('reads more than one page of a thousand', async () => {
    const many = Array.from({ length: 2_345 }, (_, index) => payment(new Date(range.start.getTime() + index * 1_000).toISOString(), 1_000 + index));
    const rows = await fetchCountedPayments(fakeSupabase({ tables: { monitored_payments: many } }).supabase, CLUB, range);
    expect([rows.length, sum(rows)]).toEqual([2_345, sum(many as Array<{ amount: number }>)]);
  });

  it('asks for the shown columns only, newest first in an order that holds between pages, and throws a failed read', async () => {
    const calls: unknown[][] = [];
    const query: Record<string, unknown> = { range: () => Promise.resolve({ data: [], error: null }) };
    for (const name of ['select', 'eq', 'gte', 'lt', 'order']) query[name] = vi.fn((...args: unknown[]) => { calls.push([name, ...args]); return query; });
    await fetchCountedPayments({ from: () => query } as never, CLUB, range);
    expect(calls).toEqual([
      ['select', 'paid_at,source,amount,payment_id'], ['eq', 'club_id', CLUB], ['gte', 'paid_at', range.start.toISOString()], ['lt', 'paid_at', range.end.toISOString()],
      ['order', 'paid_at', { ascending: false }], ['order', 'id'],
    ]);
    await expect(fetchCountedPayments(fakeSupabase({ failTables: ['monitored_payments'] }).supabase, CLUB, range)).rejects.toMatchObject({ message: 'monitored_payments unavailable' });
  });
});
