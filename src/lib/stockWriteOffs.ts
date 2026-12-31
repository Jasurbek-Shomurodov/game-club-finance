import type { SupabaseClient } from '@supabase/supabase-js';
import { STOCK_CORRECTION_REASON_PATTERN, STOCK_WRITE_OFF_REASON_PATTERN } from './calculations/stock';
import type { ProductUnit } from '../types';
import { measuredIn } from './calculations/units';
import { productLanguageNames, type ProductLanguageNames } from './productNames';
import { fetchSavedAdjustment } from './repositories/inventory';
import {
  normalizeStockAdjustment,
  normalizeStockCount,
  type ClosingStockRowData,
} from './closingStock';

/**
 * Bar write-offs: units that left stock without a sale because they went
 * missing (kamomad) or spoiled (eskirgan). A write-off is recorded through the
 * inventory adjustment of the day's stock count as a negative adjustment whose
 * reason carries the kind:
 *
 *   adjustment_quantity = -quantity
 *   adjustment_reason   = "shortage" | "expired" [": note"]
 *
 * The units leave the closing balance and sales stay as recorded, so bar income
 * is not charged for them. Their value at cost is added to bar cost (so bar
 * profit falls by it, migration 141) and shown as the loss in reports.
 *
 * A correction is the opposite case: more units were counted than the system
 * expected. It is saved as a positive adjustment whose reason is
 * "correction" [": note"] (migration 167). The units join the closing balance;
 * sales, bar cost and bar profit are unchanged.
 *
 * Pages save a write-off or correction through record_stock_write_off
 * (migration 188), which applies it to the product's saved count, so the
 * day's saved sales always win over the copy the page loaded.
 * `applyStockWriteOff` only checks the request against that copy first.
 */
export const STOCK_WRITE_OFF_KINDS = ['shortage', 'expired'] as const;
export type StockWriteOffKind = (typeof STOCK_WRITE_OFF_KINDS)[number];
/** A negative adjustment saved before write-offs existed, with a free-text reason. */
export type StockWriteOffReportKind = StockWriteOffKind | 'other';
/** The kinds the write-off dialog records: the two losses and a surplus correction. */
export const STOCK_ADJUSTMENT_KINDS = [...STOCK_WRITE_OFF_KINDS, 'correction'] as const;
export type StockAdjustmentKind = (typeof STOCK_ADJUSTMENT_KINDS)[number];
export type StockAdjustmentReportKind = StockAdjustmentKind | 'other';

export function formatWriteOffReason(kind: StockAdjustmentKind, note = ''): string {
  const trimmed = note.trim();
  return trimmed ? `${kind}: ${trimmed}` : kind;
}

/** Reason of a positive adjustment: "correction" or an older free-text one ("other"). */
export function parseCorrectionReason(reason: string | null | undefined): { kind: 'correction' | 'other'; note: string } {
  const text = String(reason ?? '').trim();
  const match = STOCK_CORRECTION_REASON_PATTERN.exec(text);
  if (!match) return { kind: 'other', note: text };
  return { kind: 'correction', note: (match[1] ?? '').trim() };
}

export function parseWriteOffReason(reason: string | null | undefined): { kind: StockWriteOffReportKind; note: string } {
  const text = String(reason ?? '').trim();
  const match = STOCK_WRITE_OFF_REASON_PATTERN.exec(text);
  if (!match) return { kind: 'other', note: text };
  return { kind: match[1] as StockWriteOffKind, note: (match[2] ?? '').trim() };
}

export interface RowStockAdjustment {
  /** Units, always positive; a correction adds them, a write-off removes them. */
  quantity: number;
  kind: StockAdjustmentReportKind;
  note: string;
  /** +1 for a correction (or an older positive adjustment), -1 for a write-off. */
  sign: 1 | -1;
}

/** The write-off or correction a row carries; `null` when it has no adjustment. */
export function rowStockAdjustment(row: Pick<ClosingStockRowData, 'adjustmentQuantity' | 'adjustmentReason'>): RowStockAdjustment | null {
  const adjustment = normalizeStockAdjustment(row.adjustmentQuantity);
  if (adjustment === 0) return null;
  if (adjustment < 0) return { quantity: -adjustment, sign: -1, ...parseWriteOffReason(row.adjustmentReason) };
  return { quantity: adjustment, sign: 1, ...parseCorrectionReason(row.adjustmentReason) };
}

