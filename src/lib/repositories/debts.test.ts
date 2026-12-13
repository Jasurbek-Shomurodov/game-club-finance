import { describe, expect, it, vi } from 'vitest';
import {
  DEBT_COLUMNS,
  DEBT_PAYMENT_COLUMNS,
  fetchDebtAmountsOn,
  fetchDebtBalanceRows,
  fetchDebtPaymentDates,
  fetchDebtPayments,
  fetchDebtPaymentsAfter,
  fetchDebtRecords,
  fetchDebts,
  fetchOpenDebtorRows,
  fetchPaidDebtsByIds,
  fetchReportDebtRows,
  type DebtsDb,
} from './debts';

/**
 * The debt reads, moved into one repository unchanged (slice 6): each sends
 * the table, columns, club filter, bounds, order and paging its surface sent
 * on 13 December 2026 (HEAD 64e4a2d): the Debts page (`DebtsPage.tsx`), the
 * Dashboard's past-month extras and table fallback (`supabase/dashboardSnapshot.ts`),
 * the Telegram report (`getDebtRows` and its later payments in
 * `sendDailyFinanceReport.ts`), Daily Cash's fallback (`dailyCashSummary.ts`),
 * the assistant (`assistant/loaders.ts`) and the command palette
 * (`supabase/commandSearch.ts`).
 */
type Call = [string, unknown[]];
interface Read { table: string; calls: Call[] }

function fakeDb(answer: (read: Read) => { data: unknown[] | null; error: unknown } = () => ({ data: [], error: null })) {
  const reads: Read[] = [];
  const from = vi.fn((table: string) => {
    const read: Read = { table, calls: [] };
    reads.push(read);
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'gt', 'gte', 'lte', 'in', 'order', 'returns']) {
      chain[method] = (...args: unknown[]) => { read.calls.push([method, args]); return chain; };
    }
    chain.range = (...args: unknown[]) => { read.calls.push(['range', args]); return Promise.resolve(answer(read)); };
    return chain;
  });
  return { db: { from } as unknown as DebtsDb, reads };
}

const FAILURE = { code: '42501', message: 'permission denied' };

