import {
  changedClosingStockRows,
  isIngredientRow,
  isReadOnlyClosingStockProduct,
  normalizeStockCount,
  withClosingStock,
  withGiveaway,
  withSoldQuantity,
  type ClosingStockRowData,
  type StorageLike,
} from './closingStock';

/**
 * Counts typed on the closing sheet and not saved yet, kept in the browser so
 * that a crash or a reload does not lose them (CLS-R74, CLS-R75). One record
 * per club and date, apart from the draft saved by hand
 * (`closingStockDraftKey`). It is only ever offered back, never applied by
 * itself.
 */
export interface ClosingStockKeptCounts {
  version: 1;
  clubId: string;
  date: string;
  edits: ClosingStockKeptEdit[];
}

/** What was typed for one product, and what it was typed on. */
export interface ClosingStockKeptEdit {
  productId: string;
  /** When this product was last typed, whatever was typed for others since. */
  typedAt: string;
  soldQuantity: string;
  closingStock: string;
  giveawayQuantity: string;
  promotionId: string | null;
  /** The saved count the edit was made on (`savedCountFingerprints`); null when the product had none. */
  savedFingerprint: string | null;
  /**
   * The opening stock and purchases the edit was made on. They only tell whether it still fits
   * (`isStale`); the day's own are what goes on the sheet.
   */
  previousStock?: string;
  addedToday?: string;
}

/** The club and date a sheet was loaded for. */
export interface ClosingStockDayKey {
  clubId: string;
  date: string;
}

/** Storage whose keys can be listed, as `localStorage` can. */
export interface ListableStorage extends StorageLike {
  readonly length: number;
  key(index: number): string | null;
}

/** How a kept count goes back on the sheet. */
export interface KeptCountsEntry {
  /** The club enters sold quantities; otherwise it counts closing stock. */
  soldEntry: boolean;
  /** The club's promotions, or null when they could not be read. A giveaway loses the label of a deleted one, which a save refuses. */
  promotionIds: ReadonlySet<string> | null;
}

/** A typed quantity, a cleared field, or one the page calculated. */
const QUANTITY = /^-?\d*$/;
const KEPT_DAYS = 7;
const DAY_MS = 86_400_000;

function keptCountsPrefix(clubId: string): string {
  return `closing-stock-unsaved:${clubId}:`;
}

export function keptCountsKey({ clubId, date }: ClosingStockDayKey): string {
  return `${keptCountsPrefix(clubId)}${date}`;
}

function isKeptEdit(value: unknown): value is ClosingStockKeptEdit {
  if (typeof value !== 'object' || value === null) return false;
  const edit = value as Record<string, unknown>;
  const isCount = (count: unknown) => typeof count === 'string' && QUANTITY.test(count);
  const isCountOrMissing = (count: unknown) => count === undefined || isCount(count);
  return typeof edit.productId === 'string'
    && typeof edit.typedAt === 'string' && !Number.isNaN(Date.parse(edit.typedAt))
    && isCount(edit.soldQuantity)
    && isCount(edit.closingStock)
    && isCount(edit.giveawayQuantity)
    && (edit.promotionId === null || typeof edit.promotionId === 'string')
    && (edit.savedFingerprint === null || typeof edit.savedFingerprint === 'string')
    && isCountOrMissing(edit.previousStock)
    && isCountOrMissing(edit.addedToday);
}

function parseKeptCounts(raw: string | null): ClosingStockKeptCounts | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ClosingStockKeptCounts | null;
    if (parsed?.version !== 1 || !Array.isArray(parsed.edits)) return null;
    return { ...parsed, edits: parsed.edits.filter(isKeptEdit) };
  } catch {
    return null;
  }
}

export function readKeptCounts(storage: StorageLike | null | undefined, day: ClosingStockDayKey): ClosingStockKeptCounts | null {
  if (!storage) return null;
  try {
    const kept = parseKeptCounts(storage.getItem(keptCountsKey(day)));
    return kept?.clubId === day.clubId && kept.date === day.date ? kept : null;
  } catch {
    return null;
  }
}

export function clearKeptCounts(storage: StorageLike | null | undefined, day: ClosingStockDayKey): void {
  try {
    storage?.removeItem(keptCountsKey(day));
  } catch {
    // A browser that refuses storage kept nothing.
  }
}

/** Keeps the edits in place of what was kept for the day; with none there is nothing to keep. */
export function writeKeptCounts(
  storage: StorageLike | null | undefined,
  day: ClosingStockDayKey,
  edits: ClosingStockKeptEdit[],
): void {
  if (edits.length === 0) {
    clearKeptCounts(storage, day);
    return;
  }
  const kept: ClosingStockKeptCounts = { version: 1, clubId: day.clubId, date: day.date, edits };
  try {
    storage?.setItem(keptCountsKey(day), JSON.stringify(kept));
  } catch {
    // Refused or full: counting goes on without the safety copy.
  }
}

/** Removes what was typed more than a week ago from the club's records, and any record that cannot be read. */
export function removeOldKeptCounts(storage: ListableStorage | null | undefined, clubId: string, now = new Date()): void {
  if (!storage) return;
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (!key?.startsWith(keptCountsPrefix(clubId))) continue;
      const kept = parseKeptCounts(storage.getItem(key));
      const recent = kept?.edits.filter((edit) => now.getTime() - Date.parse(edit.typedAt) <= KEPT_DAYS * DAY_MS) ?? [];
      if (recent.length === 0) storage.removeItem(key);
      else if (recent.length < (kept?.edits.length ?? 0)) storage.setItem(key, JSON.stringify({ ...kept, edits: recent }));
    }
  } catch {
    // A browser that refuses storage has nothing to remove.
  }
}