/**
 * Whether setting a row's write-off or correction to `next` only records one
 * or adds to it: the change an admin may make (migrations 164 and 167).
 * Reducing or removing one, switching its reason, or replacing another
 * adjustment stays with the owner. Mirrors `stock_write_off_is_addition` in
 * the database.
 */
export function isWriteOffAddition(
  current: { kind: StockAdjustmentReportKind; quantity: number; note?: string } | null,
  next: { kind: StockAdjustmentKind; quantity: number },
): boolean {
  if (next.quantity <= 0) return false;
  if (!current) return true;
  return current.kind === next.kind && next.quantity >= current.quantity;
}

export class StockWriteOffError extends Error {
  constructor(
    readonly code: 'not_tracked' | 'positive_adjustment' | 'exceeds_stock',
    readonly productName: string,
    readonly availableQuantity = 0,
  ) {
    super(`${productName}: write-off ${code}`);
    this.name = 'StockWriteOffError';
  }
}

/** Closing stock the row would have without its current adjustment (never below 0). */
function unadjustedClosingStock(row: ClosingStockRowData): number {
  return Math.max(0, normalizeStockCount(row.closingStock) - normalizeStockAdjustment(row.adjustmentQuantity));
}

/** Most units a row can write off: what is left once its current adjustment is taken back. */
export function maxWriteOffQuantity(row: ClosingStockRowData): number {
  return unadjustedClosingStock(row);
}

/**
 * Sets the row's write-off or correction to `quantity` (0 removes it). A
 * write-off takes the units out of closing stock, a correction adds them; the
 * sold quantity is unchanged, so the stock movement still balances in both
 * entry modes.
 */
export function applyStockWriteOff(
  row: ClosingStockRowData,
  writeOff: { kind: StockAdjustmentKind; quantity: number; note?: string },
): ClosingStockRowData {
  if (row.product.tracks_inventory === false) {
    throw new StockWriteOffError('not_tracked', row.product.name);
  }
  // An older free-text positive adjustment is the owner's to change on Closing Stock.
  if (rowStockAdjustment(row)?.sign === 1 && rowStockAdjustment(row)?.kind === 'other') {
    throw new StockWriteOffError('positive_adjustment', row.product.name);
  }

  const quantity = normalizeStockCount(writeOff.quantity);
  const base = unadjustedClosingStock(row);
  const isCorrection = writeOff.kind === 'correction';
  if (!isCorrection && quantity > base) {
    throw new StockWriteOffError('exceeds_stock', row.product.name, base);
  }
  const signed = isCorrection ? quantity : -quantity;

  return {
    ...row,
    adjustmentQuantity: String(quantity > 0 ? signed : 0),
    adjustmentReason: quantity > 0 ? formatWriteOffReason(writeOff.kind, writeOff.note) : '',
    closingStock: String(base + (quantity > 0 ? signed : 0)),
  };
}

/**
 * Arguments of record_stock_write_off (migration 188) for one product's
 * write-off or correction on a day: the kind, the day's total units (0
 * removes it) and the note. The database works out closing stock from the
 * saved count and keeps its sold quantity.
 */
export function stockWriteOffRpcArgs(
  clubId: string,
  date: string,
  writeOff: { productId: string; kind: StockAdjustmentKind; quantity: number; note?: string },
) {
  return {
    p_club_id: clubId,
    p_date: date,
    p_product_id: writeOff.productId,
    p_kind: writeOff.kind,
    p_quantity: normalizeStockCount(writeOff.quantity),
    p_note: writeOff.note?.trim() || null,
  };
}

export interface StockWriteOffCountRow {
  date: string;
  product_id: string;
  adjustment_quantity: number | string | null;
  adjustment_reason: string | null;
  cost_price: number | string | null;
  /** The count's saved sale price; read where a shortage can be charged to staff (215). */
  sale_price?: number | string | null;
  /** What shortages charged to staff took off this row's bar cost (228); absent before it. */
  charge_credit?: number | string | null;
  /** `category` and the language names are read for the ledger only: the drawn tile, and the name on screen. */
  products?: ({ name: string | null; category?: string | null } & ProductLanguageNames) | null;
}

