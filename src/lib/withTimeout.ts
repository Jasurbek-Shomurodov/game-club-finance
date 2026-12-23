/**
 * `promise`, or a rejection when it has not settled after `ms`, so a hung
 * read becomes a failed one. The work itself is not cancelled; its late result
 * is dropped. The timer is cleared as soon as either happens, or when `signal`
 * aborts, which also rejects.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = () => settle(() => reject(new Error('Aborted')));
    const timer = setTimeout(() => settle(() => reject(new Error(`Timed out after ${ms} ms`))), ms);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort);
    promise.then((value) => settle(() => resolve(value)), (error: unknown) => settle(() => reject(error)));
  });
}
