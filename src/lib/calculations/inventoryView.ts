import {
  calculateInventoryValue,
  calculateInventoryValueFromLatestStockCounts,
  type InventorySnapshotRow,
  type ProductValueRow,
} from './dashboardMetrics';
import type { Product } from '@/types';

/**
 * The bar stock's figures, computed once (docs/plans/unified-repositories-use-cases.md,
 * slice 7): the stock value at cost on either basis, which products need an
 * older count read for it, and the Dashboard's low-stock alert count. The
 * Dashboard (`buildDashboardDataFromSnapshot`) and the Telegram report
 * (`buildDailyFinanceReportInput`) compute their stock value here; the reads
 * behind it are `src/lib/repositories/inventory.ts` and
 * `src/lib/usecases/inventory.ts`.
 *
 * Two bases, never mixed (decision D3, still open): `live` is the catalog's
 * current stock at its current cost (the Dashboard's running month), `counted`
 * each product's latest saved closing count on or before a day at the cost
 * saved with it (a past month on the Dashboard, its "last month" comparison,
 * and the Telegram report). Saved counts are accounting snapshots: they are
 * read as saved, never recomputed.
 */

/** A catalog row as the stock value needs it: deactivated and deleted products included. */
export interface InventoryCatalogRow {
  id: string;
  tracks_inventory?: boolean | null;
  deleted_at?: string | null;
}

function dayBefore(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/**
 * Products with no count in the window that may still hold stock value at its
 * end: their latest count is older (a deactivated product is never counted
 * again). Untracked products and ones deleted before the window (stock is zero
 * from the deletion day; the extra day covers the business-day start hour) are
 * left out. The one rule the Dashboard and the Telegram report use to read
 * those older counts.
 */
export function productsNeedingEarlierCounts(
  catalog: readonly InventoryCatalogRow[],
  windowRows: ReadonlyArray<{ product_id: string; date: string }>,
  window: { from: string; to: string },
): string[] {
  const covered = new Set(
    windowRows.filter((row) => row.date >= window.from && row.date <= window.to).map((row) => row.product_id),
  );
  const deletedBefore = dayBefore(window.from);
  return catalog
    .filter((product) => product.tracks_inventory !== false
      && !(product.deleted_at && product.deleted_at.slice(0, 10) < deletedBefore)
      && !covered.has(product.id))
    .map((product) => product.id);
}

/** Each product's latest count by date; on a tie the first row seen stays. */
export function latestCountPerProduct(rows: readonly InventorySnapshotRow[]): InventorySnapshotRow[] {
  const latest = new Map<string, InventorySnapshotRow>();
  for (const row of rows) {
    const found = latest.get(row.product_id);
    if (!found || row.date > found.date) latest.set(row.product_id, row);
  }
  return [...latest.values()];
}

export type InventoryValueBasis = 'live' | 'counted';

export type InventoryValueInput =
  /** The catalog's current stock at its current cost (tracked products only). */
  | { basis: 'live'; products: readonly ProductValueRow[] }
  /**
   * Each product's latest saved count on or before `asOf`, however old, at its
   * saved cost; a product deleted on or before `asOf` (in the club's business
   * days, which start at `businessDayStartHour`) is worth nothing.
   */
  | { basis: 'counted'; rows: readonly InventorySnapshotRow[]; asOf: string; businessDayStartHour?: number };

/** The bar's stock value at cost on one basis: the one function every surface computes it with. */
export function buildInventoryValue(input: InventoryValueInput): number {
  if (input.basis === 'live') return calculateInventoryValue([...input.products]);
  return calculateInventoryValueFromLatestStockCounts(
    input.rows.filter((row) => row.date <= input.asOf),
    input.asOf,
    input.businessDayStartHour ?? 0,
  );
}

/**
 * The Dashboard's "{n} low stock alerts": tracked products at or below their
 * threshold (`low_stock_threshold ?? 5`), out of stock included. On the
 * catalog's usual thresholds (0 and up) it counts what `listLowStockProducts`
 * lists (the Telegram report, the assistant, the restock list); the agreement
 * test holds the two together.
 */
export function lowStockAlertCount(
  products: ReadonlyArray<Pick<Product, 'tracks_inventory' | 'current_stock' | 'low_stock_threshold'>>,
): number {
  return products.filter(
    (product) => product.tracks_inventory !== false
      && product.current_stock <= (product.low_stock_threshold ?? 5),
  ).length;
}
