import { afterEach, describe, expect, it, vi } from 'vitest';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ mutateFinanceRequest: mutate }));

import { requestDailyCashDeletion, requestDailyCashUpdate, requestOnlinePaymentsCount, requestOnlinePaymentsDay, requestOnlinePaymentsMonth } from './dailyCashApi';

describe('requestDailyCashDeletion', () => {
  it('deletes through /api/daily-cash and returns the status', async () => {
    mutate.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(requestDailyCashDeletion('club-1', 'entry-1')).resolves.toEqual({ status: 404, code: null });
    expect(mutate).toHaveBeenCalledWith('/api/daily-cash', expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ clubId: 'club-1', entryId: 'entry-1' }),
    }));
  });

  it('returns the refusal code so already-spent money is told apart from a closed day', async () => {
    mutate.mockResolvedValue(Response.json({ code: 'INSUFFICIENT_BALANCE' }, { status: 409 }));
    await expect(requestDailyCashDeletion('club-1', 'entry-1')).resolves.toEqual({ status: 409, code: 'INSUFFICIENT_BALANCE' });
    mutate.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(requestDailyCashDeletion('club-1', 'entry-1')).resolves.toEqual({ status: 200, code: null });
  });

  it('names the day whose collection took the money, for a deletion and a correction', async () => {
    const refusal = { status: 409, code: 'INSUFFICIENT_BALANCE', collectedOn: '2026-12-20' };
    mutate.mockImplementation(async () => Response.json({ code: refusal.code, collectedOn: refusal.collectedOn }, { status: 409 }));
    await expect(requestDailyCashDeletion('club-1', 'entry-1')).resolves.toEqual(refusal);
    await expect(requestDailyCashUpdate('club-1', 'entry-1', {
      date: '2026-12-19', cashIncome: 1, terminalIncome: 0, cardIncome: 0, playstationIncome: 0, comment: null,
    })).resolves.toEqual(refusal);
  });
});

describe('the count of the online payments', () => {
  const update = { date: '2026-12-25', cashIncome: 1, terminalIncome: 2, cardIncome: 0, playstationIncome: 0, comment: null };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is named in a correction only when the form uses one', async () => {
    mutate.mockImplementation(async () => new Response(null, { status: 200 }));
    await requestDailyCashUpdate('club-1', 'entry-1', { ...update, paymentCountId: 'count-1' });
    await requestDailyCashUpdate('club-1', 'entry-1', { ...update, paymentCountId: undefined });
    const bodies = mutate.mock.calls.slice(-2).map(([, init]) => JSON.parse((init as { body: string }).body) as Record<string, unknown>);
    expect(bodies[0].paymentCountId).toBe('count-1');
    expect(bodies[1]).not.toHaveProperty('paymentCountId');
  });

  it('is beside the QR amount, which is sent only when it was typed, 0 too', async () => {
    mutate.mockImplementation(async () => new Response(null, { status: 200 }));
    await requestDailyCashUpdate('club-1', 'entry-1', { ...update, qrIncome: 0 });
    await requestDailyCashUpdate('club-1', 'entry-1', { ...update, qrIncome: undefined });
    const bodies = mutate.mock.calls.slice(-2).map(([, init]) => JSON.parse((init as { body: string }).body) as Record<string, unknown>);
    expect(bodies[0].qrIncome).toBe(0);
    expect(bodies[1]).not.toHaveProperty('qrIncome');
  });

  it('leaves Terminal out of a correction of a day whose Terminal comes from the reports', async () => {
    mutate.mockImplementation(async () => new Response(null, { status: 200 }));
    await requestDailyCashUpdate('club-1', 'entry-1', update);
    await requestDailyCashUpdate('club-1', 'entry-1', { ...update, terminalIncome: undefined });
    const bodies = mutate.mock.calls.slice(-2).map(([, init]) => JSON.parse((init as { body: string }).body) as Record<string, unknown>);
    expect(bodies[0].terminalIncome).toBe(2);
    expect(bodies[1]).not.toHaveProperty('terminalIncome');
  });

  it('answers when the day\'s QR payments could not be counted by that save', async () => {
    for (const [answer, expected] of [
      [{ updated: true, qrUncounted: true }, { status: 200, code: null, qrUncounted: true }], [{ updated: true }, { status: 200, code: null }],
    ]) {
      mutate.mockResolvedValue(Response.json(answer));
      await expect(requestDailyCashUpdate('club-1', 'entry-1', update)).resolves.toEqual(expected);
    }
  });

  it('is asked for the club and date, and says why it could not be taken', async () => {
    const answer = { status: 'no_payments', flags: 0, unapproved: [] };
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json(answer));
    vi.stubGlobal('fetch', fetchMock);
    await expect(requestOnlinePaymentsCount('club-1', '2026-12-25')).resolves.toEqual(answer);
    expect(fetchMock.mock.calls[0]).toEqual(['/api/daily-cash/online-payments', expect.objectContaining({ method: 'POST', body: JSON.stringify({ clubId: 'club-1', date: '2026-12-25' }) })]);
    for (const failure of ['day_before_open', 'day_before_unclear']) {
      fetchMock.mockResolvedValueOnce(Response.json({ failure, date: '2026-12-24' }, { status: 409 }));
      await expect(requestOnlinePaymentsCount('club-1', '2026-12-25')).resolves.toEqual({ status: failure, date: '2026-12-24' });
    }
    fetchMock.mockResolvedValueOnce(Response.json({ failure: 'qr_field' }, { status: 409 }));
    await expect(requestOnlinePaymentsCount('club-1', '2026-12-25')).resolves.toEqual({ status: 'qr_field' });
    for (const [status, said] of [[500, 'failed'], [403, 'failed'], [401, 'signed_out'], [409, 'locked']] as const) {
      fetchMock.mockResolvedValueOnce(Response.json({ failure: 'x' }, { status }));
      await expect(requestOnlinePaymentsCount('club-1', '2026-12-25')).resolves.toEqual({ status: said });
    }
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(requestOnlinePaymentsCount('club-1', '2026-12-25')).resolves.toEqual({ status: 'failed' });
  });

  it('is not made by looking at a day or a month, and a failed look is an error', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ date: '2026-12-25' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(requestOnlinePaymentsDay('club-1', '2026-12-25')).resolves.toEqual({ date: '2026-12-25' });
    await requestOnlinePaymentsMonth('club-1', '2026-12-25');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/daily-cash/online-payments?clubId=club-1&date=2026-12-25', '/api/daily-cash/online-payments?clubId=club-1&date=2026-12-25&view=month',
    ]);
    for (const [, init] of fetchMock.mock.calls) expect(init).toEqual({ cache: 'no-store', signal: expect.any(AbortSignal) });
    for (const status of [401, 403, 500]) {
      fetchMock.mockResolvedValueOnce(Response.json({ failure: 'x' }, { status }));
      await expect(requestOnlinePaymentsDay('club-1', '2026-12-25')).rejects.toThrow(String(status));
    }
  });
});
