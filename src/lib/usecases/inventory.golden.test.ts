import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  calculateInventoryValue,
  calculateInventoryValueFromLatestStockCounts,
  type InventorySnapshotRow,
  type ProductValueRow,
} from '@/lib/calculations/dashboardMetrics';
import { buildInventoryValue, lowStockAlertCount, type InventoryCatalogRow } from '@/lib/calculations/inventoryView';
import { addDaysIso } from '@/lib/telegram/sendDailyFinanceReport';
import { fetchAllRows } from '@/lib/supabase/pagination';
import type { PurchaseScope } from '@/lib/repositories/inventory';
import {
  loadEarlierInventoryCounts,
  loadPurchasePage,
  loadPurchaseSpendingRows,
  loadStockAdjustments,
} from './inventory';

/**
 * Golden test for the bar stock moving into one repository and one use case
 * (docs/plans/unified-repositories-use-cases.md, slice 7). The oracles are the
 * code as it stood at HEAD 8337932, copied verbatim below: the Dashboard's
 * older-count read (`fetchEarlierInventoryRows` in `supabase/dashboardSnapshot.ts`,
 * with `productsNeedingEarlierCounts` and `latestCountPerProduct` from
 * `calculations/dashboardSnapshot.ts`), the Telegram report's
 * (`productsNeedingEarlierCounts` and `getEarlierInventoryRows` in
 * `telegram/sendDailyFinanceReport.ts`), the Dashboard's stock value, its
 * "last month" comparison and its low-stock count (`calculateDashboardInventoryValue`
 * and `buildDashboardDataFromSnapshot`), the Telegram report's two stock values
 * (`buildDailyFinanceReportInput`), and the query chains of the write-off
 * ledger (`StockAdjustmentsLedger.tsx`) and Stock Purchase's spending and
 * history (`StockPurchasePage.tsx`). On 300 generated catalogs every new
 * function gives what the old code gave, to the last digit, with the same reads
 * in the same order.
 */

// ---- Oracles: the old code, verbatim ----------------------------------------------------------

