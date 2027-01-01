import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn() }));
vi.mock('./client', () => ({ createClient: mocks.createClient }));

let reportClientError: typeof import('./clientErrors').reportClientError;

beforeEach(async () => {
  vi.resetModules();
  mocks.rpc.mockReset().mockResolvedValue({ error: null });
  mocks.createClient.mockReset().mockReturnValue({ rpc: mocks.rpc });
  vi.stubGlobal('window', { location: { pathname: '/closing-stock' }, navigator: { userAgent: 'Firefox/146.0 Windows' } });
  ({ reportClientError } = await import('./clientErrors'));
});
afterEach(() => vi.unstubAllGlobals());

describe('reportClientError', () => {
  it('sends the record once per page load, and another one again', () => {
    reportClientError('page', new TypeError('Alisher'));
    reportClientError('page', new TypeError('Alisher'));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('record_client_error', {
      p_source: 'page', p_page: '/closing-stock', p_name: 'TypeError', p_digest: null, p_chunk: null, p_frames: [], p_browser: 'Firefox 146, Windows',
    });
    reportClientError('chart', new TypeError('Alisher'));
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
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
