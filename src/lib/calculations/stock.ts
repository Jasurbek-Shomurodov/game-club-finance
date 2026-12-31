import type { ProductUnit } from '@/types';
import { measuredIn } from './units';

export interface StockCountInput {
  previousStock: number;
  addedToday: number;
  adjustmentQuantity?: number;
  /** A negative adjustment whose reason names a write-off kind is a write-off. */
  adjustmentReason?: string | null;
  /** Units given away free under a promotion; they leave stock unsold. */
  giveawayQuantity?: number;
  /** What the day's sales used of an ingredient by tech card (263); it is charged on the products that used it. */
  recipeUsedQuantity?: number;
  closingStock: number;
  salePrice: number;
  costPrice: number;
}

/**
 * Giveaways and write-offs carry no income. Their cost is part of `barCost`
 * (cost of goods that left stock) and repeated in `giveawayCost` and
 * `writeOffCost` for reporting.
 */
export interface StockCountResult {
  soldQuantity: number;
  giveawayQuantity: number;
  giveawayCost: number;
  writeOffQuantity: number;
  writeOffCost: number;
  barIncome: number;
  barCost: number;
  barProfit: number;
}

export interface AverageCostInput {
  currentStock: number;
  currentCostPrice: number;
  purchasedQuantity: number;
  purchaseCostPrice: number;
}

export interface ClosingStockDefaultsInput {
  currentStock: number;
  purchasedToday: number;
}

export interface ClosingStockDefaults {
  previousStock: number;
  addedToday: number;
  closingStock: number;
}

export interface StockAvailability {
  availableStock: number;
  excessClosingStock: number;
  isValid: boolean;
}

export function isWholePositiveStockQuantity(value: number): boolean {
  return Number.isFinite(value) && value > 0 && Number.isInteger(value);
}

export function calculateAvailableStock(
  previousStock: number,
  addedToday: number,
  adjustmentQuantity = 0,
): number {
  return previousStock + addedToday + adjustmentQuantity;
}

/**
 * Reason of a write-off saved as a negative adjustment: "shortage" (kamomad) or
 * "expired" (eskirgan), optionally followed by ": note". Mirrors
 * `public.stock_write_off_quantity` (migration 141).
 */
export const STOCK_WRITE_OFF_REASON_PATTERN = /^(shortage|expired)(?::\s*([\s\S]*))?$/;

/**
 * Reason of a correction saved as a positive adjustment: more units were
 * counted than expected (migration 167). Optionally followed by ": note".
 */
export const STOCK_CORRECTION_REASON_PATTERN = /^correction(?::\s*([\s\S]*))?$/;

/** Units written off: the removed quantity of a write-off adjustment, else 0. */
export function stockWriteOffQuantity(adjustmentQuantity: number | undefined, adjustmentReason: string | null | undefined): number {
  const adjustment = Math.trunc(Number(adjustmentQuantity ?? 0)) || 0;
  if (adjustment >= 0) return 0;
  return STOCK_WRITE_OFF_REASON_PATTERN.test(String(adjustmentReason ?? '').trim()) ? -adjustment : 0;
}

export function normalizeGiveawayQuantity(value: number | undefined): number {
  return Math.max(0, Math.trunc(value ?? 0)) || 0;
}

export function validateStockAvailability(
  previousStock: number,
  addedToday: number,
  closingStock: number,
  adjustmentQuantity = 0,
  giveawayQuantity = 0,
  recipeUsedQuantity = 0,
): StockAvailability {
  const availableStock = calculateAvailableStock(previousStock, addedToday, adjustmentQuantity);
  const excessClosingStock = Math.max(0, closingStock + normalizeGiveawayQuantity(giveawayQuantity) + recipeUsedQuantity - availableStock);

  return {
    availableStock,
    excessClosingStock,
    isValid: availableStock >= 0 && excessClosingStock === 0,
  };
}

export function calculateSoldQuantity(
  previousStock: number,
  addedToday: number,
  closingStock: number,
  adjustmentQuantity = 0,
  giveawayQuantity = 0,
  recipeUsedQuantity = 0,
): number {
  return Math.max(0, calculateAvailableStock(previousStock, addedToday, adjustmentQuantity)
    - normalizeGiveawayQuantity(giveawayQuantity) - recipeUsedQuantity - closingStock);
}

export function calculateClosingStockFromSold(
  previousStock: number,
  addedToday: number,
  soldQuantity: number,
  adjustmentQuantity = 0,
  giveawayQuantity = 0,
): number {
  return Math.max(0, calculateAvailableStock(previousStock, addedToday, adjustmentQuantity)
    - normalizeGiveawayQuantity(giveawayQuantity) - soldQuantity);
}

