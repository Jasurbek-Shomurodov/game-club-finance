import { beforeEach, describe, expect, it, vi } from 'vitest';

const mutateFinanceRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ mutateFinanceRequest }));

import { requestCollectionChange, requestDayClose, requestDayReopen } from './collectionsApi';

beforeEach(() => mutateFinanceRequest.mockReset());

describe('requestCollectionChange', () => {
  it('posts the club and date to tick a day as collected', async () => {
    mutateFinanceRequest.mockResolvedValue(new Response('{}', { status: 200 }));

    await expect(requestCollectionChange('club-1', '2026-11-11', true)).resolves.toBe(200);

    expect(mutateFinanceRequest).toHaveBeenCalledTimes(1);
    const [url, init] = mutateFinanceRequest.mock.calls[0];
    expect(url).toBe('/api/collections');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ clubId: 'club-1', date: '2026-11-11' });
  });

  it('sends a DELETE for the same club and date to untick it', async () => {
    mutateFinanceRequest.mockResolvedValue(new Response('{}', { status: 200 }));

    await requestCollectionChange('club-1', '2026-11-11', false);

    const [url, init] = mutateFinanceRequest.mock.calls[0];
    expect(url).toBe('/api/collections');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body)).toEqual({ clubId: 'club-1', date: '2026-11-11' });
  });

  it('resolves to the refusal status instead of throwing', async () => {
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{}', { status: 403 }));
    await expect(requestCollectionChange('club-1', '2026-11-11', false)).resolves.toBe(403);
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{}', { status: 409 }));
    await expect(requestCollectionChange('club-1', '2026-11-11', true)).resolves.toBe(409);
  });
});

describe('requestDayClose', () => {
  it('posts the club and date and reads what was collected', async () => {
    mutateFinanceRequest.mockResolvedValue(new Response(JSON.stringify({
      collected: true, taken: { cash: 1_128_000, playstation: 45_000, bar: 300_000 }, collectFailed: false, barCollectFailed: false,
    }), { status: 200 }));

    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({
      status: 200, taken: { cash: 1_128_000, playstation: 45_000, bar: 300_000 }, collectFailed: false, barCollectFailed: false,
    });
    const [url, init] = mutateFinanceRequest.mock.calls[0];
    expect(url).toBe('/api/collections');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ clubId: 'club-1', date: '2026-12-01' });
  });

  it('reads a failed collect, a refusal or an older reply', async () => {
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"collected":true,"taken":{"cash":5},"collectFailed":false,"barCollectFailed":true}', { status: 200 }));
    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({ status: 200, taken: { cash: 5 }, collectFailed: false, barCollectFailed: true });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"collected":true,"taken":{},"collectFailed":true}', { status: 200 }));
    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({ status: 200, taken: {}, collectFailed: true, barCollectFailed: false });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"code":"FORBIDDEN"}', { status: 403 }));
    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({ status: 403, taken: {}, collectFailed: false, barCollectFailed: false });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"code":"TERMINAL_MISSING"}', { status: 409 }));
    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({ status: 409, taken: {}, collectFailed: false, barCollectFailed: false, terminalMissing: true });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"collected":true}', { status: 200 }));
    await expect(requestDayClose('club-1', '2026-12-01')).resolves.toEqual({ status: 200, taken: {}, collectFailed: false, barCollectFailed: false });
  });
});

describe('requestDayReopen', () => {
  it('sends a DELETE and reads what went back and what stayed collected', async () => {
    mutateFinanceRequest.mockResolvedValue(new Response(JSON.stringify({
      collected: false, returned: { cash: 1_128_000, terminal: 180_000 }, kept: { card: 50_000 }, failed: { playstation: 5_000 }, lookupFailed: false,
    }), { status: 200 }));

    await expect(requestDayReopen('club-1', '2026-12-01')).resolves.toEqual({
      status: 200, returned: { cash: 1_128_000, terminal: 180_000 }, kept: { card: 50_000 }, failed: { playstation: 5_000 }, lookupFailed: false,
    });
    const [url, init] = mutateFinanceRequest.mock.calls[0];
    expect(url).toBe('/api/collections');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body)).toEqual({ clubId: 'club-1', date: '2026-12-01' });
  });

  it('reads a refusal or an older reply as nothing moved', async () => {
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"code":"FORBIDDEN"}', { status: 403 }));
    await expect(requestDayReopen('club-1', '2026-12-01')).resolves.toEqual({
      status: 403, returned: {}, kept: {}, failed: {}, lookupFailed: false,
    });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"collected":false}', { status: 200 }));
    await expect(requestDayReopen('club-1', '2026-12-01')).resolves.toEqual({
      status: 200, returned: {}, kept: {}, failed: {}, lookupFailed: false,
    });
    mutateFinanceRequest.mockResolvedValueOnce(new Response('{"collected":false,"lookupFailed":true}', { status: 200 }));
    await expect(requestDayReopen('club-1', '2026-12-01')).resolves.toMatchObject({ lookupFailed: true });
  });
});
