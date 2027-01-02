import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { exchangeErrorCode } from '@/app/api/exchanges/errors';
import { expenseErrorCode, expenseErrorResponse } from '@/app/api/expenses/errors';
import { salaryErrorCode, salaryErrorResponse } from '@/app/api/salaries/errors';
import { shortageErrorCode } from './cashShortages';
import { closeMonth, fetchClosedMonths, fetchIsMonthClosed, fetchMonthClose, isMonthClosedError, MONTH_CLOSE_UNKNOWN, reopenMonth } from './monthCloses';
import { reserveErrorCode } from './ownerReserve';
import { shortageChargeErrorCode } from './shortageCharges';

/** supabase-js over answers given in turn; what was asked is kept. */
function client(...answers: Array<{ status?: number; body: unknown }>) {
  const asked: string[] = [];
  const db = createClient('https://db.example.test', 'key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        asked.push(`${decodeURIComponent(String(input).replace('https://db.example.test/rest/v1/', ''))}${init?.body ? ` ${String(init.body)}` : ''}`);
        const { status = 200, body } = answers.shift() ?? { body: [] };
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      },
    },
  });
  return { db, asked };
}
const MISSING_TABLE = { status: 404, body: { code: 'PGRST205', message: "Could not find the table 'public.month_closes' in the schema cache" } };
const BROKEN = { status: 500, body: { code: '57P01', message: 'terminating connection' } };

describe('reading closed months', () => {
  it('says who closed the month and when, asked for one club', async () => {
    const { db, asked } = client({ body: [{ closed_by: 'u1', closed_at: '2027-01-02T09:00:00Z' }] }, { body: [{ id: 'u1', full_name: 'Jasurbek' }] });
    expect(await fetchMonthClose(db, 'club-1', '2026-12')).toEqual({ close: { closedAt: '2027-01-02T09:00:00Z', closedByName: 'Jasurbek' }, supported: true });
    expect(asked[0]).toContain('club_id=eq.club-1');
    expect(asked[0]).toContain('month=eq.2026-12-01');
  });

  it('an open month is supported, and a database before 278 has none and offers nothing', async () => {
    expect(await fetchMonthClose(client({ body: [] }).db, 'club-1', '2026-12')).toEqual({ close: null, supported: true });
    expect(await fetchMonthClose(client(MISSING_TABLE).db, 'club-1', '2026-12')).toEqual(MONTH_CLOSE_UNKNOWN);
    expect(await fetchClosedMonths(client(MISSING_TABLE).db, 'club-1', '2026-12-01', '2026-12-31')).toEqual([]);
    expect(await fetchIsMonthClosed(client(MISSING_TABLE).db, 'club-1', ['2026-12-31'])).toBe(false);
  });

  it('a failed read is an error, never an open month', async () => {
    await expect(fetchMonthClose(client(BROKEN).db, 'club-1', '2026-12')).rejects.toMatchObject({ code: '57P01' });
    await expect(fetchIsMonthClosed(client(BROKEN).db, 'club-1', ['2026-12-31'])).rejects.toMatchObject({ code: '57P01' });
  });

  it('reads a period by its months, and looks only at the months of the dates asked about', async () => {
    const { db, asked } = client({ body: [{ month: '2026-11-01' }] }, { body: [{ month: '2026-11-01' }] }, { body: [{ month: '2026-12-01' }] });
    expect(await fetchClosedMonths(db, 'club-1', '2026-11-15', '2027-01-10')).toEqual(['2026-11']);
    expect(asked[0]).toContain('month=gte.2026-11-01&month=lte.2027-01-10');
    // November is between the two dates, and neither is in it.
    expect(await fetchIsMonthClosed(db, 'club-1', ['2026-12-31', '2026-10-05'])).toBe(false);
    expect(await fetchIsMonthClosed(db, 'club-1', ['2026-12-31', '2026-10-05'])).toBe(true);
    expect(await fetchIsMonthClosed(db, 'club-1', [])).toBe(false);
  });
});

describe('closing and reopening', () => {
  it('sends the month\'s first day, and tells the refusals apart', async () => {
    const { db, asked } = client({ body: true }, { body: true });
    expect([await closeMonth(db, 'club-1', '2026-12'), await reopenMonth(db, 'club-1', '2026-12')]).toEqual([null, null]);
    expect(asked).toEqual(['rpc/close_month {"p_club_id":"club-1","p_month":"2026-12-01"}', 'rpc/reopen_month {"p_club_id":"club-1","p_month":"2026-12-01"}']);
    for (const [body, failure] of [
      [{ code: '42501', message: 'Only a club owner can close a month.' }, 'forbidden'],
      [{ code: '22007', message: 'Only a finished month can be closed.', hint: 'month_not_finished' }, 'not_finished'],
      [{ code: 'PGRST202', message: 'Could not find the function public.close_month' }, 'migration_required'],
      [{ code: '55P03', message: 'canceling statement due to lock timeout' }, 'failed'],
    ] as const) expect(await closeMonth(client({ status: 400, body }).db, 'club-1', '2026-12')).toBe(failure);
  });
});

it('a write refused for a closed month has a code of its own everywhere, never the closed day\'s', async () => {
  const error = { code: '55000', hint: 'month_closed', message: 'The month 2026-12 is closed; only an owner can reopen it.' };
  expect(isMonthClosedError(error)).toBe(true);
  expect(isMonthClosedError({ code: '55000', hint: 'day_collected' })).toBe(false);
  expect([expenseErrorCode(error), exchangeErrorCode(error), salaryErrorCode(error)]).toEqual(['MONTH_CLOSED', 'MONTH_CLOSED', 'MONTH_CLOSED']);
  expect([expenseErrorResponse('MONTH_CLOSED').status, salaryErrorResponse('MONTH_CLOSED').status]).toEqual([409, 409]);
  expect([shortageErrorCode(error, 'record_cash_shortage'), reserveErrorCode(error, 'exchange_owner_reserve'), shortageChargeErrorCode(error)]).toEqual(['month_closed', 'month_closed', 'month_closed']);
});