export function calculateBarIncome(soldQuantity: number, salePrice: number): number {
  return soldQuantity * salePrice;
}

/** Cost of every unit that left stock: sold, given away and written off. */
export function calculateBarCost(soldQuantity: number, costPrice: number, giveawayQuantity = 0, writeOffQuantity = 0): number {
  return (soldQuantity + normalizeGiveawayQuantity(giveawayQuantity) + normalizeGiveawayQuantity(writeOffQuantity)) * costPrice;
}

export function calculateGiveawayCost(giveawayQuantity: number, costPrice: number): number {
  return normalizeGiveawayQuantity(giveawayQuantity) * costPrice;
}

export function calculateBarProfit(barIncome: number, barCost: number): number {
  return barIncome - barCost;
}

export function calculateDirectSalesSummary(
  soldQuantity: number,
  salePrice: number,
  costPrice: number,
  giveawayQuantity = 0,
  writeOffQuantity = 0,
): StockCountResult {
  const normalizedSoldQuantity = Math.max(0, soldQuantity);
  const normalizedGiveawayQuantity = normalizeGiveawayQuantity(giveawayQuantity);
  const normalizedWriteOffQuantity = normalizeGiveawayQuantity(writeOffQuantity);
  const barIncome = calculateBarIncome(normalizedSoldQuantity, salePrice);
  const barCost = calculateBarCost(normalizedSoldQuantity, costPrice, normalizedGiveawayQuantity, normalizedWriteOffQuantity);

  return {
    soldQuantity: normalizedSoldQuantity,
    giveawayQuantity: normalizedGiveawayQuantity,
    giveawayCost: calculateGiveawayCost(normalizedGiveawayQuantity, costPrice),
    writeOffQuantity: normalizedWriteOffQuantity,
    writeOffCost: normalizedWriteOffQuantity * costPrice,
    barIncome,
    barCost,
    barProfit: calculateBarProfit(barIncome, barCost),
  };
}

export function calculateStockCountSummary(input: StockCountInput): StockCountResult {
  const soldQuantity = calculateSoldQuantity(
    input.previousStock,
    input.addedToday,
    input.closingStock,
    input.adjustmentQuantity,
    input.giveawayQuantity,
    input.recipeUsedQuantity,
  );
  return calculateDirectSalesSummary(
    soldQuantity,
    input.salePrice,
    input.costPrice,
    input.giveawayQuantity,
    stockWriteOffQuantity(input.adjustmentQuantity, input.adjustmentReason),
  );
}

export function calculateWeightedAverageCost(input: AverageCostInput): number {
  const currentStock = Math.max(0, input.currentStock);
  const purchasedQuantity = Math.max(0, input.purchasedQuantity);
  const totalQuantity = currentStock + purchasedQuantity;

  if (totalQuantity === 0) return 0;
  if (currentStock === 0) return input.purchaseCostPrice;
  if (purchasedQuantity === 0) return input.currentCostPrice;

  return (
    (currentStock * input.currentCostPrice) +
    (purchasedQuantity * input.purchaseCostPrice)
  ) / totalQuantity;
}

export function calculateClosingStockDefaults(input: ClosingStockDefaultsInput): ClosingStockDefaults {
  const currentStock = Math.max(0, input.currentStock);
  const addedToday = Math.max(0, input.purchasedToday);

  return {
    previousStock: Math.max(0, currentStock - addedToday),
    addedToday,
    closingStock: currentStock,
  };
}

/** Significant digits a JavaScript number carries without changing them. */
const EXACT_DIGITS = 15;

/**
 * What one unit costs when `quantity` of them were bought for `totalPaid`
 * whole UZS: exact where the division ends (1 000 g for 12 500 is 12.5 a
 * gram), otherwise cut, never rounded up, after ten decimals. So quantity x
 * cost is what was paid to far less than a sum, and never above it: the bar
 * till is checked to the last fraction (255), and one holding exactly what was
 * paid must be able to pay it. The same total and quantity always give the
 * same number, which a retried purchase is recognised by (119).
 */
export function unitCostOfTotal(totalPaid: number, quantity: number): number {
  if (!(quantity > 0) || !(totalPaid > 0)) return 0;
  const wholeDigits = String(Math.trunc(totalPaid / quantity)).length;
  const scale = BigInt(10) ** BigInt(Math.max(0, Math.min(10, EXACT_DIGITS - wholeDigits)));
  return Number((BigInt(Math.trunc(totalPaid)) * scale) / BigInt(Math.trunc(quantity))) / Number(scale);
}

export interface DatedStockClosing {
  product_id: string;
  date: string;
  closing_stock: number;
}

export interface DatedStockPurchase {
  product_id: string;
  date: string;
  quantity: number;
  cost_price: number;
}