describe('the Debts page reads', () => {
  it('fetchDebts reads every debt, newest first, and throws a failed read as it came', async () => {
    const rows = [{ id: 'd1' }];
    const { db, reads } = fakeDb(() => ({ data: rows, error: null }));
    await expect(fetchDebts(db, 'club-1')).resolves.toEqual(rows);
    expect(reads).toEqual([{ table: 'new_debts', calls: [
      ['select', [DEBT_COLUMNS]],
      ['eq', ['club_id', 'club-1']],
      ['order', ['date', { ascending: false }]],
      ['order', ['id']],
      ['returns', []],
      ['range', [0, 999]],
    ] }]);
    expect(DEBT_COLUMNS).toBe('id,club_id,person_name,date,amount,paid_amount,remaining_amount,category,comment,status,created_by,created_at,updated_at');
    await expect(fetchDebts(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1')).rejects.toBe(FAILURE);
  });

  it('fetchDebtPaymentsAfter reads the payments dated after the day, oldest first', async () => {
    const { db, reads } = fakeDb();
    await expect(fetchDebtPaymentsAfter(db, 'club-1', '2026-11-10')).resolves.toEqual([]);
    expect(reads).toEqual([{ table: 'debt_payments', calls: [
      ['select', ['id,debt_id,date,amount']],
      ['eq', ['club_id', 'club-1']],
      ['gt', ['date', '2026-11-10']],
      ['order', ['date', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
    await expect(fetchDebtPaymentsAfter(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1', '2026-11-10')).rejects.toBe(FAILURE);
  });

  it('fetchDebtPaymentDates reads each payment\'s debt and date, newest first', async () => {
    const { db, reads } = fakeDb();
    await fetchDebtPaymentDates(db, 'club-1');
    expect(reads[0]).toEqual({ table: 'debt_payments', calls: [
      ['select', ['debt_id,date']],
      ['eq', ['club_id', 'club-1']],
      ['order', ['date', { ascending: false }]],
      ['order', ['id']],
      ['range', [0, 999]],
    ] });
    await expect(fetchDebtPaymentDates(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1')).rejects.toBe(FAILURE);
  });

  it('fetchDebtPayments reads one debt\'s payments, newest first', async () => {
    const { db, reads } = fakeDb();
    await fetchDebtPayments(db, 'club-1', 'd1');
    expect(reads[0]).toEqual({ table: 'debt_payments', calls: [
      ['select', [DEBT_PAYMENT_COLUMNS]],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['debt_id', 'd1']],
      ['order', ['date', { ascending: false }]],
      ['order', ['created_at', { ascending: false }]],
      ['order', ['id']],
      ['returns', []],
      ['range', [0, 999]],
    ] });
    expect(DEBT_PAYMENT_COLUMNS).toBe('id,club_id,debt_id,date,amount,payment_method,comment,created_at');
    await expect(fetchDebtPayments(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1', 'd1')).rejects.toBe(FAILURE);
  });
});

describe('the Dashboard reads', () => {
  it('fetchPaidDebtsByIds reads paid debts 100 ids at a time and nothing for no ids', async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `d${index}`);
    const { db, reads } = fakeDb((read) => ({ data: [{ id: String((read.calls.find(([method]) => method === 'in')![1][1] as string[])[0]) }], error: null }));
    await expect(fetchPaidDebtsByIds(db, 'club-1', ids, '2026-10-31')).resolves.toEqual([{ id: 'd0' }, { id: 'd100' }]);
    expect(reads.map((read) => read.calls)).toEqual([ids.slice(0, 100), ids.slice(100)].map((chunk) => [
      ['select', ['id,person_name,date,amount,remaining_amount,status']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['status', 'paid']],
      ['lte', ['date', '2026-10-31']],
      ['in', ['id', chunk]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ]));
    const none = fakeDb();
    await expect(fetchPaidDebtsByIds(none.db, 'club-1', [], '2026-10-31')).resolves.toEqual([]);
    expect(none.reads).toEqual([]);
    await expect(fetchPaidDebtsByIds(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1', ['d1'], '2026-10-31')).rejects.toBe(FAILURE);
  });

  it('fetchDebtBalanceRows reads every debt\'s balance, oldest first, and gives the result as it came', async () => {
    const { db, reads } = fakeDb(() => ({ data: null, error: FAILURE }));
    await expect(fetchDebtBalanceRows(db, 'club-1')).resolves.toEqual({ data: null, error: FAILURE });
    expect(reads[0]).toEqual({ table: 'new_debts', calls: [
      ['select', ['id,date,amount,remaining_amount,status']],
      ['eq', ['club_id', 'club-1']],
      ['order', ['date', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] });
  });
});

describe('the Telegram report read', () => {
  const window = { through: '2026-11-10', addedFrom: '2026-10-01' };

  it('reads the window\'s, the open and the later-paid debts, each once', async () => {
    const { db, reads } = fakeDb((read) => {
      const filters = read.calls.filter(([method]) => method !== 'select' && method !== 'order' && method !== 'range');
      if (filters.some(([method]) => method === 'gte')) return { data: [{ id: 'a', status: 'paid' }, { id: 'b', status: 'unpaid' }], error: null };
      if (filters.some(([method]) => method === 'neq')) return { data: [{ id: 'b', status: 'unpaid' }, { id: 'c', status: 'partial' }], error: null };
      return { data: [{ id: 'd', status: 'paid' }, { status: 'paid' }], error: null };
    });
    const result = await fetchReportDebtRows(db, 'club-1', { ...window, laterPaidIds: ['d'] });
    expect(result).toEqual({ data: [{ id: 'a', status: 'paid' }, { id: 'b', status: 'unpaid' }, { id: 'c', status: 'partial' }, { id: 'd', status: 'paid' }], error: null });
    const head: Call[] = [['select', ['id,date,amount,remaining_amount,status']], ['eq', ['club_id', 'club-1']], ['lte', ['date', '2026-11-10']]];
    const tail: Call[] = [['order', ['id', { ascending: true }]], ['range', [0, 999]]];
    expect(reads.map((read) => read.calls)).toEqual([
      [...head, ['gte', ['date', '2026-10-01']], ...tail],
      [...head, ['neq', ['status', 'paid']], ...tail],
      [...head, ['in', ['id', ['d']]], ...tail],
    ]);
    expect(reads.every((read) => read.table === 'new_debts')).toBe(true);
  });

  it('skips the later-paid read when nothing was paid later and gives a failure as it came', async () => {
    const { db, reads } = fakeDb();
    await fetchReportDebtRows(db, 'club-1', { ...window, laterPaidIds: [] });
    expect(reads).toHaveLength(2);
    await expect(fetchReportDebtRows(fakeDb(() => ({ data: null, error: FAILURE })).db, 'club-1', { ...window, laterPaidIds: [] }))
      .resolves.toEqual({ data: null, error: FAILURE });
  });
});

describe('the other surfaces\' reads', () => {
  it('fetchDebtAmountsOn reads the amounts of the day\'s debts (Daily Cash)', async () => {
    const { db, reads } = fakeDb();
    await expect(fetchDebtAmountsOn(db, 'club-1', '2026-11-08')).resolves.toEqual({ data: [], error: null });
    expect(reads[0]).toEqual({ table: 'new_debts', calls: [
      ['select', ['amount']], ['eq', ['club_id', 'club-1']], ['eq', ['date', '2026-11-08']], ['order', ['id']], ['range', [0, 999]],
    ] });
  });

  it('fetchOpenDebtorRows reads every debt not paid off (the command palette)', async () => {
    const { db, reads } = fakeDb();
    await fetchOpenDebtorRows(db, 'club-1');
    expect(reads[0]).toEqual({ table: 'new_debts', calls: [
      ['select', ['person_name,date,remaining_amount,status']], ['eq', ['club_id', 'club-1']], ['neq', ['status', 'paid']], ['order', ['id']], ['range', [0, 999]],
    ] });
  });

  it.each([
    ['open', [['neq', ['status', 'paid']]]],
    ['paid', [['eq', ['status', 'paid']]]],
    ['all', []],
  ] as const)('fetchDebtRecords reads the %s debts, oldest first (the assistant)', async (status, filter) => {
    const { db, reads } = fakeDb();
    await fetchDebtRecords(db, 'club-1', status);
    expect(reads[0]).toEqual({ table: 'new_debts', calls: [
      ['select', ['person_name,date,amount,paid_amount,status,comment']],
      ['eq', ['club_id', 'club-1']],
      ...filter,
      ['order', ['date', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] });
  });
});
