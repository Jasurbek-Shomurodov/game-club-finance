import type { InventorySnapshotRow, ProductValueRow } from '@/lib/calculations/dashboardMetrics';
import { latestCountPerProduct, productsNeedingEarlierCounts, type InventoryCatalogRow } from '@/lib/calculations/inventoryView';
import type { ProductSalesRow } from '@/lib/calculations/productSales';
import { fetchBarProductSales } from '@/lib/supabase/barProductSales';
import type { StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import {
  fetchActiveCatalogProducts,
  fetchCountsBefore,
  fetchInactiveStockProducts,
  fetchDayPurchaseLines,
  fetchProductsClosedOn,
  fetchPurchaseFilterProducts,
  fetchPurchasePage,
  fetchPurchaseSpendingRows,
  fetchStockAdjustmentRows,
  fetchStockProductRows,
  type InventoryDb,
  type PurchaseScope,
  type StockProductRow,
} from '@/lib/repositories/inventory';

/**
 * The inventory use case (docs/plans/unified-repositories-use-cases.md, slice 7):
 * the bar stock's reads for a figure or a ledger, through
 * `src/lib/repositories/inventory.ts` (and the stock readers already in
 * `src/lib/supabase`), computed with `src/lib/calculations/inventoryView.ts`
 * (`buildInventoryValue`, `productsNeedingEarlierCounts`, `lowStockAlertCount`)
 * and the stock formulas in `calculations/stock.ts` and `productSales.ts`.
 *
 * Who reads what: the Dashboard snapshot and the Telegram report read the
 * older counts of their stock value through `loadEarlierInventoryCounts`
 * (each keeps its own failure rule); Products and Stock Purchase read sales
 * per product through `loadProductSales`; the write-off ledger (Write-offs,
 * Reports' Write-offs tab) `loadStockAdjustments`; Stock Purchase its history,
 * spending and filter catalog; the assistant's stock dataset
 * `loadStockProducts`. Nothing here writes.
 */

/**
 * The older counts a stock value needs: each product of `catalog` with no
 * count in `window` among `windowRows` (`productsNeedingEarlierCounts`) has
 * its counts dated before `window.from` read. `latestOnly` keeps each
 * product's latest of them, read newest first (the Dashboard); otherwise every
 * one is given, read oldest first (the Telegram report). The catalog may still
 * be loading when this is called (each surface starts it beside its other
 * reads). Throws when the catalog or a count read fails.
 */
export async function loadEarlierInventoryCounts(
  db: InventoryDb,
  clubId: string,
  {
    catalog,
    windowRows,
    window,
    latestOnly,
  }: {
    catalog: Promise<readonly InventoryCatalogRow[]> | readonly InventoryCatalogRow[];
    windowRows: ReadonlyArray<{ product_id: string; date: string }>;
    window: { from: string; to: string };
    latestOnly: boolean;
  },
): Promise<InventorySnapshotRow[]> {
  const ids = productsNeedingEarlierCounts(await catalog, windowRows, window);
  const rows = await fetchCountsBefore(db, clubId, ids, window.from, { newestFirst: latestOnly });
  return latestOnly ? latestCountPerProduct(rows) : rows;
}

/**
 * The catalog behind the running month's stock value (`live`, decision D3), as
 * the Dashboard values it: the active products (`get_dashboard_snapshot`'s
 * `products`, read from the table here) and the deactivated, not deleted ones
 * still holding stock. The Telegram report reads it under the service role,
 * which the snapshot RPC refuses. Throws on a failed read.
 */
export async function loadLiveStockValueProducts(db: InventoryDb, clubId: string): Promise<ProductValueRow[]> {
  const [active, inactive] = await Promise.all([
    fetchActiveCatalogProducts(db, clubId),
    fetchInactiveStockProducts(db, clubId),
  ]);
  if (active.error) throw active.error;
  return [...(active.data ?? []), ...inactive];
}

/** What each product sold from `from` through `to` (`get_bar_product_sales`, or the counts summed before 149). Throws on a failed read. */
export function loadProductSales(db: InventoryDb, clubId: string, { from, to }: { from: string; to: string }): Promise<ProductSalesRow[]> {
  return fetchBarProductSales(db, clubId, from, to);
}

/** The write-off ledger of `from` through `to`: every count with an adjustment, newest day first. Throws on a failed read. */
export function loadStockAdjustments(
  db: InventoryDb,
  clubId: string,
  range: { from: string; to: string; withSalePrice: boolean },
): Promise<StockWriteOffCountRow[]> {
  return fetchStockAdjustmentRows(db, clubId, range);
}

/** The assistant's stock dataset: the whole catalog with its stock, by name. Throws an `Error` with the read's message. */
export async function loadStockProducts(db: InventoryDb, clubId: string): Promise<StockProductRow[]> {
  const result = await fetchStockProductRows(db, clubId);
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

/** Stock Purchase's filter catalog: every product the club ever had, by name. Gives `{ data, error }`. */
export function loadPurchaseFilterProducts(db: InventoryDb, clubId: string) {
  return fetchPurchaseFilterProducts(db, clubId);
}

/** Every purchase in the scope with what its cost needs (Stock Purchase's spending summary). Gives `{ data, error }`. */
export function loadPurchaseSpendingRows(db: InventoryDb, clubId: string, scope: PurchaseScope) {
  return fetchPurchaseSpendingRows(db, clubId, scope);
}

/** What was bought of these products on a day: how the MCP server's purchase preview notices one recorded twice. */
export function loadDayPurchaseLines(db: InventoryDb, clubId: string, date: string, productIds: readonly string[]) {
  return fetchDayPurchaseLines(db, clubId, date, productIds);
}

/** The products a saved stock count closes a day to (the MCP server's purchase preview). */
export function loadProductsClosedOn(db: InventoryDb, clubId: string, date: string, businessDate: string, productIds: readonly string[]) {
  return fetchProductsClosedOn(db, clubId, date, businessDate, productIds);
}

/** One page of Stock Purchase's history in the scope, newest recorded first, with the scope's count. Gives `{ data, error, count }`. */
export function loadPurchasePage(db: InventoryDb, clubId: string, scope: PurchaseScope, page: { from: number; to: number }) {
  return fetchPurchasePage(db, clubId, scope, page);
}