/** Purchases on the closing date are already represented in its saved balance. */
export function calculateStockOpeningBalances(
  counts: DatedStockClosing[],
  purchases: DatedStockPurchase[],
  selectedDate: string,
  isCurrentDate: boolean,
): Record<string, number> {
  const latest = new Map<string, DatedStockClosing>();
  for (const count of counts) {
    if (count.date >= selectedDate) continue;
    const previous = latest.get(count.product_id);
    if (!previous || count.date > previous.date) latest.set(count.product_id, count);
  }
  const balances = Object.fromEntries(
    [...latest].map(([id, count]) => [id, Number(count.closing_stock)]),
  );
  for (const purchase of purchases) {
    const previous = latest.get(purchase.product_id);
    if (purchase.date >= selectedDate || (previous && purchase.date <= previous.date)) continue;
    // Without a first closing, today's opening derives from live stock. For
    // historical dates use only the ledger up to that date, never future stock.
    if (!previous && isCurrentDate) continue;
    balances[purchase.product_id] = (balances[purchase.product_id] ?? 0) + Number(purchase.quantity);
  }
  return balances;
}

/**
 * What there was of an ingredient (263) at the start of `date`, a past day
 * before its first count: worked back from the first later count, or from live
 * stock with no count at all, less what was bought since. Null when a count
 * before `date` already gives its opening. Mirrors
 * `ingredient_opening_before_counts`.
 */
export function ingredientOpeningBeforeCounts({ date, currentStock, firstCount, purchases }: {
  date: string;
  currentStock: number;
  /** The ingredient's very first count, if it has one. */
  firstCount: { date: string; previous_stock: number } | undefined;
  /** Its purchases from `date` on. */
  purchases: ReadonlyArray<{ date: string; quantity: number }>;
}): number | null {
  if (firstCount && firstCount.date < date) return null;
  const bought = purchases.reduce((sum, purchase) => (
    purchase.date >= date && (!firstCount || purchase.date < firstCount.date) ? sum + Number(purchase.quantity) : sum
  ), 0);
  return Math.max(0, Number(firstCount ? firstCount.previous_stock : currentStock) - bought);
}

/** Threshold used when a product has no explicit low-stock threshold. */
export const LOW_STOCK_DEFAULT = 5;

export type StockLevel = 'out' | 'low' | 'ok';

export function resolveLowStockThreshold(threshold: number | null | undefined): number {
  return threshold === null || threshold === undefined || !Number.isFinite(Number(threshold))
    ? LOW_STOCK_DEFAULT
    : Number(threshold);
}

/** A tracked product with some stock left at or below its threshold. */
export function isLowStock(currentStock: number, threshold: number | null | undefined): boolean {
  return currentStock > 0 && currentStock <= resolveLowStockThreshold(threshold);
}

export function stockLevel(currentStock: number, threshold: number | null | undefined): StockLevel {
  if (currentStock <= 0) return 'out';
  return isLowStock(currentStock, threshold) ? 'low' : 'ok';
}

export interface LowStockProductInput {
  name: string;
  current_stock: number | string | null;
  low_stock_threshold: number | string | null;
  tracks_inventory?: boolean | null;
  is_active?: boolean | null;
  is_deleted?: boolean | null;
  /** What an ingredient is counted in (263). */
  unit?: string | null;
}

export interface LowStockProduct {
  name: string;
  currentStock: number;
  threshold: number;
  /** What both are counted in; absent means pieces (263). */
  unit?: ProductUnit;
  level: Exclude<StockLevel, 'ok'>;
}

/**
 * Active, tracked products that are out of stock or at/below their threshold.
 * Out-of-stock items come first, then the lowest remaining stock.
 */
export function listLowStockProducts(products: LowStockProductInput[]): LowStockProduct[] {
  return products
    .filter((product) => product.is_active !== false && product.is_deleted !== true && product.tracks_inventory !== false)
    .map((product) => {
      const currentStock = Number(product.current_stock ?? 0) || 0;
      const threshold = resolveLowStockThreshold(product.low_stock_threshold === null ? null : Number(product.low_stock_threshold));
      return { name: product.name, currentStock, threshold, ...measuredIn(product.unit), level: stockLevel(currentStock, threshold) };
    })
    .filter((product): product is LowStockProduct => product.level !== 'ok')
    .sort((a, b) => a.currentStock - b.currentStock || a.name.localeCompare(b.name, 'ru'));
}

