import type { Promotion } from '@/types';
import {
  applyClosingStockDraft,
  buildEditableClosingStockRows,
  calculatePurchaseCostsByProduct,
  changedClosingStockRows,
  closingStockRowTotalsInput,
  isReadOnlyClosingStockProduct,
  savedCountFingerprints,
  type BuildEditableClosingStockRowsInput,
  type ClosingStockDraft,
  type ClosingStockEntryMode,
  type ClosingStockRowData,
} from '../closingStock';
import { deriveRecipeRows, type ClosingDayRecipes } from '../closingStockRecipes';
import { calendarTodayIso, todayIso } from '../utils';
import { summarizeStockRows, type StockTotals } from './stock';

/**
 * One bar day, built once from what the database holds of it
 * (docs/plans/bar-day-use-case.md). `loadBarDay` and `loadWriteOffRows`
 * (`src/lib/usecases/barDay.ts`) read it for Closing Stock and Write-offs;
 * `src/lib/barDaySave.ts` saves it. What is typed or drafted in the browser is
 * not part of the day: Closing Stock applies a draft with `applyBarDayDraft`.
 */
export interface BarDayReads extends BuildEditableClosingStockRowsInput {
  hasSavedCounts: boolean;
  /** Nothing is saved for the date yet, so a browser draft may be applied. */
  draftEligible: boolean;
  /** The day's tech cards (263); absent for a club without ingredients. */
  recipes?: ClosingDayRecipes;
  promotions: Promotion[];
  promotionsFailed: boolean;
  chargedToStaff: BarDay['chargedToStaff'];
}

export interface BarDay {
  /** The day as its sheet shows it: the saved rows with everything the tech cards decide worked out. */
  rows: ClosingStockRowData[];
  /** The same day with each ingredient's stock as saved, not worked out again by today's tech cards: what a count is compared with. */
  savedRows: ClosingStockRowData[];
  /** The day's tech cards (263), where this member edits the day; null shows the saved figures as they are. */
  recipes: ClosingDayRecipes | null;
  hasSavedCounts: boolean;
  /** This member may have a browser draft for the day. */
  takesDraft: boolean;
  /** What each saved count held when the day loaded, to refuse a save over a newer one. */
  savedFingerprints: ReadonlyMap<string, string>;
  promotions: Promotion[];
  /** Promotions failed to load: giveaways stay enterable, just without a label. */
  promotionsFailed: boolean;
  purchaseCostsByProduct: Readonly<Record<string, number>>;
  /** Owner only: who live charges put this day's shortages on (migration 215), null when none or unreadable. */
  chargedToStaff: { amount: number; names: string[] } | null;
  /** The whole day's totals over `rows` as loaded, not as typed: a page with editable rows works out its own with `barDayTotals`. */
  totals: StockTotals;
}

/** Made to order first, then the catalog's order, then the name (CLS-R09). */
function inProductOrder(rows: ClosingStockRowData[]): ClosingStockRowData[] {
  return [...rows].sort((a, b) => {
    const trackingOrderA = a.product.tracks_inventory === false ? 0 : 1;
    const trackingOrderB = b.product.tracks_inventory === false ? 0 : 1;
    if (trackingOrderA !== trackingOrderB) return trackingOrderA - trackingOrderB;

    const orderA = a.product.sort_order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.product.sort_order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.product.name.localeCompare(b.product.name);
  });
}

/** The day's rows as the database holds them, in the sheet's order. */
export function buildSavedBarDayRows(reads: BuildEditableClosingStockRowsInput): ClosingStockRowData[] {
  return inProductOrder(buildEditableClosingStockRows(reads));
}

/** Totals of some of the day's rows, or all of them, as they stand on the sheet. */
export function barDayTotals(rows: readonly ClosingStockRowData[], purchaseCostsByProduct: Readonly<Record<string, number>>): StockTotals {
  return summarizeStockRows(rows.map((row) => closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0)));
}

/**
 * The rows a shelf count or a write-off may be recorded for: tracked products
 * that can still be saved. Give it the day's saved rows. The database applies
 * the record to the saved count and refuses a count made against any other
 * stock (WO-R46), so an ingredient's stock is the saved one here even when a
 * tech card changed since the day's sales were saved.
 */
export function writeOffRowsOf(savedRows: ClosingStockRowData[]): ClosingStockRowData[] {
  return savedRows.filter((row) => row.product.tracks_inventory !== false && !isReadOnlyClosingStockProduct(row.product));
}

/** `canEdit`: this member edits the day's counts. Anyone else sees the saved figures, without tech cards or drafts. */
export function buildBarDay(reads: BarDayReads, { canEdit }: { canEdit: boolean }): BarDay {
  const recipes = (canEdit && reads.recipes) || null;
  const savedRows = buildSavedBarDayRows(reads);
  const rows = deriveRecipeRows(savedRows, recipes);
  const purchaseCostsByProduct = calculatePurchaseCostsByProduct(reads.purchases);
  return {
    rows,
    savedRows,
    recipes,
    hasSavedCounts: reads.hasSavedCounts,
    takesDraft: canEdit && reads.draftEligible,
    savedFingerprints: savedCountFingerprints(reads.counts),
    promotions: reads.promotions,
    promotionsFailed: reads.promotionsFailed,
    purchaseCostsByProduct,
    chargedToStaff: reads.chargedToStaff,
    totals: barDayTotals(rows, purchaseCostsByProduct),
  };
}

/** Before a day has loaded, and while no club is selected. */
export const EMPTY_BAR_DAY: BarDay = {
  rows: [],
  savedRows: [],
  recipes: null,
  hasSavedCounts: false,
  takesDraft: false,
  savedFingerprints: new Map(),
  promotions: [],
  promotionsFailed: false,
  purchaseCostsByProduct: {},
  chargedToStaff: null,
  totals: barDayTotals([], {}),
};

/** The day with a browser draft on its rows, when there is one. */
export interface DraftedBarDay extends BarDay {
  /** A draft changed the rows: they are not what the database holds. */
  draftApplied: boolean;
}

/**
 * The day with a browser draft on its rows (CLS-R34). A draft saved on the
 * date by the calendar, but while the club was still in the business day
 * before, belongs to that day and is left out.
 */
export function applyBarDayDraft(
  day: BarDay,
  draft: ClosingStockDraft | null,
  { date, businessDayStartHour, entryMode }: { date: string; businessDayStartHour: number; entryMode: ClosingStockEntryMode },
): DraftedBarDay {
  if (!day.takesDraft || !draft || isOfTheDayBefore(draft, date, businessDayStartHour)) return { ...day, draftApplied: false };
  const rows = deriveRecipeRows(applyClosingStockDraft(day.rows, draft, entryMode), day.recipes);
  return {
    ...day,
    rows,
    totals: barDayTotals(rows, day.purchaseCostsByProduct),
    draftApplied: changedClosingStockRows(rows, day.rows).length > 0,
  };
}

function isOfTheDayBefore(draft: ClosingStockDraft, date: string, businessDayStartHour: number): boolean {
  if (!draft.savedAt) return false;
  const savedAt = new Date(draft.savedAt);
  return calendarTodayIso(savedAt) === date && todayIso(savedAt, businessDayStartHour) !== date;
}
