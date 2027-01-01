import type { SupabaseClient } from '@supabase/supabase-js';
import { STOCK_CORRECTION_REASON_PATTERN, STOCK_WRITE_OFF_REASON_PATTERN } from './calculations/stock';
import type { ProductUnit } from '../types';
import { measuredIn } from './calculations/units';
import { productLanguageNames, type ProductLanguageNames } from './productNames';
import { fetchSavedAdjustment } from './repositories/inventory';
import { isMissingDatabaseFunction } from './supabase/errors';
import type { StockWriteErrorLike } from './stockWriteErrors';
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
 * Nobody enters a shortage or a correction: the dialog takes what was counted
 * and `stockCountOutcome` says what it means (migration 269). Pages save through
 * `saveStockAdjustment`: a count through record_stock_count, which works the
 * direction out again and refuses a result other than the count, on the open day
 * with what was sold up to it (record_stock_count_with_sales, 274); an expired item
 * or a removal through record_stock_write_off (migration 188). Each applies to the
 * product's saved count, so the day's saved sales always win over the copy the
 * page loaded. `applyStockWriteOff` only checks the request against that copy first.
 */
export const STOCK_WRITE_OFF_KINDS = ['shortage', 'expired'] as const;
export type StockWriteOffKind = (typeof STOCK_WRITE_OFF_KINDS)[number];
/** A negative adjustment saved before write-offs existed, with a free-text reason. */
export type StockWriteOffReportKind = StockWriteOffKind | 'other';
/** The kinds the write-off dialog saves: the two losses and a surplus correction. */
export type StockAdjustmentKind = StockWriteOffKind | 'correction';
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

/**
 * Closing stock the row would have without its current adjustment. Below 0
 * once the day's sales used units a correction had added.
 */
function unadjustedClosingStock(row: ClosingStockRowData): number {
  return normalizeStockCount(row.closingStock) - normalizeStockAdjustment(row.adjustmentQuantity);
}

/** Most units a row can write off: what is left once its current adjustment is taken back (never below 0). */
export function maxWriteOffQuantity(row: ClosingStockRowData): number {
  return Math.max(0, unadjustedClosingStock(row));
}

/** The stock the app shows for a row now, its recorded adjustment included: what a count is compared with. */
export function currentRowStock(row: ClosingStockRowData): number {
  return normalizeStockCount(row.closingStock);
}

/** Units of the row's product saved as sold on its day, free units not included. */
export function savedRowSales(row: ClosingStockRowData): number {
  return normalizeStockCount(row.soldQuantity);
}

export interface StockCountOutcome {
  /** The stock the app shows now, the row's own shortage or correction included. */
  expected: number;
  /** Units sold up to the count that are not saved yet; saved together with it (274). */
  newSales: number;
  /** What should be on the shelf: expected - newSales. Below 0 when more was sold than the app had. */
  left: number;
  /** counted - left: below 0 units are missing, above 0 there are extra ones. */
  difference: number;
  /** What the count found; null when it matches, and then only new sales are saved. */
  kind: 'shortage' | 'correction' | null;
  /** Units missing or extra, never negative. */
  quantity: number;
  /** The day's total with what is already recorded: what is stored. 0 units remove the record. */
  total: { kind: 'shortage' | 'correction'; quantity: number };
  /** Units this count adds to the day's shortage, or 0: what it costs. */
  newlyMissing: number;
}

/**
 * What `counted` units on the shelf mean for a row: the difference from the
 * stock the app shows joins what the row already carries (+2 recorded, 8 shown
 * and 7 counted are 1 missing, and +1 stays). `record_stock_count` (269) works
 * out the same.
 *
 * `soldToday` is the day's whole sold number up to the count, where it was asked
 * for. What is not saved of it is off the shelf already, so it comes off the stock
 * first: 9 shown, 2 sold and not entered, 7 counted match (274).
 */
export function stockCountOutcome(row: ClosingStockRowData, counted: number, soldToday?: number): StockCountOutcome {
  const expected = currentRowStock(row);
  const savedSales = savedRowSales(row);
  const newSales = Math.max(0, normalizeStockCount(soldToday ?? savedSales) - savedSales);
  const left = expected - newSales;
  const difference = normalizeStockCount(counted) - left;
  const recorded = normalizeStockAdjustment(row.adjustmentQuantity);
  const total = recorded + difference;
  return {
    expected,
    newSales,
    left,
    difference,
    kind: difference === 0 ? null : difference < 0 ? 'shortage' : 'correction',
    quantity: Math.abs(difference),
    total: { kind: total < 0 ? 'shortage' : 'correction', quantity: Math.abs(total) },
    newlyMissing: Math.max(0, Math.max(0, -total) - Math.max(0, -recorded)),
  };
}