/** calculations/dashboardSnapshot.ts: productsNeedingEarlierCounts. */
function oldDashboardProductsNeedingEarlierCounts(
  catalog: readonly InventoryCatalogRow[],
  windowRows: ReadonlyArray<{ product_id: string; date: string }>,
  window: { from: string; to: string },
): string[] {
  const covered = new Set(
    windowRows.filter((row) => row.date >= window.from && row.date <= window.to).map((row) => row.product_id),
  );
  const day = new Date(`${window.from}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  const deletedBefore = day.toISOString().slice(0, 10);
  return catalog
    .filter((product) => product.tracks_inventory !== false
      && !(product.deleted_at && product.deleted_at.slice(0, 10) < deletedBefore)
      && !covered.has(product.id))
    .map((product) => product.id);
}

/** calculations/dashboardSnapshot.ts: latestCountPerProduct. */
function oldLatestCountPerProduct(rows: readonly InventorySnapshotRow[]): InventorySnapshotRow[] {
  const latest = new Map<string, InventorySnapshotRow>();
  for (const row of rows) {
    const found = latest.get(row.product_id);
    if (!found || row.date > found.date) latest.set(row.product_id, row);
  }
  return [...latest.values()];
}

const DEBT_ID_CHUNK = 100;
function chunked<T>(items: readonly T[], size = DEBT_ID_CHUNK): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
function asLoadError(error: unknown): { message: string } {
  return { message: (error as { message?: string } | null)?.message ?? String(error) };
}

/** supabase/dashboardSnapshot.ts: fetchEarlierInventoryRows. */
async function oldDashboardEarlierRows(
  supabase: SupabaseClient,
  clubId: string,
  catalog: Promise<InventoryCatalogRow[]>,
  windowRows: InventorySnapshotRow[],
  window: { from: string; to: string },
): Promise<{ rows: InventorySnapshotRow[]; error: { message: string } | null }> {
  try {
    const ids = oldDashboardProductsNeedingEarlierCounts(await catalog, windowRows, window);
    const results = await Promise.all(chunked(ids).map((chunk) => fetchAllRows<InventorySnapshotRow>(() =>
      supabase
        .from('daily_stock_counts')
        .select('product_id,date,closing_stock,cost_price,products(tracks_inventory,deleted_at)')
        .eq('club_id', clubId)
        .in('product_id', chunk)
        .lt('date', window.from)
        .order('date', { ascending: false })
        .order('product_id', { ascending: true }),
    )));
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;
    return { rows: oldLatestCountPerProduct(results.flatMap((result) => result.data ?? [])), error: null };
  } catch (error) {
    return { rows: [], error: asLoadError(error) };
  }
}

/** telegram/sendDailyFinanceReport.ts: productsNeedingEarlierCounts. */
function oldTelegramProductsNeedingEarlierCounts(
  products: readonly InventoryCatalogRow[],
  windowRows: ReadonlyArray<{ product_id: string; date: string }>,
  windowFrom: string,
  asOf: string,
): string[] {
  const covered = new Set(windowRows.filter((row) => row.date <= asOf).map((row) => row.product_id));
  const deletedBefore = addDaysIso(windowFrom, -1);
  return products
    .filter((product) => product.tracks_inventory !== false
      && !(product.deleted_at && product.deleted_at.slice(0, 10) < deletedBefore)
      && !covered.has(product.id))
    .map((product) => product.id);
}

const PRODUCT_ID_CHUNK = 100;

/** telegram/sendDailyFinanceReport.ts: getEarlierInventoryRows. */
async function oldTelegramEarlierRows(
  supabase: SupabaseClient,
  clubId: string,
  productIds: string[],
  before: string,
): Promise<InventorySnapshotRow[]> {
  if (productIds.length === 0) return [];
  try {
    const chunks: string[][] = [];
    for (let index = 0; index < productIds.length; index += PRODUCT_ID_CHUNK) {
      chunks.push(productIds.slice(index, index + PRODUCT_ID_CHUNK));
    }
    const results = await Promise.all(chunks.map((ids) => fetchAllRows<InventorySnapshotRow>(() =>
      supabase
        .from('daily_stock_counts')
        .select('product_id,date,closing_stock,cost_price,products(tracks_inventory,deleted_at)')
        .eq('club_id', clubId)
        .in('product_id', ids)
        .lt('date', before)
        .order('date', { ascending: true })
        .order('product_id', { ascending: true }),
    )));
    const error = results.find((result) => result.error)?.error;
    if (error) throw error;
    return results.flatMap((result) => (result.data ?? []) as InventorySnapshotRow[]);
  } catch {
    return [];
  }
}

/** calculations/dashboardMetrics.ts: calculateDashboardInventoryValue. */
function oldCalculateDashboardInventoryValue(
  period: string,
  liveInventoryValue: number,
  rows: InventorySnapshotRow[],
  range: { from: string; to: string },
  businessDayStartHour = 0,
): number {
  if (period !== 'lastMonth') return liveInventoryValue;
  return calculateInventoryValueFromLatestStockCounts(
    rows.filter((row) => row.date <= range.to),
    range.to,
    businessDayStartHour,
  );
}

/** calculations/dashboardSnapshot.ts: the stock value, comparison and low-stock count of buildDashboardDataFromSnapshot. */
function oldDashboardStock(
  period: string,
  products: Array<ProductValueRow & { low_stock_threshold: number | null }>,
  inactive: ProductValueRow[],
  inventoryRows: InventorySnapshotRow[],
  range: { from: string; to: string },
  comparison: { from: string; to: string },
  businessDayStartHour: number,
) {
  const liveInventoryValue = calculateInventoryValue([...products, ...inactive]);
  return {
    inventoryValue: oldCalculateDashboardInventoryValue(period, liveInventoryValue, inventoryRows, range, businessDayStartHour),
    inventoryComparisonValue: calculateInventoryValueFromLatestStockCounts(
      inventoryRows.filter((row) => row.date <= comparison.to),
      comparison.to,
      businessDayStartHour,
    ),
    lowStockCount: products.filter(
      (product) => product.tracks_inventory !== false
        && product.current_stock <= (product.low_stock_threshold ?? 5),
    ).length,
  };
}

/** telegram/dailyFinanceReport.ts: the two stock values of buildDailyFinanceReportInput. */
function oldTelegramStock(
  inventoryHistory: InventorySnapshotRow[],
  previousMonthTo: string,
  businessDate: string,
  businessDayStartHour: number,
) {
  // sendDailyFinanceReport.ts hands the comparison month's rows over already cut at its end.
  const previousMonthInventoryRows = inventoryHistory.filter((row) => row.date <= previousMonthTo);
  return {
    previousInventoryValue: calculateInventoryValueFromLatestStockCounts(
      previousMonthInventoryRows ?? [],
      previousMonthTo,
      businessDayStartHour,
    ),
    inventoryValue: calculateInventoryValueFromLatestStockCounts(
      inventoryHistory.filter((row) => row.date <= businessDate),
      businessDate,
      businessDayStartHour,
    ),
  };
}

// ---- Generated catalogs ----------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const iso = (day: number) => new Date(Date.UTC(2026, 6, 1 + day)).toISOString().slice(0, 10);

interface Club {
  catalog: InventoryCatalogRow[];
  products: Array<ProductValueRow & { id: string; name: string; low_stock_threshold: number | null }>;
  inactive: ProductValueRow[];
  counts: InventorySnapshotRow[];
  hour: number;
}

function club(seed: number): Club {
  const next = random(seed);
  // Now and then more than one `in` read's worth of products.
  const size = next() < 0.05 ? 120 + Math.floor(next() * 120) : Math.floor(next() * 14);
  const catalog: InventoryCatalogRow[] = [];
  const products: Club['products'] = [];
  const inactive: ProductValueRow[] = [];
  const counts: InventorySnapshotRow[] = [];
  for (let index = 0; index < size; index += 1) {
    const id = `p${String(index).padStart(3, '0')}`;
    const tracks = next() < 0.85;
    const deletedAt = next() < 0.15 ? `${iso(Math.floor(next() * 150))}T${String(Math.floor(next() * 24)).padStart(2, '0')}:30:00+00:00` : null;
    const product = {
      tracks_inventory: tracks,
      deleted_at: deletedAt,
    };
    catalog.push({ id, ...product });
    const cost = Math.round(next() * 40) * 250 + (next() < 0.2 ? 0.33 : 0);
    const stock = Math.floor(next() * 30);
    const threshold = next() < 0.2 ? null : Math.floor(next() * 8);
    // Thresholds of 0 and up: there the old count and the low-stock list agree (D9 made the count the list's length).
    if (next() < 0.8) products.push({ id, name: id, current_stock: stock, cost_price: cost, tracks_inventory: tracks, low_stock_threshold: threshold });
    else if (stock > 0) inactive.push({ current_stock: stock, cost_price: cost, tracks_inventory: tracks });
    for (let count = Math.floor(next() * 6); count > 0; count -= 1) {
      counts.push({
        product_id: id,
        date: iso(Math.floor(next() * 150)),
        closing_stock: Math.floor(next() * 40),
        cost_price: cost,
        products: next() < 0.5 ? product : [product],
      });
    }
  }
  // As the window reads give them: by day, then product.
  counts.sort((a, b) => a.date.localeCompare(b.date) || a.product_id.localeCompare(b.product_id));
  return { catalog, products, inactive, counts, hour: next() < 0.5 ? 0 : 6 };
}

const CLUBS = Array.from({ length: 300 }, (_, seed) => club(seed + 1));

type Call = [string, unknown[]];

/**
 * A client that answers a count read by its filters (club, products, before a
 * day, the order asked) and logs every read in order; `fail` fails the read of
 * the given number.
 */
function counting(counts: InventorySnapshotRow[], log: string[] = [], fail?: number) {
  let reads = 0;
  return {
    from: vi.fn((table: string) => {
      const calls: Call[] = [];
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'or', 'order']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
      }
      chain.range = (from: number, to: number) => {
        calls.push(['range', [from, to]]);
        log.push(`${table} ${JSON.stringify(calls)}`);
        reads += 1;
        if (reads === fail) return Promise.resolve({ data: null, error: { message: 'denied' } });
        const ids = calls.find(([method]) => method === 'in')?.[1][1] as string[] | undefined;
        const before = calls.find(([method]) => method === 'lt')?.[1][1] as string | undefined;
        const ascending = (calls.find(([method, args]) => method === 'order' && args[0] === 'date')?.[1][1] as { ascending: boolean }).ascending;
        const rows = counts
          .filter((row) => (!ids || ids.includes(row.product_id)) && (!before || row.date < before))
          .sort((a, b) => (ascending ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) || a.product_id.localeCompare(b.product_id));
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      };
      return chain;
    }),
  } as unknown as SupabaseClient;
}

describe('inventory: the new code gives what the old code gave (300 generated catalogs)', () => {
  it("the Dashboard's older counts (loadEarlierInventoryCounts, latest only): same reads, same rows", async () => {
    for (const [index, data] of CLUBS.entries()) {
      const window = { from: iso(60 + (index % 30)), to: iso(90 + (index % 30)) };
      const windowRows = data.counts.filter((row) => row.date >= window.from && row.date <= window.to);
      const oldLog: string[] = [];
      const newLog: string[] = [];
      const old = await oldDashboardEarlierRows(counting(data.counts, oldLog), 'club', Promise.resolve(data.catalog), windowRows, window);
      const next = await loadEarlierInventoryCounts(counting(data.counts, newLog), 'club', {
        catalog: Promise.resolve(data.catalog), windowRows, window, latestOnly: true,
      });
      expect(old.error).toBeNull();
      expect(next).toEqual(old.rows);
      expect(newLog).toEqual(oldLog);
    }
  });

  it("the Telegram report's older counts (loadEarlierInventoryCounts, every one): same reads, same rows", async () => {
    for (const [index, data] of CLUBS.entries()) {
      // The report reads its window from `incomeFrom` through the report day; older counts cover the comparison month's end.
      const incomeFrom = iso(40 + (index % 30));
      const businessDate = iso(100 + (index % 40));
      const previousMonthTo = iso(70 + (index % 30));
      const windowRows = data.counts.filter((row) => row.date >= incomeFrom && row.date <= businessDate);
      const oldLog: string[] = [];
      const newLog: string[] = [];
      const old = await oldTelegramEarlierRows(
        counting(data.counts, oldLog),
        'club',
        oldTelegramProductsNeedingEarlierCounts(data.catalog, windowRows, incomeFrom, previousMonthTo),
        incomeFrom,
      );
      const next = await loadEarlierInventoryCounts(counting(data.counts, newLog), 'club', {
        catalog: Promise.resolve(data.catalog), windowRows, window: { from: incomeFrom, to: previousMonthTo }, latestOnly: false,
      });
      expect(next).toEqual(old);
      expect(newLog).toEqual(oldLog);
    }
  });

  it('a failed count read: the Dashboard gives its message, the report reads on without the counts', async () => {
    const data = CLUBS.find((candidate) => candidate.catalog.length > 120)!;
    const window = { from: iso(80), to: iso(110) };
    const old = await oldDashboardEarlierRows(counting(data.counts, [], 2), 'club', Promise.resolve(data.catalog), [], window);
    await expect(loadEarlierInventoryCounts(counting(data.counts, [], 2), 'club', { catalog: data.catalog, windowRows: [], window, latestOnly: true }))
      .rejects.toEqual({ message: 'denied' });
    expect(old).toEqual({ rows: [], error: { message: 'denied' } });
    // The report keeps its own try/catch (sendDailyFinanceReport.ts `getEarlierInventoryRows`).
    const oldReport = await oldTelegramEarlierRows(counting(data.counts, [], 1), 'club', data.catalog.map((product) => product.id), window.from);
    expect(oldReport).toEqual([]);
  });

  it("the Dashboard's stock value, its comparison and its low-stock count (buildInventoryValue, lowStockAlertCount)", () => {
    for (const [index, data] of CLUBS.entries()) {
      const range = { from: iso(92), to: iso(121) };
      const comparison = { from: iso(61), to: iso(91) };
      for (const period of ['month', 'lastMonth', 'custom']) {
        const old = oldDashboardStock(period, data.products, data.inactive, data.counts, range, comparison, data.hour);
        const valueProducts = [...data.products, ...data.inactive];
        expect({
          inventoryValue: period === 'lastMonth'
            ? buildInventoryValue({ basis: 'counted', rows: data.counts, asOf: range.to, businessDayStartHour: data.hour })
            : buildInventoryValue({ basis: 'live', products: valueProducts }),
          inventoryComparisonValue: buildInventoryValue({ basis: 'counted', rows: data.counts, asOf: comparison.to, businessDayStartHour: data.hour }),
          lowStockCount: lowStockAlertCount(data.products),
        }, `club ${index}, ${period}`).toEqual(old);
      }
    }
  });

  it("the Telegram report's stock value and its comparison month's (buildInventoryValue, counted)", () => {
    for (const [index, data] of CLUBS.entries()) {
      const businessDate = iso(100 + (index % 40));
      const previousMonthTo = iso(70 + (index % 30));
      const old = oldTelegramStock(data.counts, previousMonthTo, businessDate, data.hour);
      expect({
        previousInventoryValue: buildInventoryValue({
          basis: 'counted', rows: data.counts.filter((row) => row.date <= previousMonthTo), asOf: previousMonthTo, businessDayStartHour: data.hour,
        }),
        inventoryValue: buildInventoryValue({ basis: 'counted', rows: data.counts, asOf: businessDate, businessDayStartHour: data.hour }),
      }).toEqual(old);
    }
  });
});

// ---- The ledgers' query chains: the old page and component code against the repository ---------

/** A client that logs every read's chain and answers it with `rows`. */
function logging(log: string[], rows: unknown[] = [], count: number | null = null) {
  return {
    from: vi.fn((table: string) => {
      const calls: Call[] = [];
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'or', 'order']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
      }
      chain.range = (...args: unknown[]) => {
        calls.push(['range', args]);
        log.push(`${table} ${JSON.stringify(calls)}`);
        return Promise.resolve({ data: rows, error: null, count });
      };
      return chain;
    }),
  } as unknown as SupabaseClient;
}

/** StockPurchasePage.tsx: narrowPurchases. */
interface FilterablePurchaseRequest<Self> {
  gte(column: string, value: string): Self;
  lte(column: string, value: string): Self;
  in(column: string, values: readonly string[]): Self;
  or(filters: string): Self;
}
function oldNarrowPurchases<R extends FilterablePurchaseRequest<R>>(request: R, scope: PurchaseScope): R {
  let next = request;
  if (scope.bounds) next = next.gte('date', scope.bounds.from).lte('date', scope.bounds.to);
  if (scope.productIds) next = next.in('product_id', scope.productIds);
  if (scope.paymentMethods) next = next.in('payment_method', scope.paymentMethods);
  if (scope.search) next = next.or(scope.search);
  return next;
}

/** The page's builder as the oracle uses it (the test client is untyped, so it is read structurally). */
interface OldChain extends FilterablePurchaseRequest<OldChain> {
  order(column: string, options: { ascending: boolean }): OldChain;
  range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
}

function scopes(): PurchaseScope[] {
  const next = random(7);
  return Array.from({ length: 300 }, () => ({
    bounds: next() < 0.6 ? { from: iso(Math.floor(next() * 60)), to: iso(60 + Math.floor(next() * 60)) } : null,
    productIds: next() < 0.4 ? ['cola', 'chips', 'water'].filter(() => next() < 0.6) : null,
    paymentMethods: next() < 0.4 ? ['cash', 'terminal', 'card'].filter(() => next() < 0.6) : null,
    search: next() < 0.3 ? 'supplier.ilike.%metro%,comment.ilike.%metro%' : null,
  }));
}

describe("the ledgers' reads: the old chains against the repository", () => {
  it("Stock Purchase's spending and history pages (300 scopes)", async () => {
    for (const [index, scope] of scopes().entries()) {
      const oldLog: string[] = [];
      const newLog: string[] = [];
      const supabase = logging(oldLog);
      // StockPurchasePage.tsx: fetchSpending, then fetchPurchases.
      await fetchAllRows(() => oldNarrowPurchases(
        supabase.from('stock_purchases').select('date, quantity, cost_price, product_id').eq('club_id', 'club') as unknown as OldChain,
        scope,
      ).order('date', { ascending: false }).order('id', { ascending: false }) as never);
      const from = (index % 5) * 20;
      await oldNarrowPurchases(
        supabase
          .from('stock_purchases')
          // Since 25 Dec 2026 with the product's name per language (PUR-R49).
          .select('*, products(name, sale_price, name_uz, name_ru, name_en)', { count: 'exact' })
          .eq('club_id', 'club') as unknown as OldChain,
        scope,
      )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + 19);

      const db = logging(newLog);
      await loadPurchaseSpendingRows(db, 'club', scope);
      await loadPurchasePage(db, 'club', scope, { from, to: from + 19 });
      expect(newLog).toEqual(oldLog);
    }
  });

  it('the write-off ledger, with and without the sale price', async () => {
    for (const canCharge of [false, true]) {
      const oldLog: string[] = [];
      const newLog: string[] = [];
      const rows = [{ date: '2026-11-20', product_id: 'cola', adjustment_quantity: -2 }];
      // StockAdjustmentsLedger.tsx: the load, and since 24 Dec 2026 the product's category for its drawn tile (WO-R42), since 25 Dec 2026 its name per language (WO-R43).
      const old = await fetchAllRows(() => logging(oldLog, rows)
        .from('daily_stock_counts')
        .select(`date,product_id,adjustment_quantity,adjustment_reason,cost_price,${canCharge ? 'sale_price,' : ''}products(name,category, name_uz, name_ru, name_en)`)
        .eq('club_id', 'club')
        .gte('date', '2026-11-01')
        .lte('date', '2026-11-30')
        .neq('adjustment_quantity', 0)
        .order('date', { ascending: false })
        .order('product_id', { ascending: true }) as never);
      const next = await loadStockAdjustments(logging(newLog, rows), 'club', { from: '2026-11-01', to: '2026-11-30', withSalePrice: canCharge });
      expect(next).toEqual(old.data);
      expect(newLog).toEqual(oldLog);
    }
  });
});
