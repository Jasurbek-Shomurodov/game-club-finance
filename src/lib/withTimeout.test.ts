import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeout } from './withTimeout';

const hung = () => new Promise<string>(() => undefined);

describe('withTimeout', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('passes a result or a failure through and clears the timer', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 100)).resolves.toBe('ok');
    await expect(withTimeout(Promise.reject(new Error('boom')), 100)).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects when the promise is still pending after the limit, not before', async () => {
    const settled = vi.fn();
    const limited = withTimeout(hung(), 100).catch(settled);
    await vi.advanceTimersByTimeAsync(99);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await limited;
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: 'Timed out after 100 ms' }));
  });

  it('rejects and clears the timer when aborted, before or during the wait', async () => {
    const controller = new AbortController();
    const waiting = withTimeout(hung(), 100, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow('Aborted');
    await expect(withTimeout(hung(), 100, controller.signal)).rejects.toThrow('Aborted');
    expect(vi.getTimerCount()).toBe(0);
  });
});