/**
 * Whether the day's saved count has sales of the row's product (for an
 * ingredient, units tech cards used). Without them, units sold today and not
 * entered yet cannot be told from missing ones.
 */
export function hasSavedSales(row: ClosingStockRowData): boolean {
  return savedRowSales(row) > 0 || normalizeStockCount(row.recipeUsed ?? 0) > 0;
}

/** What the club's saved counts say about the day before the open one (`fetchDayBeforeCounts`). */
export interface DayBeforeCounts {
  date: string;
  /** Products with a row on that day. */
  counted: number;
  /** The club saved counts before that day. */
  hasEarlier: boolean;
}

/**
 * The day before when its sheet is not saved though the club has earlier
 * counts, else null. A saved sheet has a row for every product; write-offs and
 * counts recorded one by one on a day whose sheet was never saved leave a few
 * (also after one is removed). So the sheet is saved when more than half as
 * many products as the club tracks now have a row, which leaves room for
 * products added since.
 */
export function unsavedDayBefore(day: DayBeforeCounts | null, trackedProducts: number): string | null {
  return day && day.hasEarlier && day.counted <= trackedProducts / 2 ? day.date : null;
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
  const signed = writeOff.kind === 'correction' ? quantity : -quantity;
  if (base + signed < 0) {
    throw new StockWriteOffError('exceeds_stock', row.product.name, Math.max(0, base));
  }

  return {
    ...row,
    adjustmentQuantity: String(quantity > 0 ? signed : 0),
    adjustmentReason: quantity > 0 ? formatWriteOffReason(writeOff.kind, writeOff.note) : '',
    closingStock: String(base + (quantity > 0 ? signed : 0)),
  };
}

/** What the write-off dialog asks a page to save for one product. */
export interface StockWriteOffInput {
  productId: string;
  /** "correction" adds units counted above the expected stock; the others remove them. */
  kind: StockAdjustmentKind;
  /** 0 removes the product's write-off or correction for the day. */
  quantity: number;
  note: string;
  /**
   * Set when units were counted: `kind` and `quantity` are then the day's total this
   * makes (`stockCountOutcome`), and `expected` is the stock that was on screen.
   * `sold` is there when the day's sales up to the count were asked for: the whole
   * number, and the saved one that was on screen.
   */
  count?: { counted: number; expected: number; sold?: { total: number; shown: number } };
}

/** The refusal of a count with new sales on a database before migration 274; nothing was saved. */
export function countTakesNoSales(error: StockWriteErrorLike | null, input: StockWriteOffInput): boolean {
  return input.count?.sold !== undefined && isMissingDatabaseFunction(
    error && { code: error.code ?? undefined, message: error.message ?? undefined }, 'record_stock_count_with_sales',
  );
}

/**
 * Saves the dialog's record for one product and day: a count as the count
 * itself, so the database works out the direction and checks the result
 * (record_stock_count, 269), and with the day's sales in the same save where they
 * were asked for (record_stock_count_with_sales, 274); an expired item or a removal
 * through record_stock_write_off. `sheet` is every product's count of a past day that
 * has none saved, saved together with the count. Gives the database's `{ error }`.
 *
 * On a database before 274 a count with nothing new sold is saved as before it, the
 * same record; one with new sales is refused (`countTakesNoSales`), never half saved.
 */
export async function saveStockAdjustment(
  client: SupabaseClient,
  clubId: string,
  date: string,
  input: StockWriteOffInput,
  sheet?: readonly object[],
): Promise<{ error: StockWriteErrorLike | null }> {
  if (!input.count) return client.rpc('record_stock_write_off', stockWriteOffRpcArgs(clubId, date, input));
  const count = {
    p_club_id: clubId,
    p_date: date,
    p_product_id: input.productId,
    p_counted: input.count.counted,
    p_expected: input.count.expected,
    p_note: input.note.trim() || null,
  };
  const { sold } = input.count;
  if (sold) {
    const { error } = await client.rpc('record_stock_count_with_sales', { ...count, p_sold: sold.total, p_sold_shown: sold.shown });
    if (sold.total !== sold.shown || !countTakesNoSales(error, input)) return { error };
  }
  return client.rpc('record_stock_count', { ...count, ...(sheet ? { p_sheet: sheet } : {}) });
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
