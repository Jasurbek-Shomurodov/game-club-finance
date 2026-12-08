import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefetchWhenIdle } from './idlePrefetch';

function fakeWindow(readyState: DocumentReadyState, withIdle = true) {
  const listeners = new Map<string, () => void>();
  const idle: Array<() => void> = [];
  const win = {
    document: { readyState },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    requestIdleCallback: withIdle ? (fn: () => void) => idle.push(fn) : undefined,
    cancelIdleCallback: vi.fn(),
  };
  const runIdle = () => idle.shift()?.();
  return { win: win as never, listeners, idle, runIdle };
}

describe('prefetchWhenIdle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for the settle delay and an idle slot, then prefetches a few at a time', () => {
    const { win, idle, runIdle } = fakeWindow('complete');
    const prefetch = vi.fn();
    prefetchWhenIdle(['/a', '/b', '/c', '/d', '/e'], prefetch, { settleMs: 1000, batchSize: 2 }, win);

    vi.advanceTimersByTime(999);
    expect(idle).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(prefetch).not.toHaveBeenCalled();

    runIdle();
    expect(prefetch.mock.calls.map(([href]) => href)).toEqual(['/a', '/b']);
    runIdle();
    runIdle();
    expect(prefetch.mock.calls.map(([href]) => href)).toEqual(['/a', '/b', '/c', '/d', '/e']);
    expect(idle).toHaveLength(0);
  });

  it('does not start before the window load event', () => {
    const { win, listeners, runIdle } = fakeWindow('interactive');
    const prefetch = vi.fn();
    prefetchWhenIdle(['/a'], prefetch, { settleMs: 0 }, win);

    vi.runAllTimers();
    runIdle();
    expect(prefetch).not.toHaveBeenCalled();

    listeners.get('load')?.();
    vi.runAllTimers();
    runIdle();
    expect(prefetch).toHaveBeenCalledWith('/a');
  });

  it('falls back to a timer without requestIdleCallback', () => {
    const { win } = fakeWindow('complete', false);
    const prefetch = vi.fn();
    prefetchWhenIdle(['/a', '/b'], prefetch, { settleMs: 10, batchSize: 1 }, win);
    vi.runAllTimers();
    expect(prefetch).toHaveBeenCalledTimes(2);
  });

  it('stops when cancelled', () => {
    const { win, runIdle } = fakeWindow('complete');
    const prefetch = vi.fn();
    const cancel = prefetchWhenIdle(['/a', '/b'], prefetch, { settleMs: 10, batchSize: 1 }, win);
    vi.runAllTimers();
    runIdle();
    cancel();
    runIdle();
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an empty list', () => {
    const { win, idle } = fakeWindow('complete');
    prefetchWhenIdle([], vi.fn(), {}, win);
    vi.runAllTimers();
    expect(idle).toHaveLength(0);
  });
});