export interface StockTotalsRowInput {
  tracksInventory: boolean;
  previousStock: number;
  addedToday: number;
  adjustmentQuantity?: number;
  adjustmentReason?: string | null;
  giveawayQuantity?: number;
  /** What the day's sales used of an ingredient by tech card (263). */
  recipeUsedQuantity?: number;
  /** False for stock counted in grams or millilitres: its amounts have no place in a total of pieces. */
  countedInPieces?: boolean;
  closingStock: number;
  /** Direct sold quantity; used only for made-to-order products. */
  soldQuantity: number;
  salePrice: number;
  costPrice: number;
  /** Cost of the selected date's purchase receipts for this product. */
  purchaseCost?: number;
  /**
   * The saved count's `charge_credit` (migration 228): what shortages charged
   * to staff took off this row's bar cost. Never more than the row's write-off
   * cost as shown. Absent or 0: nothing charged.
   */
  chargeCredit?: number;
}

/** A row's figures with its charge credit already taken off `barCost` and added to `barProfit`. */
export interface StockRowSummary extends StockCountResult {
  /** What charges took off this row's bar cost: the saved credit, capped at its write-off cost. */
  chargeCredit: number;
}

export interface StockTotals {
  sold: number;
  giveaways: number;
  giveawayCost: number;
  /** Write-offs at cost, before any charge credit: the loss. */
  writeOffCost: number;
  /** What shortages charged to staff took off bar cost (Σ `chargeCredit`, 228). */
  chargeCredit: number;
  income: number;
  /** Bar profit as saved: net of `chargeCredit`. */
  profit: number;
  stockValue: number;
  previous: number;
  added: number;
  purchaseCost: number;
}

/**
 * The part of a saved charge credit a row keeps: never below 0 and never more
 * than the row's write-off cost (the database's cap, 228), so an unsaved edit
 * that lowers the write-off lowers it too. The database recalculates it on save.
 */
export function rowChargeCredit(chargeCredit: number | undefined, writeOffCost: number): number {
  const credit = Number(chargeCredit ?? 0) || 0;
  return Math.max(0, Math.min(credit, writeOffCost));
}

/**
 * Per-row sold quantity, income, cost and profit using the canonical formulas.
 * Cost and profit are the saved figures': less the row's charge credit (228).
 */
export function summarizeStockRow(row: StockTotalsRowInput): StockRowSummary {
  const summary = row.tracksInventory
    ? calculateStockCountSummary({
      previousStock: row.previousStock,
      addedToday: row.addedToday,
      adjustmentQuantity: row.adjustmentQuantity,
      adjustmentReason: row.adjustmentReason,
      giveawayQuantity: row.giveawayQuantity,
      recipeUsedQuantity: row.recipeUsedQuantity,
      closingStock: row.closingStock,
      salePrice: row.salePrice,
      costPrice: row.costPrice,
    })
    : calculateDirectSalesSummary(row.soldQuantity, row.salePrice, row.costPrice, row.giveawayQuantity);
  const chargeCredit = rowChargeCredit(row.chargeCredit, summary.writeOffCost);
  return {
    ...summary,
    barCost: summary.barCost - chargeCredit,
    barProfit: summary.barProfit + chargeCredit,
    chargeCredit,
  };
}

/**
 * Closing-stock totals. Made-to-order products contribute sales but no stock
 * quantities, stock value or purchase cost. `previous` and `added` are pieces:
 * ingredients in grams or millilitres add only their value and cost.
 */
export function summarizeStockRows(rows: StockTotalsRowInput[]): StockTotals {
  return rows.reduce<StockTotals>(
    (acc, row) => {
      const summary = summarizeStockRow(row);
      acc.sold += summary.soldQuantity;
      acc.giveaways += summary.giveawayQuantity;
      acc.giveawayCost += summary.giveawayCost;
      acc.writeOffCost += summary.writeOffCost;
      acc.chargeCredit += summary.chargeCredit;
      acc.income += summary.barIncome;
      acc.profit += summary.barProfit;
      if (row.tracksInventory) {
        acc.stockValue += row.closingStock * row.costPrice;
        if (row.countedInPieces !== false) {
          acc.previous += row.previousStock;
          acc.added += row.addedToday;
        }
        acc.purchaseCost += row.purchaseCost ?? 0;
      }
      return acc;
    },
    { sold: 0, giveaways: 0, giveawayCost: 0, writeOffCost: 0, chargeCredit: 0, income: 0, profit: 0, stockValue: 0, previous: 0, added: 0, purchaseCost: 0 },
  );
}

/**
 * Units left across the rows: the closing counts of tracked products. A
 * made-to-order product holds no stock, so it adds nothing (as in
 * `summarizeStockRows`, whose stock value counts the same rows).
 */
export function sumStockUnitsLeft(rows: ReadonlyArray<Pick<StockTotalsRowInput, 'tracksInventory' | 'closingStock'>>): number {
  return rows.reduce((sum, row) => (row.tracksInventory ? sum + row.closingStock : sum), 0);
}
