import type { ListableStorage } from '@/lib/closingStockKept';

/** Null where a browser refuses access: the page works without the view choice, drafts and kept counts. */
export function getBrowserStorage(): ListableStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