export interface StockWriteOffEntry {
  date: string;
  productId: string;
  productName: string;
  /** Picks the drawn tile of a product without a picture; absent where it was not read. */
  productCategory?: string | null;
  /** The product's name per app language; `productName` stays the main one, which its picture goes by. */
  productNames?: ProductLanguageNames;
  kind: StockWriteOffReportKind;
  note: string;
  /** What `quantity` is counted in; absent means pieces (263). */
  unit?: ProductUnit;
  quantity: number;
  /** quantity × the count's saved cost price. */
  cost: number;
}

/** Stable list key: one count row per product per day, so date and product identify a write-off. */
export function writeOffEntryKey(entry: Pick<StockWriteOffEntry, 'date' | 'productId'>): string {
  return `${entry.date}:${entry.productId}`;
}

/** Badge tone for a write-off's reason: shortages read as danger, expiry as a warning, corrections as success. */
export function writeOffKindVariant(kind: StockAdjustmentReportKind): 'danger' | 'warning' | 'success' | 'neutral' {
  if (kind === 'shortage') return 'danger';
  if (kind === 'expired') return 'warning';
  if (kind === 'correction') return 'success';
  return 'neutral';
}

/** Cost price per unit the write-off was valued at, or null when no units were written off. */
export function writeOffUnitCost(entry: Pick<StockWriteOffEntry, 'cost' | 'quantity'>): number | null {
  return entry.quantity > 0 ? entry.cost / entry.quantity : null;
}

export interface StockWriteOffTotals {
  quantity: number;
  cost: number;
}

export interface StockWriteOffSummary {
  entries: StockWriteOffEntry[];
  total: StockWriteOffTotals;
  byKind: Record<StockWriteOffReportKind, StockWriteOffTotals>;
}

/**
 * Newest first; every negative adjustment counts, older free-text ones as
 * "other". Totals count pieces: an ingredient in grams or millilitres
 * (`ingredients`, 263) is in the cost, and its entry has its own unit.
 */
export function summarizeStockWriteOffs(rows: StockWriteOffCountRow[], ingredients?: ReadonlyMap<string, ProductUnit>): StockWriteOffSummary {
  const empty = (): StockWriteOffTotals => ({ quantity: 0, cost: 0 });
  const summary: StockWriteOffSummary = {
    entries: [],
    total: empty(),
    byKind: { shortage: empty(), expired: empty(), other: empty() },
  };

  for (const row of rows) {
    const adjustment = normalizeStockAdjustment(row.adjustment_quantity);
    if (adjustment >= 0) continue;
    const quantity = -adjustment;
    const cost = quantity * (Number(row.cost_price ?? 0) || 0);
    const { kind, note } = parseWriteOffReason(row.adjustment_reason);
    const measured = measuredIn(ingredients?.get(row.product_id));
    summary.entries.push({
      ...measured,
      date: row.date,
      productId: row.product_id,
      productName: row.products?.name ?? '',
      kind,
      note,
      quantity,
      cost,
    });
    for (const totals of [summary.total, summary.byKind[kind]]) {
      totals.quantity += measured.unit ? 0 : quantity;
      totals.cost += cost;
    }
  }

  summary.entries.sort((a, b) => b.date.localeCompare(a.date) || a.productName.localeCompare(b.productName));
  return summary;
}

/**
 * What shortages charged to staff took off bar cost over these rows (228): the
 * sum of each row's saved `charge_credit` (the charged money, at most the
 * row's write-off cost). Bar cost already holds the write-offs less this.
 */
export function writeOffChargeCredit(rows: readonly StockWriteOffCountRow[]): number {
  const total = rows.reduce((sum, row) => sum + (Number(row.charge_credit ?? 0) || 0), 0);
  return Math.round(total * 100) / 100;
}

/** How a period's adjustments are grouped on screen: the two losses, older free-text removals, and stock found. */
export const STOCK_ADJUSTMENT_GROUPS = ['shortage', 'expired', 'other', 'correction'] as const;
export type StockAdjustmentGroup = (typeof STOCK_ADJUSTMENT_GROUPS)[number];

/** A write-off (`sign` -1) or a correction (`sign` +1) saved on a day's count. */
export interface StockAdjustmentEntry extends Omit<StockWriteOffEntry, 'kind'> {
  kind: StockAdjustmentReportKind;
  sign: 1 | -1;
  /** Every positive adjustment is a correction here; a negative one keeps its reason. */
  group: StockAdjustmentGroup;
  /** The count's saved prices per unit; a shortage charged to staff (215) is priced at one of them. */
  unitCost: number;
  unitSalePrice: number;
}

