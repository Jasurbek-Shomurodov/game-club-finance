import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarDay } from './calculations/barDayView';
import {
  buildClosingStockUpserts,
  closingStockRowsToSave,
  hasNoSales,
  isIngredientRow,
  isReadOnlyClosingStockProduct,
  staleClosingStockProductIds,
  validateClosingStockRows,
  type ClosingStockRowData,
  type ClosingStockUpsert,
  type ClosingStockValidationError,
} from './closingStock';
import type { StockWriteErrorLike } from './stockWriteErrors';
import { invalidateReadCache } from './supabase/client';
import { fetchSavedCountValues } from './supabase/closingStockQueries';

/**
 * Saving a bar day's counts, in two steps, so that a page can ask about a day
 * with nothing sold between them (CLS-R77): `planBarDaySave` says what would
 * be sent, `saveBarDay` sends it. Neither has words or state; a page turns the
 * results into messages. One product's count or write-off is saved by
 * `saveStockAdjustment` (`stockWriteOffs.ts`) instead.
 */
export type BarDaySavePlan =
  /** No row on the sheet can be saved. */
  | { status: 'no_rows' }
  /** Every row is as it was saved. */
  | { status: 'nothing_to_save' }
  | { status: 'invalid'; error: ClosingStockValidationError }
  /**
   * `noSales`: the rows give products their first count of the day with nothing
   * sold or given away, on the whole sheet (`day`) or beside sales that are
   * saved already (`others`).
   */
  | { status: 'ready'; rows: ClosingStockRowData[]; noSales: 'day' | 'others' | null };

/** `sheet` is every row on screen; `loaded` the day as it loaded, a draft on it included. */
export function planBarDaySave(
  sheet: ClosingStockRowData[],
  loaded: Pick<BarDay, 'rows' | 'recipes' | 'hasSavedCounts' | 'savedFingerprints'>,
): BarDaySavePlan {
  // Inactive and archived rows stay on screen but the save RPC rejects
  // them; it leaves their saved rows untouched when they are omitted.
  let rows = sheet.filter((row) => !isReadOnlyClosingStockProduct(row.product));
  if (rows.length === 0) return { status: 'no_rows' };

  // A date with saved counts sends only what was changed (and products not
  // saved yet): an untouched row re-sent from this sheet would overwrite a
  // write-off or sale saved elsewhere since it loaded, and on a past day the
  // RPC recalculates later days for every product it receives. A day with no
  // saved counts is saved whole.
  if (loaded.hasSavedCounts) {
    rows = closingStockRowsToSave(rows, loaded.rows, loaded.savedFingerprints, loaded.recipes?.refreshIds);
    if (rows.length === 0) return { status: 'nothing_to_save' };
  }

  // An ingredient is worked out by the save itself, so its row may not be among those sent: check it here.
  const usesIngredients = rows.some((row) => loaded.recipes?.book[row.product.id]);
  const error = validateClosingStockRows(rows)
    ?? (usesIngredients ? validateClosingStockRows(sheet.filter(isIngredientRow)) : null);
  if (error) return { status: 'invalid', error };

  // A write-off or a shelf count, which can bring that product's sales, saves one row before the day's sales are entered: the others
  // still get their first count here, so what is sent counts, and the sales already saved only change the words. An ingredient is never sold.
  const firstCounts = rows.some((row) => !isIngredientRow(row) && !loaded.savedFingerprints.has(row.product.id));
  const noSales = firstCounts && hasNoSales(rows) ? (hasNoSales(sheet) ? 'day' : 'others') : null;
  return { status: 'ready', rows, noSales };
}

export type BarDaySaveResult =
  | { status: 'saved' }
  /** These products' saved counts changed since the day loaded; nothing was saved. */
  | { status: 'stale'; productIds: string[] }
  /** The database's own refusal (`classifyStockWriteError`). */
  | { status: 'refused'; error: StockWriteErrorLike }
  /** The saved counts could not be read, or the request did not go through. */
  | { status: 'failed' };

/** Saves the planned rows through `save_closing_stock_counts`. Never throws. */
export async function saveBarDay(
  db: SupabaseClient,
  clubId: string,
  date: string,
  { rows, savedFingerprints }: { rows: ClosingStockRowData[]; savedFingerprints: ReadonlyMap<string, string> },
): Promise<BarDaySaveResult> {
  try {
    // The saved rows of the products being sent must still be the ones this
    // sheet loaded; otherwise the save would undo what was recorded since.
    // The read skips the short browser read cache.
    invalidateReadCache();
    const current = await fetchSavedCountValues(db, clubId, date);
    if (current.error || !current.data) return { status: 'failed' };
    const productIds = staleClosingStockProductIds(rows.map((row) => row.product.id), savedFingerprints, current.data);
    if (productIds.length > 0) return { status: 'stale', productIds };

    const { error } = await db.rpc('save_closing_stock_counts', {
      p_club_id: clubId,
      p_date: date,
      p_counts: barDayCounts(date, rows),
    });
    return error ? { status: 'refused', error } : { status: 'saved' };
  } catch {
    return { status: 'failed' };
  }
}

/**
 * The rows as the save RPCs take them, those that cannot be saved left out.
 * They record auth.uid() themselves and ignore created_by, so no session
 * lookup is needed. Throws a `ClosingStockValidationError` for rows that do
 * not add up.
 */
export function barDayCounts(date: string, rows: ClosingStockRowData[]): ClosingStockUpsert[] {
  return buildClosingStockUpserts({ date, rows, createdBy: null }).upserts;
}
