import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const OTHER = '11111111-2222-4333-8444-555555555555';
const fetchMock = vi.fn();
let failures: typeof import('./pageFailures');

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  fetchMock.mockReset().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('document', { cookie: '' });
  failures = await import('./pageFailures');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const sent = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse((init as RequestInit).body as string)]);

describe('announcePageFailure', () => {
  it('names the club the shell shows, also when the shell says it just after the page failed', async () => {
    failures.announcePageFailure('/closing-stock', true);
    failures.rememberOpenClub(CLUB);
    await vi.runAllTimersAsync();
    expect(sent()).toEqual([['/api/page-failures', { clubId: CLUB, page: '/closing-stock', part: true }]]);
    expect(fetchMock).toHaveBeenCalledWith('/api/page-failures', expect.objectContaining({ method: 'POST', keepalive: true }));
  });

  it('asks once per page load for a page of a club', async () => {
    failures.rememberOpenClub(CLUB);
    for (const page of ['/debts', '/debts', '/reports']) failures.announcePageFailure(page, false);
    await vi.runAllTimersAsync();
    failures.rememberOpenClub(OTHER);
    failures.announcePageFailure('/debts', true);
    await vi.runAllTimersAsync();
    expect(sent().map(([, { clubId, page }]) => [clubId, page])).toEqual([[CLUB, '/debts'], [CLUB, '/reports'], [OTHER, '/debts']]);
  });

  it('takes the club of the cookie when the shell never came up, and another tab’s choice does not replace this tab’s', async () => {
    vi.stubGlobal('document', { cookie: `a=b; game-club-finance-selected-club-id=${CLUB}; c=d` });
    failures.announcePageFailure('/debts', false);
    await vi.runAllTimersAsync();
    failures.rememberOpenClub(OTHER);
    failures.announcePageFailure('/debts', false);
    await vi.runAllTimersAsync();
    expect(sent().map(([, { clubId }]) => clubId)).toEqual([CLUB, OTHER]);
  });

  it('asks nothing without a club, and never throws', async () => {
    failures.announcePageFailure('/debts', false);
    await vi.runAllTimersAsync();
    failures.rememberOpenClub('');
    failures.announcePageFailure('/debts', false);
    await vi.runAllTimersAsync();
    expect(fetchMock).not.toHaveBeenCalled();

    failures.rememberOpenClub(CLUB);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    failures.announcePageFailure('/debts', false);
    await vi.runAllTimersAsync();
    fetchMock.mockImplementationOnce(() => { throw new Error('blocked'); });
    failures.announcePageFailure('/reports', false);
    await expect(vi.runAllTimersAsync()).resolves.not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