export interface StockAdjustmentDay {
  date: string;
  lossQuantity: number;
  lossCost: number;
  addedQuantity: number;
  addedCost: number;
}

export interface StockAdjustmentProduct extends Omit<StockAdjustmentDay, 'date'> {
  productId: string;
  productName: string;
  productCategory?: string | null;
  productNames?: ProductLanguageNames;
  /** What its quantities are counted in; absent means pieces (263). */
  unit?: ProductUnit;
  /** How many days the product was adjusted on. */
  days: number;
}

export interface StockAdjustmentSummary {
  /** Newest first. */
  entries: StockAdjustmentEntry[];
  /** Units that left stock without a sale, at cost. */
  losses: StockWriteOffTotals;
  /** Units found and added back, valued at the count's cost price. */
  additions: StockWriteOffTotals;
  byGroup: Record<StockAdjustmentGroup, StockWriteOffTotals>;
  /** Only days with an adjustment, oldest first. */
  byDay: StockAdjustmentDay[];
  /** Most money moved first. */
  byProduct: StockAdjustmentProduct[];
}

/**
 * Every stock adjustment of a period, write-offs and corrections together, so
 * a month's stock that vanished and stock that reappeared can be read side by
 * side. A correction has no money effect on bar profit; its `cost` is only
 * what the found units are worth at the count's saved cost price.
 *
 * `ingredients` are the club's ingredients with their units (263). One has no
 * sale price, so its shortage is charged to staff at cost. The totals and the
 * days count pieces: grams and millilitres are in their money, and each entry
 * and product keeps its own amount and unit.
 */
export function summarizeStockAdjustments(
  rows: StockWriteOffCountRow[],
  ingredients?: ReadonlyMap<string, ProductUnit>,
): StockAdjustmentSummary {
  const empty = (): StockWriteOffTotals => ({ quantity: 0, cost: 0 });
  const summary: StockAdjustmentSummary = {
    entries: [],
    losses: empty(),
    additions: empty(),
    byGroup: { shortage: empty(), expired: empty(), other: empty(), correction: empty() },
    byDay: [],
    byProduct: [],
  };
  const days = new Map<string, StockAdjustmentDay>();
  const products = new Map<string, StockAdjustmentProduct & { dates: Set<string> }>();

  for (const row of rows) {
    const adjustment = normalizeStockAdjustment(row.adjustment_quantity);
    if (adjustment === 0) continue;
    const sign = adjustment > 0 ? 1 : -1;
    const quantity = Math.abs(adjustment);
    const cost = quantity * (Number(row.cost_price ?? 0) || 0);
    const { kind, note } = sign === 1 ? parseCorrectionReason(row.adjustment_reason) : parseWriteOffReason(row.adjustment_reason);
    const group: StockAdjustmentGroup = sign === 1 ? 'correction' : (kind as StockWriteOffReportKind);
    const productName = row.products?.name ?? '';
    const productCategory = row.products?.category;
    const productNames = productLanguageNames(row.products);
    const unitCost = Number(row.cost_price ?? 0) || 0;
    const unit = ingredients?.get(row.product_id);
    const unitSalePrice = unit ? unitCost : Number(row.sale_price ?? 0) || 0;
    const pieces = (unit ?? 'pcs') === 'pcs' ? quantity : 0;
    const measured = unit ? { unit } : {};
    summary.entries.push({ ...measured, date: row.date, productId: row.product_id, productName, productCategory, productNames, kind, note, quantity, cost, sign, group, unitCost, unitSalePrice });

    for (const totals of [sign === 1 ? summary.additions : summary.losses, summary.byGroup[group]]) {
      totals.quantity += pieces;
      totals.cost += cost;
    }

    const day = days.get(row.date) ?? { date: row.date, lossQuantity: 0, lossCost: 0, addedQuantity: 0, addedCost: 0 };
    const product = products.get(row.product_id)
      ?? { ...measured, productId: row.product_id, productName, productCategory, productNames, lossQuantity: 0, lossCost: 0, addedQuantity: 0, addedCost: 0, days: 0, dates: new Set<string>() };
    for (const [bucket, amount] of [[day, pieces], [product, quantity]] as const) {
      if (sign === 1) {
        bucket.addedQuantity += amount;
        bucket.addedCost += cost;
      } else {
        bucket.lossQuantity += amount;
        bucket.lossCost += cost;
      }
    }
    product.dates.add(row.date);
    days.set(row.date, day);
    products.set(row.product_id, product);
  }

  summary.entries.sort((a, b) => b.date.localeCompare(a.date) || a.productName.localeCompare(b.productName));
  summary.byDay = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  summary.byProduct = [...products.values()]
    .map(({ dates, ...product }) => ({ ...product, days: dates.size }))
    .sort((a, b) => (b.lossCost + b.addedCost) - (a.lossCost + a.addedCost)
      || (b.lossQuantity + b.addedQuantity) - (a.lossQuantity + a.addedQuantity)
      || a.productName.localeCompare(b.productName));
  return summary;
}

