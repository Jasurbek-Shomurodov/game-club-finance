import { beforeEach, describe, expect, it, vi } from 'vitest';

const mutateFinanceRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ mutateFinanceRequest }));

import { requestCollectByMethod } from './moneyCollectionRequests';

beforeEach(() => { mutateFinanceRequest.mockReset(); });

const parts = [
  { requestId: 'r-cash', method: 'cash' as const, amount: 1_200_000 },
  { requestId: 'r-card', method: 'card' as const, amount: 350_000 },
];
const reply = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('requestCollectByMethod', () => {
  it('posts the club, the day and the parts in one request', async () => {
    mutateFinanceRequest.mockResolvedValue(reply({ saved: ['cash', 'card'], alreadyStored: [], stored: { cash: 1_200_000, card: 350_000 }, failure: null }));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).resolves.toEqual({
      saved: ['cash', 'card'], alreadyStored: [], stored: { cash: 1_200_000, card: 350_000 }, failure: null,
    });
    const [url, init] = mutateFinanceRequest.mock.calls[0];
    expect(url).toBe('/api/money-collections');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ clubId: 'club-1', date: '2026-11-20', parts });
  });

  it('names what was stored before, what it holds, and what was refused', async () => {
    mutateFinanceRequest.mockResolvedValue(reply({ saved: ['cash'], alreadyStored: ['cash'], stored: { cash: 900_000 }, failure: { method: 'card', code: 'INSUFFICIENT_BALANCE' } }));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).resolves.toEqual({
      saved: ['cash'], alreadyStored: ['cash'], stored: { cash: 900_000 }, failure: { method: 'card', code: 'INSUFFICIENT_BALANCE' },
    });
  });

  it('takes the part sent for a saved method the reply holds no amount for', async () => {
    mutateFinanceRequest.mockResolvedValue(reply({ saved: ['cash', 'card'], alreadyStored: [], failure: null }));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).resolves.toMatchObject({
      stored: { cash: 1_200_000, card: 350_000 },
    });
  });

  it('refuses the first part with the code of a refusal without part lists', async () => {
    mutateFinanceRequest.mockResolvedValue(reply({ code: 'INVALID_REQUEST' }, 400));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).resolves.toEqual({
      saved: [], alreadyStored: [], stored: {}, failure: { method: 'cash', code: 'INVALID_REQUEST' },
    });
    mutateFinanceRequest.mockResolvedValue(new Response('oops', { status: 502 }));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).resolves.toEqual({
      saved: [], alreadyStored: [], stored: {}, failure: { method: 'cash', code: 'SERVER_ERROR' },
    });
  });

  it('throws when the request never got an answer', async () => {
    mutateFinanceRequest.mockImplementation(() => Promise.reject(new Error('offline')));
    await expect(requestCollectByMethod('club-1', { date: '2026-11-20', parts })).rejects.toThrow('offline');
  });
});
