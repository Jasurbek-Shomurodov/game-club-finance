import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBarDay, buildSavedBarDayRows, writeOffRowsOf, type BarDay } from '@/lib/calculations/barDayView';
import type { ClosingStockRowData } from '@/lib/closingStock';
import { loadClosingStockDay } from '@/lib/supabase/closingStockQueries';
import { fetchPromotions } from '@/lib/supabase/promotions';
import { fetchShortageChargesOfDay } from '@/lib/supabase/shortageCharges';

/**
 * The bar day use case (docs/plans/bar-day-use-case.md): one club date's
 * stock sheet, read through `src/lib/supabase/closingStockQueries.ts` and
 * built by `src/lib/calculations/barDayView.ts`. Closing Stock loads the whole
 * day, Write-offs only the rows it may record for. The day is saved by
 * `src/lib/barDaySave.ts`.
 */
export interface BarDayParams {
  date: string;
  /** The club's current business date. */
  today: string;
  isOwner: boolean;
  /** This member edits the day's counts (CLS-R47). */
  canEdit: boolean;
  /** Display name for a saved count whose product row is not readable. */
  unknownProductName: string;
}

/**
 * The day as Closing Stock shows it. Throws when the day cannot be read;
 * promotions only label giveaways and the charges only name people under Bar
 * profit, so a failed read of either leaves that part out.
 */
export async function loadBarDay(
  db: SupabaseClient,
  clubId: string,
  { date, today, isOwner, canEdit, unknownProductName }: BarDayParams,
): Promise<BarDay> {
  const [{ data: day, error }, promotions, chargedToStaff] = await Promise.all([
    loadClosingStockDay(db, { clubId, date, today, isOwner, unknownProductName }),
    fetchPromotions(db, clubId),
    // Charges are the owner's to read.
    isOwner ? fetchShortageChargesOfDay(db, clubId, date).catch(() => null) : null,
  ]);
  if (!day) throw new Error('Bar day failed to load', { cause: error });
  return buildBarDay({
    ...day,
    promotions: promotions.data ?? [],
    promotionsFailed: Boolean(promotions.error),
    chargedToStaff,
  }, { canEdit });
}

/**
 * The open day's rows a shelf count or a write-off may be recorded for, as
 * saved (`writeOffRowsOf`). Reads the day alone. Throws when it cannot be read.
 */
export async function loadWriteOffRows(
  db: SupabaseClient,
  clubId: string,
  { today, isOwner, unknownProductName }: Omit<BarDayParams, 'date' | 'canEdit'>,
): Promise<ClosingStockRowData[]> {
  const { data: day, error } = await loadClosingStockDay(db, { clubId, date: today, today, isOwner, unknownProductName });
  if (!day) throw new Error('Bar day failed to load', { cause: error });
  return writeOffRowsOf(buildSavedBarDayRows(day));
}
