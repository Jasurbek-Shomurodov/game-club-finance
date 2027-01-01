import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseColumn } from '@/lib/supabase/errors';
import { fetchAllRows, type PagedQueryResult } from '@/lib/supabase/pagination';
import type { NamedProduct } from '@/lib/productNames';
import { isMissingSortOrder, withProductNameColumns } from '@/lib/supabase/products';
import type { InventorySnapshotRow, ProductValueRow } from '@/lib/calculations/dashboardMetrics';
import { dayBefore, type InventoryCatalogRow } from '@/lib/calculations/inventoryView';
import type { LowStockProductInput } from '@/lib/calculations/stock';
import type { DeliveryLine } from '@/lib/calculations/barDelivery';
import type { PurchaseFilterProduct, PurchaseSpendingRow } from '@/lib/calculations/purchaseHistory';
import type { DayBeforeCounts, StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import type { Product, StockPurchase } from '@/types';

/**
 * The inventory repository (docs/plans/unified-repositories-use-cases.md,
 * slice 7): the reads of the bar's stock that a figure or a ledger is built
 * from and that sat in a page, a component, the Dashboard snapshot or the
 * Telegram report: the catalog behind the stock value and its older counts,
 * the deactivated products still holding stock, the low-stock rows, the stock
 * dataset of the assistant, a day's giveaways and adjustments, the write-off
 * ledger, one product's saved adjustment, and Stock Purchase's history,
 * spending and filter catalog. Each function sends the query its surface sent
 * before the move (13 December 2026, HEAD 8337932), unchanged: the same table,
 * columns, `club_id` filter, bounds, order and paging.
 *
 * The other stock reads already have one reader each in `src/lib/supabase`
 * (the catalog lists `products.ts`, sales per product `barProductSales.ts`, the
 * opening balances `stockOpeningBalances.ts`, the closing sheet
 * `closingStockQueries.ts`); the use case (`src/lib/usecases/inventory.ts`)
 * reads through them too. Nothing here writes: `save_closing_stock_counts`,
 * `record_stock_write_off`, `record_stock_purchase`, `delete_stock_purchase`
 * and the product edits stay where they are, unchanged. The caller passes the
 * client (browser, cookie server or service role).
 */
export type InventoryDb = SupabaseClient;

/** Runs a read with a product's `unit` added to its columns, and again without it on a database before 263: everything is then in pieces. */
async function withUnitColumn<R extends { error: { code?: string; message?: string } | null }>(run: (unit: string) => PromiseLike<R>): Promise<R> {
  const result = await run(',unit');
  return isMissingDatabaseColumn(result.error, 'unit') ? run('') : result;
}

/** Product ids per `in` filter, so the request URL stays short. */
const PRODUCT_ID_CHUNK = 100;

function chunked<T>(items: readonly T[], size = PRODUCT_ID_CHUNK): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

/** A saved count's stock columns with its product's tracking and deletion, as the stock value reads them. */
const INVENTORY_COUNT_COLUMNS = 'product_id,date,closing_stock,cost_price,products(tracks_inventory,deleted_at)';

// ---- The stock value ---------------------------------------------------------------------------

/**
 * The club's whole catalog, deactivated and deleted products included, as the
 * stock value needs it (the Dashboard and the Telegram report read the same
 * rows). Throws on a failed read.
 */
export async function fetchInventoryCatalog(db: InventoryDb, clubId: string): Promise<InventoryCatalogRow[]> {
  const result = await fetchAllRows<InventoryCatalogRow>(() =>
    db
      .from('products')
      .select('id,tracks_inventory,deleted_at')
      .eq('club_id', clubId)
      .order('id', { ascending: true }),
  );
  if (result.error) throw result.error;
  return result.data ?? [];
}

/**
 * Every saved count dated before `before` of the given products, 100 ids a
 * read: the older counts a stock value needs for products with none in the
 * window it read. The Dashboard reads them newest first, the Telegram report
 * oldest first (`newestFirst`). No ids, no read. Throws on a failed read.
 */
export async function fetchCountsBefore(
  db: InventoryDb,
  clubId: string,
  productIds: readonly string[],
  before: string,
  { newestFirst }: { newestFirst: boolean },
): Promise<InventorySnapshotRow[]> {
  const results = await Promise.all(chunked(productIds).map((chunk) => fetchAllRows<InventorySnapshotRow>(() =>
    db
      .from('daily_stock_counts')
      .select(INVENTORY_COUNT_COLUMNS)
      .eq('club_id', clubId)
      .in('product_id', chunk)
      .lt('date', before)
      .order('date', { ascending: !newestFirst })
      .order('product_id', { ascending: true }),
  )));
  const failed = results.find((result) => result.error);
  if (failed?.error) throw failed.error;
  return results.flatMap((result) => result.data ?? []);
}

/** The saved counts dated from `from` through `to`, as the stock value reads them (the Dashboard's table fallback). */
export function fetchInventoryCountsBetween(
  db: InventoryDb,
  clubId: string,
  { from, to }: { from: string; to: string },
): Promise<PagedQueryResult<InventorySnapshotRow>> {
  return fetchAllRows<InventorySnapshotRow>(() =>
    db
      .from('daily_stock_counts')
      .select(INVENTORY_COUNT_COLUMNS)
      .eq('club_id', clubId)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('product_id', { ascending: true }),
  );
}

/**
 * Deactivated, not deleted products that still hold stock: they count in the
 * live stock value though they are off the restock list. Throws on a failed read.
 */
export async function fetchInactiveStockProducts(db: InventoryDb, clubId: string): Promise<ProductValueRow[]> {
  const products = await fetchAllRows<ProductValueRow>(() =>
    db
      .from('products')
      .select('id,current_stock,cost_price,tracks_inventory')
      .eq('club_id', clubId)
      .eq('is_active', false)
      .eq('is_deleted', false)
      .gt('current_stock', 0)
      .order('id', { ascending: true }),
  );
  if (products.error) throw products.error;
  return products.data ?? [];
}

/**
 * The active catalog, every column, in catalog order (the Dashboard's table
 * fallback before `get_dashboard_snapshot`). A database without `sort_order`
 * is read by name instead. Gives `{ data, error }`.
 */
export async function fetchActiveCatalogProducts(db: InventoryDb, clubId: string): Promise<PagedQueryResult<Product>> {
  const ordered = await fetchAllRows<Product>(() =>
    db
      .from('products')
      .select('*')
      .eq('club_id', clubId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .order('id', { ascending: true }),
  );

  if (!isMissingSortOrder(ordered.error)) return ordered;

  return fetchAllRows<Product>(() =>
    db
      .from('products')
      .select('*')
      .eq('club_id', clubId)
      .eq('is_active', true)
      .order('name', { ascending: true })
      .order('id', { ascending: true }),
  );
}

// ---- Low stock and the stock list --------------------------------------------------------------

/** The active catalog's low-stock columns (the Telegram report's section). Gives `{ data, error }`. */
export function fetchLowStockProductRows(db: InventoryDb, clubId: string): Promise<PagedQueryResult<LowStockProductInput>> {
  return withUnitColumn((unit) => fetchAllRows<LowStockProductInput>(() =>
    db
      .from('products')
      .select(`name,current_stock,low_stock_threshold,tracks_inventory,is_active,is_deleted${unit}`)
      .eq('club_id', clubId)
      .eq('is_active', true)
      .order('id', { ascending: true }) as never,
  ));
}

/** A product as the assistant's stock dataset lists it. */
export interface StockProductRow {
  name: string;
  category: string | null;
  sale_price: number | null;
  current_stock: number | null;
  low_stock_threshold: number | null;
  tracks_inventory?: boolean | null;
  is_active?: boolean | null;
  is_deleted?: boolean | null;
  unit?: string | null;
}

/** The whole catalog with its stock, by name (the assistant's stock dataset). Gives `{ data, error }`. */
export function fetchStockProductRows(db: InventoryDb, clubId: string): Promise<PagedQueryResult<StockProductRow>> {
  return withUnitColumn((unit) => fetchAllRows<StockProductRow>(() => db
    .from('products')
    .select(`name,category,sale_price,current_stock,low_stock_threshold,tracks_inventory,is_active,is_deleted${unit}`)
    .eq('club_id', clubId)
    .order('name', { ascending: true })
    .order('id', { ascending: true }) as never));
}

// ---- A day's giveaways and adjustments, the write-off ledger -----------------------------------

/** A product's or promotion's name, as PostgREST embeds it (one object, or an array on older shapes). */
type EmbeddedName = { name?: string | null } | { name?: string | null }[] | null;

/** A saved count with a promo giveaway, with its product's and promotion's names. */
export interface StockGiveawayRow {
  product_id: string;
  giveaway_quantity: number | string | null;
  giveaway_cost: number | string | null;
  products?: EmbeddedName;
  promotions?: EmbeddedName;
}

/** The day's counts with a promo giveaway (migration 078), by product. Gives `{ data, error }`. */
export function fetchGiveawayRowsOn(db: InventoryDb, clubId: string, date: string): Promise<PagedQueryResult<StockGiveawayRow>> {
  return fetchAllRows<StockGiveawayRow>(() =>
    db
      .from('daily_stock_counts')
      .select('product_id,giveaway_quantity,giveaway_cost,products(name),promotions(name)')
      .eq('club_id', clubId)
      .eq('date', date)
      .gt('giveaway_quantity', 0)
      .order('product_id', { ascending: true }),
  );
}

/** A saved count with an adjustment (a write-off or a correction), with its product's name. */
export interface StockAdjustmentDayRow {
  product_id: string;
  adjustment_quantity: number | string | null;
  adjustment_reason: string | null;
  cost_price: number | string | null;
  products?: { name?: string | null; unit?: string | null } | { name?: string | null; unit?: string | null }[] | null;
}

/** The day's counts with any adjustment, by product (the Telegram report's write-offs). Gives `{ data, error }`. */
export function fetchAdjustmentRowsOn(db: InventoryDb, clubId: string, date: string): Promise<PagedQueryResult<StockAdjustmentDayRow>> {
  return withUnitColumn((unit) => fetchAllRows<StockAdjustmentDayRow>(() =>
    db
      .from('daily_stock_counts')
      .select(`product_id,adjustment_quantity,adjustment_reason,cost_price,products(name${unit})`)
      .eq('club_id', clubId)
      .eq('date', date)
      .neq('adjustment_quantity', 0)
      .order('product_id', { ascending: true }) as never,
  ));
}

/**
 * The counts of `from` through `to` with any adjustment, newest day first:
 * the write-off ledger (Write-offs, Reports' Write-offs tab). `withSalePrice`
 * adds each count's saved sale price, which charging a shortage to staff
 * needs (215). The product's category picks its drawn tile (WO-R42). Throws on
 * a failed read.
 */
export async function fetchStockAdjustmentRows(
  db: InventoryDb,
  clubId: string,
  { from, to, withSalePrice }: { from: string; to: string; withSalePrice: boolean },
): Promise<StockWriteOffCountRow[]> {
  const { data, error } = await withProductNameColumns((nameColumns) => fetchAllRows<StockWriteOffCountRow>(() => db
    .from('daily_stock_counts')
    .select(`date,product_id,adjustment_quantity,adjustment_reason,cost_price,${withSalePrice ? 'sale_price,' : ''}products(name,category${nameColumns})`)
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .neq('adjustment_quantity', 0)
    .order('date', { ascending: false })
    .order('product_id', { ascending: true }) as never));
  if (error) throw error;
  return data ?? [];
}

/** One product's saved adjustment on a day; `withProduct` adds the saved cost and the product's name (the write-off notice). */
export interface SavedAdjustmentRow {
  adjustment_quantity: number | string | null;
  adjustment_reason: string | null;
  adjustment_recorded_at: string | null;
  cost_price?: number | string | null;
  products?: EmbeddedName;
}

/**
 * One product's saved count of a day, its adjustment columns only, or with
 * the saved cost and the product's name (`withProduct`: the write-off notice
 * the API route sends). Gives `{ data, error }`; no saved count is `data: null`.
 */
export async function fetchSavedAdjustment(
  db: InventoryDb,
  clubId: string,
  { date, productId, withProduct = false }: { date: string; productId: string; withProduct?: boolean },
): Promise<{ data: SavedAdjustmentRow | null; error: { message: string } | null }> {
  const { data, error } = await db
    .from('daily_stock_counts')
    .select(withProduct
      ? 'adjustment_quantity, adjustment_reason, adjustment_recorded_at, cost_price, products(name)'
      : 'adjustment_quantity, adjustment_reason, adjustment_recorded_at')
    .eq('club_id', clubId)
    .eq('date', date)
    .eq('product_id', productId)
    .maybeSingle();
  return { data: (data ?? null) as SavedAdjustmentRow | null, error };
}

/**
 * How many products have a saved count on the day before `date`, and whether
 * the club has any earlier count: the write-off dialog warns while that day's
 * sheet is not saved (WO-R47, `unsavedDayBefore`). Throws on a failed read.
 */
export async function fetchDayBeforeCounts(db: InventoryDb, clubId: string, date: string): Promise<DayBeforeCounts> {
  const previous = dayBefore(date);
  const [day, earlier] = await Promise.all([
    db.from('daily_stock_counts').select('product_id', { count: 'exact' }).eq('club_id', clubId).eq('date', previous).limit(1),
    db.from('daily_stock_counts').select('date').eq('club_id', clubId).lt('date', previous).limit(1),
  ]);
  const error = day.error ?? earlier.error;
  if (error) throw error;
  return { date: previous, counted: day.count ?? 0, hasEarlier: (earlier.data ?? []).length > 0 };
}

// ---- Stock purchases: Stock Purchase's history, spending and filter catalog --------------------

/** What narrows a purchase list: its days, products, payment methods and the text search's `or` filter. */
export interface PurchaseScope {
  bounds: { from: string; to: string } | null;
  productIds: string[] | null;
  paymentMethods: string[] | null;
  /** The text search's `or` filter, or null when there is no search. */
  search: string | null;
}

/** The calls a purchase query takes; the builder is read structurally, so the select string is not parsed. */
interface PurchaseRequest {
  gte(column: string, value: string): PurchaseRequest;
  lte(column: string, value: string): PurchaseRequest;
  in(column: string, values: readonly string[]): PurchaseRequest;
  or(filters: string): PurchaseRequest;
  order(column: string, options: { ascending: boolean }): PurchaseRequest;
  range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null; count?: number | null }>;
}

/** The scope's filters on a purchase query, in the order both purchase reads apply them. */
function narrowPurchases(request: PurchaseRequest, scope: PurchaseScope): PurchaseRequest {
  let next = request;
  if (scope.bounds) next = next.gte('date', scope.bounds.from).lte('date', scope.bounds.to);
  if (scope.productIds) next = next.in('product_id', scope.productIds);
  if (scope.paymentMethods) next = next.in('payment_method', scope.paymentMethods);
  if (scope.search) next = next.or(scope.search);
  return next;
}

/**
 * Every product the club ever had, archived ones included, by name: old
 * purchases still point at them and the category filter needs their
 * categories. Gives `{ data, error }`.
 */
export function fetchPurchaseFilterProducts(db: InventoryDb, clubId: string): Promise<PagedQueryResult<PurchaseFilterProduct>> {
  return withProductNameColumns((nameColumns) => fetchAllRows<PurchaseFilterProduct>(() => db
    .from('products')
    .select(`id, name, category${nameColumns}`)
    .eq('club_id', clubId)
    .order('name', { ascending: true })
    .order('id', { ascending: true }) as never));
}

/**
 * Every purchase in the scope, past the 1,000-row cap, with the columns its
 * cost needs (the spending summary). Gives `{ data, error }`.
 */
export function fetchPurchaseSpendingRows(db: InventoryDb, clubId: string, scope: PurchaseScope): Promise<PagedQueryResult<PurchaseSpendingRow>> {
  return fetchAllRows<PurchaseSpendingRow>(() => narrowPurchases(
    db.from('stock_purchases').select('date, quantity, cost_price, product_id').eq('club_id', clubId) as unknown as PurchaseRequest,
    scope,
  ).order('date', { ascending: false }).order('id', { ascending: false }) as never);
}

/** What was bought of these products on one day, as the lines of a delivery. Throws the error of a failed read. */
export async function fetchDayPurchaseLines(db: InventoryDb, clubId: string, date: string, productIds: readonly string[]): Promise<DeliveryLine[]> {
  const { data, error } = await fetchAllRows<{ product_id: string; quantity: number; cost_price: number }>(() => db
    .from('stock_purchases')
    .select('product_id, quantity, cost_price')
    .eq('club_id', clubId)
    .eq('date', date)
    .in('product_id', [...new Set(productIds)])
    .order('id') as never);
  if (error) throw error;
  return (data ?? []).map((row) => ({ productId: row.product_id, quantity: Number(row.quantity), unitCost: Number(row.cost_price) }));
}

/**
 * Which of these products have a saved stock count that closes `date` to a
 * purchase, by `record_stock_purchase`'s rule: a count on a later day, or on the
 * day itself unless it is the open business day. A member who may not read
 * stock counts gets none. Throws the error of a failed read.
 */
export async function fetchProductsClosedOn(db: InventoryDb, clubId: string, date: string, businessDate: string, productIds: readonly string[]): Promise<Set<string>> {
  const { data, error } = await fetchAllRows<{ product_id: string }>(() => {
    const counts = db.from('daily_stock_counts').select('product_id').eq('club_id', clubId).in('product_id', [...new Set(productIds)]);
    return (date === businessDate ? counts.gt('date', date) : counts.gte('date', date)).order('id') as never;
  });
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.product_id));
}

/** A purchase as the history lists it, with its product's names and sale price. */
export interface StockPurchaseWithProduct extends StockPurchase {
  products: (NamedProduct & { sale_price?: number | null }) | null;
}

/**
 * One page (`from` through `to`, newest recorded first) of the purchases in
 * the scope, with the scope's exact count. Gives the query's
 * `{ data, error, count }`.
 */
export async function fetchPurchasePage(
  db: InventoryDb,
  clubId: string,
  scope: PurchaseScope,
  { from, to }: { from: number; to: number },
): Promise<{ data: StockPurchaseWithProduct[] | null; error: { message: string } | null; count: number | null }> {
  const { data, error, count } = await withProductNameColumns((nameColumns) => narrowPurchases(
    db
      .from('stock_purchases')
      .select(`*, products(name, sale_price${nameColumns})`, { count: 'exact' })
      .eq('club_id', clubId) as unknown as PurchaseRequest,
    scope,
  )
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to));
  return { data: data as StockPurchaseWithProduct[] | null, error, count: count ?? null };
}
