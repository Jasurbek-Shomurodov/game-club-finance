/**
 * How the Closing Stock products are laid out: as picture cards (the default)
 * or as the count table. The choice is the browser's own, kept in
 * `localStorage`; it is not club data.
 */
export const CLOSING_STOCK_VIEWS = ['cards', 'table'] as const;
export type ClosingStockView = (typeof CLOSING_STOCK_VIEWS)[number];

export const DEFAULT_CLOSING_STOCK_VIEW: ClosingStockView = 'cards';
export const CLOSING_STOCK_VIEW_KEY = 'closing-stock:view';

type ViewStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The saved view, or the default when nothing valid is saved or storage cannot be read. */
export function readClosingStockView(storage: ViewStorage | null | undefined): ClosingStockView {
  try {
    const saved = storage?.getItem(CLOSING_STOCK_VIEW_KEY);
    return CLOSING_STOCK_VIEWS.find((view) => view === saved) ?? DEFAULT_CLOSING_STOCK_VIEW;
  } catch {
    return DEFAULT_CLOSING_STOCK_VIEW;
  }
}

/** Remembers the view; false when the browser refuses (private mode, storage full). */
export function saveClosingStockView(storage: ViewStorage | null | undefined, view: ClosingStockView): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CLOSING_STOCK_VIEW_KEY, view);
    return true;
  } catch {
    return false;
  }
}
