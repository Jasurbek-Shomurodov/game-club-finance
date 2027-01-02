import { isMonthClosedError } from '@/lib/supabase/monthCloses';

/**
 * Classifies errors raised by the inventory RPCs (`save_closing_stock_counts`,
 * `record_stock_write_off`, `record_stock_count`, `record_stock_count_with_sales`, `record_stock_purchase`,
 * `record_stock_purchases`, `delete_stock_purchase`)
 * so pages can show a translated message instead of a raw database string.
 */
export type StockWriteErrorKind =
  | 'permission'
  | 'adminPastDate'
  | 'adjustmentOwnerOnly'
  | 'futureDate'
  | 'productUnavailable'
  | 'laterCountInvalid'
  | 'laterStockBelowZero'
  | 'ingredientShort'
  | 'ingredientArchived'
  | 'monthClosed'
  | 'closedDay'
  | 'insufficientStock'
  | 'writeOffExceedsStock'
  | 'writeOffHasAdjustment'
  | 'countHasWriteOff'
  | 'stockChangedSinceCount'
  | 'shortageCharged'
  | 'notFound'
  | 'invalid'
  | 'unknown';

/** Hint of the refusal in migration 223 (a later sold-entry day would go below zero). */
export const LATER_STOCK_BELOW_ZERO_HINT = 'later_stock_below_zero';

/** Hint of the refusal in migration 263 (the day's sales use more of an ingredient than there is). */
export const INGREDIENT_BELOW_ZERO_HINT = 'ingredient_below_zero';

/** Hint of the refusal in migration 263 of a past change that needs a deleted ingredient. */
export const INGREDIENT_ARCHIVED_HINT = 'ingredient_archived';

export interface StockWriteErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export function classifyStockWriteError(error: StockWriteErrorLike | null | undefined): StockWriteErrorKind {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();

  switch (code) {
    case '42501':
      if (message.includes('admins can only')) return 'adminPastDate';
      if (message.includes('adjustment')) return 'adjustmentOwnerOnly';
      return 'permission';
    case '22008':
      return 'futureDate';
    case '23503':
      return 'productUnavailable';
    case '55000':
      return isMonthClosedError(error) ? 'monthClosed' : 'closedDay';
    case 'P0002':
      return 'notFound';
    case '23514':
      // record_stock_write_off (188) checks the saved count, not the page's copy.
      if (error?.hint === 'write_off_exceeds_stock') return 'writeOffExceedsStock';
      if (error?.hint === 'write_off_has_adjustment') return 'writeOffHasAdjustment';
      // record_stock_count (269): the row holds an expired or free-text adjustment,
      // or its stock (or its saved sold number, 274) is no longer what the screen showed when it was counted.
      if (error?.hint === 'count_has_write_off') return 'countHasWriteOff';
      if (error?.hint === 'stock_changed_since_count') return 'stockChangedSinceCount';
      // The guard of 215: a shortage may not go below what was charged to staff.
      if (error?.hint === 'shortage_charged') return 'shortageCharged';
      // save_closing_stock_counts (223): a sold-entry club keeps later sales, so
      // a change that would take a later day's closing below zero is refused.
      if (error?.hint === LATER_STOCK_BELOW_ZERO_HINT) return 'laterStockBelowZero';
      if (error?.hint === INGREDIENT_BELOW_ZERO_HINT) return 'ingredientShort';
      if (error?.hint === INGREDIENT_ARCHIVED_HINT) return 'ingredientArchived';
      if (message.includes('historical change')) return 'laterCountInvalid';
      if (message.includes('archived')) return 'productUnavailable';
      if (message.includes('current stock is lower')) return 'insufficientStock';
      return 'invalid';
    case '22023':
    case '22P02':
      return 'invalid';
    default:
      return 'unknown';
  }
}

/**
 * Units the saved count still had for a write-off the database refused as too
 * large (`write_off_exceeds_stock` carries them in its detail), or null.
 */
export function writeOffAvailableQuantity(error: StockWriteErrorLike | null | undefined): number | null {
  if (error?.hint !== 'write_off_exceeds_stock') return null;
  const available = Number(error.details);
  return Number.isFinite(available) && available >= 0 ? available : null;
}

/**
 * The closed month (YYYY-MM) a refused save would have changed (278): the saved
 * day's own, or a later one whose counts follow it. Null when it is not told.
 */
export function closedMonthOf(error: StockWriteErrorLike | null | undefined): string | null {
  return isMonthClosedError(error) && /^\d{4}-\d{2}$/.test(error?.details ?? '') ? error!.details! : null;
}

/**
 * The later day (and its product) that a sold-entry club's change would take
 * below zero: `later_stock_below_zero` carries them in its detail as
 * `{"date", "product_id"}`. Null for any other error or an unreadable detail.
 */
export function laterStockBelowZeroDay(
  error: StockWriteErrorLike | null | undefined,
): { date: string; productId: string | null } | null {
  if (error?.hint !== LATER_STOCK_BELOW_ZERO_HINT || !error.details) return null;
  try {
    const parsed = JSON.parse(error.details) as { date?: unknown; product_id?: unknown };
    if (typeof parsed.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) return null;
    return { date: parsed.date, productId: typeof parsed.product_id === 'string' ? parsed.product_id : null };
  } catch {
    return null;
  }
}

/**
 * The ingredient the day's sales use more of than there is (263), with both
 * amounts in its own unit: `ingredient_below_zero` carries them in its detail.
 * Null for any other error or an unreadable detail.
 */
export function ingredientShortage(
  error: StockWriteErrorLike | null | undefined,
): { ingredientId: string; needed: number; available: number } | null {
  if (error?.hint !== INGREDIENT_BELOW_ZERO_HINT || !error.details) return null;
  try {
    const { ingredient_id: ingredientId, needed, available } = JSON.parse(error.details) as Record<string, unknown>;
    if (typeof ingredientId !== 'string' || typeof needed !== 'number' || typeof available !== 'number') return null;
    return { ingredientId, needed, available };
  } catch {
    return null;
  }
}

/** The deleted ingredient a changed past day would have to move (`ingredient_archived`, 263); null when it is not told. */
export function archivedIngredientId(error: StockWriteErrorLike | null | undefined): string | null {
  if (error?.hint !== INGREDIENT_ARCHIVED_HINT || !error.details) return null;
  try {
    const { ingredient_id: id } = JSON.parse(error.details) as Record<string, unknown>;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