/**
 * Whether saving `next` over `previous` deserves an instant group notice.
 * Write-offs do; corrections only appear in the daily report's album, so a
 * change that only records, raises or removes a correction sends nothing.
 */
export function shouldNotifyStockAdjustment(
  previous: Pick<RowStockAdjustment, 'sign'> | null,
  next: { kind: StockAdjustmentKind; quantity: number },
): boolean {
  const nextIsWriteOff = next.quantity > 0 && next.kind !== 'correction';
  const previousIsWriteOff = previous?.sign === -1;
  return nextIsWriteOff || previousIsWriteOff;
}

/**
 * A product's saved adjustment on a day, as it stood in the database: what the
 * write-off notice compares before and after a save, so a save that recorded
 * nothing new (the same write-off saved again, or already saved from another
 * tab) is not announced twice (WO-R24). `recordedAt` is the count's
 * `adjustment_recorded_at`, which the save keeps when the adjustment is unchanged.
 */
export interface SavedStockAdjustmentState {
  quantity: number;
  reason: string;
  recordedAt: string | null;
}

/** The saved state of a `daily_stock_counts` row; no row is no adjustment. */
export function savedStockAdjustmentState(
  row: { adjustment_quantity?: unknown; adjustment_reason?: unknown; adjustment_recorded_at?: unknown } | null | undefined,
): SavedStockAdjustmentState {
  const quantity = Number(row?.adjustment_quantity ?? 0);
  return {
    quantity: Number.isFinite(quantity) ? quantity : 0,
    reason: typeof row?.adjustment_reason === 'string' ? row.adjustment_reason : '',
    recordedAt: typeof row?.adjustment_recorded_at === 'string' ? row.adjustment_recorded_at : null,
  };
}

/** A state sent in a request body, or null when it is not one. */
export function parseSavedStockAdjustmentState(value: unknown): SavedStockAdjustmentState | null {
  if (!value || typeof value !== 'object') return null;
  const { quantity, reason, recordedAt } = value as Record<string, unknown>;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || typeof reason !== 'string'
    || (recordedAt !== null && typeof recordedAt !== 'string')) return null;
  return { quantity, reason, recordedAt };
}

/** Whether the save changed the product's adjustment: its units, reason or the moment it was recorded. */
export function stockAdjustmentStateChanged(before: SavedStockAdjustmentState, after: SavedStockAdjustmentState): boolean {
  return before.quantity !== after.quantity || before.reason !== after.reason || before.recordedAt !== after.recordedAt;
}

/**
 * Reads the product's saved adjustment just before a save, for the notice's
 * comparison. Best-effort: null when it cannot be read, and the notice then
 * goes out as it did before this check.
 */
export async function readSavedStockAdjustment(
  client: SupabaseClient,
  clubId: string,
  date: string,
  productId: string,
): Promise<SavedStockAdjustmentState | null> {
  try {
    const { data, error } = await fetchSavedAdjustment(client, clubId, { date, productId });
    return error ? null : savedStockAdjustmentState(data);
  } catch {
    return null;
  }
}

/**
 * Asks the server to tell the club's Telegram group about the write-off just
 * saved for this product and day; the server reads the saved count itself.
 * `before` is the saved adjustment read just before the save: the server
 * stays quiet when the save left it as it was.
 */
export async function notifyStockWriteOff(
  clubId: string,
  date: string,
  productId: string,
  before: SavedStockAdjustmentState | null = null,
): Promise<void> {
  try {
    await fetch('/api/stock-write-offs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clubId, date, productId, ...(before ? { before } : {}) }),
    });
  } catch {
    // Notices are best-effort.
  }
}
