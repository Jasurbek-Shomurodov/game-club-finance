import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn(), announcePageFailure: vi.fn() }));
vi.mock('./client', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/pageFailures', () => ({ announcePageFailure: mocks.announcePageFailure }));

let reportClientError: typeof import('./clientErrors').reportClientError;

beforeEach(async () => {
  vi.resetModules();
  mocks.announcePageFailure.mockReset();
  mocks.rpc.mockReset().mockResolvedValue({ error: null });
  mocks.createClient.mockReset().mockReturnValue({ rpc: mocks.rpc });
  vi.stubGlobal('window', { location: { pathname: '/closing-stock', hostname: 'admin.pixelgaming.uz' }, navigator: { userAgent: 'Firefox/146.0 Windows' } });
  ({ reportClientError } = await import('./clientErrors'));
});
afterEach(() => vi.unstubAllGlobals());

/** Without a stack: this file's own would be in the record. */
const failure = () => Object.assign(new TypeError('Alisher'), { stack: '' });

describe('reportClientError', () => {
  it('sends the record once per page load, and another one again', () => {
    reportClientError('page', failure());
    reportClientError('page', failure());
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('record_browser_error', {
      p_source: 'page', p_page: '/closing-stock', p_name: 'TypeError', p_digest: null, p_chunk: null, p_frames: [], p_browser: 'Firefox 146, Windows',
      p_section: null, p_reason: null, p_outside: [],
    });
    reportClientError('chart', failure());
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    // Another section is another record.
    reportClientError('page', failure(), 'cards');
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    expect(mocks.rpc).toHaveBeenLastCalledWith('record_browser_error', expect.objectContaining({ p_source: 'page', p_section: 'cards' }));
  });

  it('has the owners told of a page that failed or a part of it, named or not, and never of a chart alone', () => {
    reportClientError('chart', failure());
    expect(mocks.announcePageFailure).not.toHaveBeenCalled();
    reportClientError('page', failure());
    reportClientError('page', failure());
    // Asked each time: what it has asked for already, and for which club, is its own to know.
    expect(mocks.announcePageFailure.mock.calls).toEqual([['/closing-stock', false], ['/closing-stock', false]]);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    reportClientError('page', failure(), 'cards');
    reportClientError('page', new RangeError('b'), null);
    expect(mocks.announcePageFailure.mock.calls.slice(2)).toEqual([['/closing-stock', true], ['/closing-stock', true]]);
    expect(mocks.rpc).toHaveBeenLastCalledWith('record_browser_error', expect.objectContaining({ p_section: null }));
  });

  it('never throws: no client, a failed request or a value that cannot be read', async () => {
    mocks.rpc.mockRejectedValueOnce(new Error('offline'));
    expect(() => reportClientError('page', new Error('a'))).not.toThrow();
    mocks.createClient.mockImplementationOnce(() => { throw new Error('no client'); });
    expect(() => reportClientError('chart', new Error('b'))).not.toThrow();
    expect(() => reportClientError('page', { get name() { throw new Error('c'); } })).not.toThrow();
    // An unhandled rejection would fail the run.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
