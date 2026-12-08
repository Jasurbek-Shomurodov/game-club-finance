/**
 * Warms routes in the background without competing with the page that is
 * loading. The sidebar fully prefetches every route a member can open (about
 * thirty), and each prefetch is a server render. Fired all at once on mount,
 * they shared the phone's connection with the page's own Supabase queries
 * (each already a round trip to Sydney) and slowed every first load. Here
 * they wait for the window's load event, a short settle delay and an idle
 * moment, then go a few at a time.
 */
export interface IdlePrefetchOptions {
  /** Wait after the load event so the page's own data requests go first. */
  settleMs?: number;
  /** Routes prefetched per idle slot. */
  batchSize?: number;
}

type IdleWindow = Pick<Window, 'setTimeout' | 'clearTimeout' | 'addEventListener' | 'removeEventListener'> & {
  document: Pick<Document, 'readyState'>;
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const IDLE_TIMEOUT_MS = 2000;

export function prefetchWhenIdle(
  hrefs: readonly string[],
  prefetch: (href: string) => void,
  { settleMs = 1500, batchSize = 3 }: IdlePrefetchOptions = {},
  win: IdleWindow = window,
): () => void {
  const queue = [...hrefs];
  let cancelled = false;
  let timer: number | undefined;
  let idleHandle: number | undefined;

  const whenIdle = (run: () => void) => {
    if (typeof win.requestIdleCallback === 'function') {
      idleHandle = win.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    } else {
      timer = win.setTimeout(run, 50);
    }
  };

  const nextBatch = () => {
    if (cancelled) return;
    for (const href of queue.splice(0, Math.max(1, batchSize))) prefetch(href);
    if (queue.length > 0) whenIdle(nextBatch);
  };

  const start = () => {
    if (cancelled || queue.length === 0) return;
    timer = win.setTimeout(() => whenIdle(nextBatch), settleMs);
  };

  if (win.document.readyState === 'complete') start();
  else win.addEventListener('load', start, { once: true });

  return () => {
    cancelled = true;
    win.removeEventListener('load', start);
    if (timer !== undefined) win.clearTimeout(timer);
    if (idleHandle !== undefined) win.cancelIdleCallback?.(idleHandle);
  };
}