/** When the first of the edits was typed. */
export function oldestTypedAt(edits: readonly ClosingStockKeptEdit[]): string | undefined {
  return edits.map((edit) => edit.typedAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

/** The products whose counts differ from the rows the day would load with again. */
export function keptEditsOf(
  rows: ClosingStockRowData[],
  loaded: ClosingStockRowData[],
  savedFingerprints: ReadonlyMap<string, string>,
  /** When each product was typed; now for one that is not there. */
  typedAt: ReadonlyMap<string, string> = new Map(),
): ClosingStockKeptEdit[] {
  const now = new Date().toISOString();
  return changedClosingStockRows(rows, loaded)
    .filter((row) => !isIngredientRow(row) && !isReadOnlyClosingStockProduct(row.product))
    .map((row) => ({
      productId: row.product.id,
      typedAt: typedAt.get(row.product.id) ?? now,
      soldQuantity: row.soldQuantity,
      closingStock: row.closingStock,
      giveawayQuantity: row.giveawayQuantity ?? '0',
      promotionId: row.promotionId ?? null,
      savedFingerprint: savedFingerprints.get(row.product.id) ?? null,
      previousStock: row.previousStock,
      addedToday: row.addedToday,
    }));
}

/**
 * Whether what the edit was typed on has changed since. Where the club counts
 * closing stock, sales are what is missing from opening stock and purchases:
 * units that came after the count would be read as sold, so a change of either
 * (or an edit that does not say) makes it stale. Entered sales stay true
 * whatever arrives.
 */
function isStale(row: ClosingStockRowData, edit: ClosingStockKeptEdit, savedFingerprint: string | null, { soldEntry }: KeptCountsEntry): boolean {
  if (edit.savedFingerprint !== savedFingerprint) return true;
  if (soldEntry || row.product.tracks_inventory === false) return false;
  const moved = (before: string | undefined, now: string) => before === undefined || normalizeStockCount(before) !== normalizeStockCount(now);
  return moved(edit.previousStock, row.previousStock) || moved(edit.addedToday, row.addedToday);
}

/** The edit typed again on the row, as the page types it: what is calculated follows the row's opening and purchases. */
function withKeptEdit(row: ClosingStockRowData, edit: ClosingStockKeptEdit, { soldEntry, promotionIds }: KeptCountsEntry): ClosingStockRowData {
  const labelled = edit.promotionId !== null && promotionIds !== null && !promotionIds.has(edit.promotionId) ? null : edit.promotionId;
  const given = { ...withGiveaway(row, edit.giveawayQuantity, soldEntry), promotionId: labelled };
  return soldEntry || row.product.tracks_inventory === false
    ? withSoldQuantity(given, edit.soldQuantity)
    : withClosingStock(given, edit.closingStock);
}

const changesRow = (row: ClosingStockRowData, edit: ClosingStockKeptEdit, entry: KeptCountsEntry) => (
  changedClosingStockRows([withKeptEdit(row, edit, entry)], [row]).length > 0
);

/** The kept edits worth offering: those of products on the sheet that would change their row. */
export function keptEditsToOffer(
  edits: ClosingStockKeptEdit[],
  rows: ClosingStockRowData[],
  entry: KeptCountsEntry,
): ClosingStockKeptEdit[] {
  const rowById = new Map(rows.map((row) => [row.product.id, row]));
  return edits.filter((edit) => {
    const row = rowById.get(edit.productId);
    return row !== undefined && changesRow(row, edit, entry);
  });
}

/**
 * The kept edits without those the sheet already holds, such as after a save whose answer was lost. Kept on, they
 * would be offered as unsaved as soon as somebody changes the count.
 */
export function keptEditsNotOnSheet(
  edits: ClosingStockKeptEdit[],
  rows: ClosingStockRowData[],
  entry: KeptCountsEntry,
): ClosingStockKeptEdit[] {
  const rowById = new Map(rows.map((row) => [row.product.id, row]));
  return edits.filter((edit) => {
    const row = rowById.get(edit.productId);
    return row === undefined || changesRow(row, edit, entry);
  });
}

/**
 * The sheet with the kept edits back on it. A product whose edit no longer
 * fits what it was typed on (`isStale`), or that can no longer be counted,
 * keeps its row as it is and is named in `skippedIds`.
 */
export function restoreKeptEdits(
  rows: ClosingStockRowData[],
  edits: ClosingStockKeptEdit[],
  savedFingerprints: ReadonlyMap<string, string>,
  entry: KeptCountsEntry,
): { rows: ClosingStockRowData[]; restoredIds: string[]; skippedIds: string[] } {
  const editById = new Map(edits.map((edit) => [edit.productId, edit]));
  const restoredIds: string[] = [];
  const skippedIds: string[] = [];
  const next = rows.map((row) => {
    const edit = editById.get(row.product.id);
    if (!edit) return row;
    const stale = isStale(row, edit, savedFingerprints.get(row.product.id) ?? null, entry);
    if (stale || isReadOnlyClosingStockProduct(row.product) || isIngredientRow(row)) {
      skippedIds.push(row.product.id);
      return row;
    }
    restoredIds.push(row.product.id);
    return withKeptEdit(row, edit, entry);
  });
  return { rows: next, restoredIds, skippedIds };
}
