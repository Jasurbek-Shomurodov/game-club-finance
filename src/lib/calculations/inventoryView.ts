import {
  calculateInventoryValue,
  calculateInventoryValueFromLatestStockCounts,
  type InventorySnapshotRow,
  type ProductValueRow,
} from './dashboardMetrics';
import { listLowStockProducts, type LowStockProductInput } from './stock';

/**
 * The bar stock's figures, computed once (docs/plans/unified-repositories-use-cases.md,
 * slice 7): the stock value at cost on either basis, which products need an
 * older count read for it, and the Dashboard's low-stock alert count. The
 * Dashboard (`buildDashboardDataFromSnapshot`) and the Telegram report
 * (`buildDailyFinanceReportInput`) compute their stock value here; the reads
 * behind it are `src/lib/repositories/inventory.ts` and
 * `src/lib/usecases/inventory.ts`.
 *
 * Two bases, never mixed, chosen by one rule (decision D3, 14 Dec 2026,
 * docs/plans/close-known-differences.md, `inventoryValueBasis`): `live` is the
 * catalog's current stock at its current cost, for a day in the club's
 * running business month (the Telegram report: only its latest day, the day
 * before business today); `counted` each product's latest saved closing count
 * on or before a day at the cost saved with it, for a day in a past month (or
 * an earlier day of the running month in the Telegram report). The
 * Dashboard (its month, a past month, its "last month" comparison) and the
 * Telegram report (its report date and its comparison month) all go through
 * `inventoryValueOn`. Saved counts are accounting snapshots: they are read as
 * saved, never recomputed.
 */

/** A catalog row as the stock value needs it: deactivated and deleted products included. */
export interface InventoryCatalogRow {
  id: string;
  tracks_inventory?: boolean | null;
  deleted_at?: string | null;
}

export function dayBefore(date: string): string {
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
 * Which days of the running month a surface shows on the catalog's current
 * stock: the Dashboard every one (`runningMonth`: its view of the running
 * month is always read now); the Telegram report only its latest day
 * (`lastClosedDay`: the day before business today, the date the scheduled run
 * reports, or later), so a catch-up or a resend for an earlier day of the month
 * is valued on that day's saved counts rather than on today's stock.
 */
export type InventoryLiveDays = 'runningMonth' | 'lastClosedDay';

/**
 * The basis of the stock value at the end of `asOf` (decision D3): `live` when
 * `asOf` is in the club's running business month (the month of
 * `businessToday`, or later) and is one of the days the surface shows live
 * (`liveDays`, the whole running month unless given), `counted` otherwise: a
 * day in a past month, or an earlier day than the surface's latest. An unknown
 * business today (null) is `counted`: a saved count never claims to be live.
 */
export function inventoryValueBasis(
  asOf: string,
  businessToday: string | null,
  liveDays: InventoryLiveDays = 'runningMonth',
): InventoryValueBasis {
  if (businessToday === null || asOf.slice(0, 7) < businessToday.slice(0, 7)) return 'counted';
  return liveDays === 'lastClosedDay' && asOf < dayBefore(businessToday) ? 'counted' : 'live';
}

/**
 * The bar's stock value at the end of `asOf` on the basis `inventoryValueBasis`
 * picks: the one rule the Dashboard and the Telegram report show it by.
 * `products` is the catalog's stock (deactivated products with stock too),
 * `rows` the saved counts with each product's latest one on or before `asOf`,
 * `liveDays` the days of the running month the surface shows live.
 */
export function inventoryValueOn({
  asOf,
  businessToday,
  liveDays,
  products,
  rows,
  businessDayStartHour,
}: {
  asOf: string;
  businessToday: string | null;
  liveDays?: InventoryLiveDays;
  products: readonly ProductValueRow[];
  rows: readonly InventorySnapshotRow[];
  businessDayStartHour?: number;
}): number {
  return inventoryValueBasis(asOf, businessToday, liveDays) === 'live'
    ? buildInventoryValue({ basis: 'live', products })
    : buildInventoryValue({ basis: 'counted', rows, asOf, businessDayStartHour });
}

/**
 * The Dashboard's "{n} low stock alerts": how many products the low-stock list
 * (`listLowStockProducts`: the Telegram report, the assistant, the restock
 * list) names, so the count and the list are one rule (decision D9): active,
 * tracked products out of stock or at or below their threshold (5 when unset
 * or unreadable).
 */
export function lowStockAlertCount(products: readonly LowStockProductInput[]): number {
  return listLowStockProducts([...products]).length;
}
