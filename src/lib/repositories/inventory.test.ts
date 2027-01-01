import { describe, expect, it, vi } from 'vitest';
import {
  fetchActiveCatalogProducts,
  fetchAdjustmentRowsOn,
  fetchCountsBefore,
  fetchGiveawayRowsOn,
  fetchInactiveStockProducts,
  fetchInventoryCatalog,
  fetchInventoryCountsBetween,
  fetchLowStockProductRows,
  fetchPurchaseFilterProducts,
  fetchPurchasePage,
  fetchPurchaseSpendingRows,
  fetchDayBeforeCounts,
  fetchSavedAdjustment,
  fetchStockAdjustmentRows,
  fetchStockProductRows,
  type InventoryDb,
  type PurchaseScope,
} from './inventory';

/**
 * The bar stock reads, moved into one repository unchanged (slice 7): each
 * sends the table, columns, club filter, bounds, order and paging its surface
 * sent on 13 December 2026 (HEAD 8337932): the Dashboard snapshot
 * (`supabase/dashboardSnapshot.ts`), the Telegram report
 * (`sendDailyFinanceReport.ts`), the assistant (`assistant/loaders.ts`), the
 * write-off ledger (`StockAdjustmentsLedger.tsx`), the saved-adjustment reads
 * (`stockWriteOffs.ts`, `api/stock-write-offs/route.ts`) and Stock Purchase
 * (`StockPurchasePage.tsx`).
 */
type Call = [string, unknown[]];
interface Read { table: string; calls: Call[] }
type Answer = { data: unknown; error: unknown; count?: number | null };

function fakeDb(answer: (read: Read) => Answer = () => ({ data: [], error: null })) {
  const reads: Read[] = [];
  const from = vi.fn((table: string) => {
    const read: Read = { table, calls: [] };
    reads.push(read);
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'in', 'or', 'order']) {
      chain[method] = (...args: unknown[]) => { read.calls.push([method, args]); return chain; };
    }
    chain.range = (...args: unknown[]) => { read.calls.push(['range', args]); return Promise.resolve(answer(read)); };
    chain.limit = (...args: unknown[]) => { read.calls.push(['limit', args]); return Promise.resolve(answer(read)); };
    chain.maybeSingle = (...args: unknown[]) => { read.calls.push(['maybeSingle', args]); return Promise.resolve(answer(read)); };
    return chain;
  });
  return { db: { from } as unknown as InventoryDb, reads };
}

const FAILURE = { code: '42501', message: 'permission denied' };
const failing = () => fakeDb(() => ({ data: null, error: FAILURE })).db;
const COUNT_COLUMNS = 'product_id,date,closing_stock,cost_price,products(tracks_inventory,deleted_at)';

describe('the stock value reads', () => {
  it('fetchInventoryCatalog reads every product, deleted ones included, by id, and throws a failed read', async () => {
    const rows = [{ id: 'cola', tracks_inventory: true, deleted_at: null }];
    const { db, reads } = fakeDb(() => ({ data: rows, error: null }));
    await expect(fetchInventoryCatalog(db, 'club-1')).resolves.toEqual(rows);
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['id,tracks_inventory,deleted_at']],
      ['eq', ['club_id', 'club-1']],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
    await expect(fetchInventoryCatalog(failing(), 'club-1')).rejects.toBe(FAILURE);
  });

  it('fetchCountsBefore reads 100 ids a read, newest or oldest first, and nothing for no ids', async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `p${String(index).padStart(3, '0')}`);
    const { db, reads } = fakeDb((read) => ({ data: [{ product_id: (read.calls[2][1][1] as string[])[0] }], error: null }));
    await expect(fetchCountsBefore(db, 'club-1', ids, '2026-11-01', { newestFirst: true })).resolves.toEqual([{ product_id: 'p000' }, { product_id: 'p100' }]);
    expect(reads).toEqual([0, 100].map((start) => ({ table: 'daily_stock_counts', calls: [
      ['select', [COUNT_COLUMNS]],
      ['eq', ['club_id', 'club-1']],
      ['in', ['product_id', ids.slice(start, start + 100)]],
      ['lt', ['date', '2026-11-01']],
      ['order', ['date', { ascending: false }]],
      ['order', ['product_id', { ascending: true }]],
      ['range', [0, 999]],
    ] })));

    const oldest = fakeDb();
    await fetchCountsBefore(oldest.db, 'club-1', ['cola'], '2026-11-01', { newestFirst: false });
    expect(oldest.reads[0].calls[4]).toEqual(['order', ['date', { ascending: true }]]);

    const none = fakeDb();
    await expect(fetchCountsBefore(none.db, 'club-1', [], '2026-11-01', { newestFirst: true })).resolves.toEqual([]);
    expect(none.reads).toEqual([]);
    await expect(fetchCountsBefore(failing(), 'club-1', ['cola'], '2026-11-01', { newestFirst: true })).rejects.toBe(FAILURE);
  });

  it('fetchInventoryCountsBetween reads the window\'s counts oldest first and gives the error back', async () => {
    const { db, reads } = fakeDb();
    await expect(fetchInventoryCountsBetween(db, 'club-1', { from: '2026-10-01', to: '2026-11-30' })).resolves.toEqual({ data: [], error: null });
    expect(reads).toEqual([{ table: 'daily_stock_counts', calls: [
      ['select', [COUNT_COLUMNS]],
      ['eq', ['club_id', 'club-1']],
      ['gte', ['date', '2026-10-01']],
      ['lte', ['date', '2026-11-30']],
      ['order', ['date', { ascending: true }]],
      ['order', ['product_id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
    await expect(fetchInventoryCountsBetween(failing(), 'club-1', { from: '2026-10-01', to: '2026-11-30' })).resolves.toEqual({ data: null, error: FAILURE });
  });

  it('fetchInactiveStockProducts reads the deactivated, undeleted products still holding stock', async () => {
    const { db, reads } = fakeDb();
    await expect(fetchInactiveStockProducts(db, 'club-1')).resolves.toEqual([]);
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['id,current_stock,cost_price,tracks_inventory']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['is_active', false]],
      ['eq', ['is_deleted', false]],
      ['gt', ['current_stock', 0]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
    await expect(fetchInactiveStockProducts(failing(), 'club-1')).rejects.toBe(FAILURE);
  });

  it('fetchActiveCatalogProducts reads the active catalog in catalog order, by name before sort_order existed', async () => {
    const { db, reads } = fakeDb();
    await fetchActiveCatalogProducts(db, 'club-1');
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['*']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['is_active', true]],
      ['order', ['sort_order', { ascending: true }]],
      ['order', ['name', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);

    const missing = { code: '42703', message: 'column products.sort_order does not exist' };
    const old = fakeDb((read) => (read.calls.some(([method, args]) => method === 'order' && args[0] === 'sort_order')
      ? { data: null, error: missing }
      : { data: [{ id: 'cola' }], error: null }));
    await expect(fetchActiveCatalogProducts(old.db, 'club-1')).resolves.toEqual({ data: [{ id: 'cola' }], error: null });
    expect(old.reads[1].calls).toEqual([
      ['select', ['*']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['is_active', true]],
      ['order', ['name', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ]);
    // Any other failure is given back as it came, with no second read.
    const other = fakeDb(() => ({ data: null, error: FAILURE }));
    await expect(fetchActiveCatalogProducts(other.db, 'club-1')).resolves.toEqual({ data: null, error: FAILURE });
    expect(other.reads).toHaveLength(1);
  });
});

describe('low stock and the stock list', () => {
  it('fetchLowStockProductRows reads the active catalog\'s low-stock columns by id', async () => {
    const { db, reads } = fakeDb();
    await expect(fetchLowStockProductRows(db, 'club-1')).resolves.toEqual({ data: [], error: null });
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['name,current_stock,low_stock_threshold,tracks_inventory,is_active,is_deleted,unit']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['is_active', true]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
  });

  it('fetchStockProductRows reads the whole catalog with its stock by name', async () => {
    const { db, reads } = fakeDb();
    await fetchStockProductRows(db, 'club-1');
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['name,category,sale_price,current_stock,low_stock_threshold,tracks_inventory,is_active,is_deleted,unit']],
      ['eq', ['club_id', 'club-1']],
      ['order', ['name', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
  });
});

it('reads the same rows without the unit on a database before 263', async () => {
  const older = () => fakeDb((read) => (/unit/.test(String(read.calls[0][1][0]))
    ? { data: null, error: { code: '42703', message: 'column products.unit does not exist' } }
    : { data: [{ name: 'Cola' }], error: null }));
  for (const read of [fetchLowStockProductRows, fetchStockProductRows, (db: InventoryDb, club: string) => fetchAdjustmentRowsOn(db, club, '2026-11-20')]) {
    const { db, reads } = older();
    await expect(read(db, 'club-1')).resolves.toMatchObject({ data: [{ name: 'Cola' }], error: null });
    expect(reads).toHaveLength(2);
  }
});

describe('a day\'s giveaways and adjustments, the write-off ledger', () => {
  it('fetchGiveawayRowsOn reads the day\'s counts with a giveaway, by product', async () => {
    const { db, reads } = fakeDb();
    await fetchGiveawayRowsOn(db, 'club-1', '2026-11-20');
    expect(reads).toEqual([{ table: 'daily_stock_counts', calls: [
      ['select', ['product_id,giveaway_quantity,giveaway_cost,products(name),promotions(name)']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['date', '2026-11-20']],
      ['gt', ['giveaway_quantity', 0]],
      ['order', ['product_id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
  });

  it('fetchAdjustmentRowsOn reads the day\'s counts with any adjustment, by product', async () => {
    const { db, reads } = fakeDb();
    await fetchAdjustmentRowsOn(db, 'club-1', '2026-11-20');
    expect(reads).toEqual([{ table: 'daily_stock_counts', calls: [
      ['select', ['product_id,adjustment_quantity,adjustment_reason,cost_price,products(name,unit)']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['date', '2026-11-20']],
      ['neq', ['adjustment_quantity', 0]],
      ['order', ['product_id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
  });

  it('fetchStockAdjustmentRows reads the ledger newest day first, the sale price only when asked, and throws a failed read', async () => {
    for (const withSalePrice of [false, true]) {
      const { db, reads } = fakeDb();
      await expect(fetchStockAdjustmentRows(db, 'club-1', { from: '2026-11-01', to: '2026-11-30', withSalePrice })).resolves.toEqual([]);
      expect(reads).toEqual([{ table: 'daily_stock_counts', calls: [
        ['select', [`date,product_id,adjustment_quantity,adjustment_reason,cost_price,${withSalePrice ? 'sale_price,' : ''}products(name,category, name_uz, name_ru, name_en)`]],
        ['eq', ['club_id', 'club-1']],
        ['gte', ['date', '2026-11-01']],
        ['lte', ['date', '2026-11-30']],
        ['neq', ['adjustment_quantity', 0]],
        ['order', ['date', { ascending: false }]],
        ['order', ['product_id', { ascending: true }]],
        ['range', [0, 999]],
      ] }]);
    }
    await expect(fetchStockAdjustmentRows(failing(), 'club-1', { from: '2026-11-01', to: '2026-11-30', withSalePrice: false })).rejects.toBe(FAILURE);
  });

  it('fetchSavedAdjustment reads one product\'s count of the day, with its cost and name for the notice', async () => {
    const saved = { adjustment_quantity: -2, adjustment_reason: 'write-off', adjustment_recorded_at: '2026-11-20T10:00:00Z' };
    const { db, reads } = fakeDb(() => ({ data: saved, error: null }));
    await expect(fetchSavedAdjustment(db, 'club-1', { date: '2026-11-20', productId: 'cola' })).resolves.toEqual({ data: saved, error: null });
    await fetchSavedAdjustment(db, 'club-1', { date: '2026-11-20', productId: 'cola', withProduct: true });
    const rest: Call[] = [
      ['eq', ['club_id', 'club-1']],
      ['eq', ['date', '2026-11-20']],
      ['eq', ['product_id', 'cola']],
      ['maybeSingle', []],
    ];
    expect(reads).toEqual([
      { table: 'daily_stock_counts', calls: [['select', ['adjustment_quantity, adjustment_reason, adjustment_recorded_at']], ...rest] },
      { table: 'daily_stock_counts', calls: [['select', ['adjustment_quantity, adjustment_reason, adjustment_recorded_at, cost_price, products(name)']], ...rest] },
    ]);
    await expect(fetchSavedAdjustment(fakeDb(() => ({ data: null, error: null })).db, 'club-1', { date: '2026-11-20', productId: 'cola' }))
      .resolves.toEqual({ data: null, error: null });
    await expect(fetchSavedAdjustment(failing(), 'club-1', { date: '2026-11-20', productId: 'cola' })).resolves.toEqual({ data: null, error: FAILURE });
  });
});

describe('fetchDayBeforeCounts (WO-R47)', () => {
  it('counts the products with a row on the day before and looks for an earlier one, in the club', async () => {
    const { db, reads } = fakeDb((read) => (read.calls.some(([method]) => method === 'lt')
      ? { data: [{ date: '2026-12-30' }], error: null } : { data: [{ product_id: 'a' }], error: null, count: 3 }));
    await expect(fetchDayBeforeCounts(db, 'club-1', '2027-01-01')).resolves.toEqual({ date: '2026-12-31', counted: 3, hasEarlier: true });
    expect(reads).toEqual([
      { table: 'daily_stock_counts', calls: [['select', ['product_id', { count: 'exact' }]], ['eq', ['club_id', 'club-1']], ['eq', ['date', '2026-12-31']], ['limit', [1]]] },
      { table: 'daily_stock_counts', calls: [['select', ['date']], ['eq', ['club_id', 'club-1']], ['lt', ['date', '2026-12-31']], ['limit', [1]]] },
    ]);
    await expect(fetchDayBeforeCounts(fakeDb(() => ({ data: [], error: null, count: 0 })).db, 'club-1', '2027-01-01'))
      .resolves.toEqual({ date: '2026-12-31', counted: 0, hasEarlier: false });
    await expect(fetchDayBeforeCounts(failing(), 'club-1', '2027-01-01')).rejects.toEqual(FAILURE);
  });
});

describe('a database without the product language names (before 235)', () => {
  it('reads the write-off ledger and Stock Purchase again without them, in the same scope', async () => {
    const row = { id: 'r1' };
    const older = () => fakeDb((read) => (String(read.calls[0][1][0]).includes('name_uz')
      ? { data: null, error: { code: '42703', message: 'column products_1.name_uz does not exist' } }
      : { data: [row], error: null, count: 1 }));
    const everything: PurchaseScope = { bounds: null, productIds: null, paymentMethods: null, search: null };
    const cases: Array<[(db: InventoryDb) => Promise<unknown>, unknown, string]> = [
      [(db) => fetchStockAdjustmentRows(db, 'club-1', { from: '2026-11-01', to: '2026-11-30', withSalePrice: false }), [row], 'date,product_id,adjustment_quantity,adjustment_reason,cost_price,products(name,category)'],
      [(db) => fetchPurchaseFilterProducts(db, 'club-1'), { data: [row], error: null }, 'id, name, category'],
      [(db) => fetchPurchasePage(db, 'club-1', everything, { from: 0, to: 19 }), { data: [row], error: null, count: 1 }, '*, products(name, sale_price)'],
    ];
    for (const [read, expected, columns] of cases) {
      const { db, reads } = older();
      await expect(read(db)).resolves.toEqual(expected);
      expect(reads).toHaveLength(2);
      expect(reads[1].calls[0][1][0]).toBe(columns);
      expect(reads[1].calls.slice(1)).toEqual(reads[0].calls.slice(1));
      expect(reads[1].calls).toContainEqual(['eq', ['club_id', 'club-1']]);
    }
  });
});

describe('Stock Purchase\'s reads', () => {
  const everything: PurchaseScope = { bounds: null, productIds: null, paymentMethods: null, search: null };
  const narrow: PurchaseScope = {
    bounds: { from: '2026-11-01', to: '2026-11-30' },
    productIds: ['cola', 'chips'],
    paymentMethods: ['cash'],
    search: 'supplier.ilike.%metro%',
  };
  const narrowCalls: Call[] = [
    ['gte', ['date', '2026-11-01']],
    ['lte', ['date', '2026-11-30']],
    ['in', ['product_id', ['cola', 'chips']]],
    ['in', ['payment_method', ['cash']]],
    ['or', ['supplier.ilike.%metro%']],
  ];

  it('fetchPurchaseFilterProducts reads every product the club ever had, by name', async () => {
    const { db, reads } = fakeDb();
    await fetchPurchaseFilterProducts(db, 'club-1');
    expect(reads).toEqual([{ table: 'products', calls: [
      ['select', ['id, name, category, name_uz, name_ru, name_en']],
      ['eq', ['club_id', 'club-1']],
      ['order', ['name', { ascending: true }]],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ] }]);
  });

  it('fetchPurchaseSpendingRows reads every purchase in the scope with its cost columns, newest day first', async () => {
    for (const [scope, filters] of [[everything, []], [narrow, narrowCalls]] as const) {
      const { db, reads } = fakeDb();
      await expect(fetchPurchaseSpendingRows(db, 'club-1', scope)).resolves.toEqual({ data: [], error: null });
      expect(reads).toEqual([{ table: 'stock_purchases', calls: [
        ['select', ['date, quantity, cost_price, product_id']],
        ['eq', ['club_id', 'club-1']],
        ...filters,
        ['order', ['date', { ascending: false }]],
        ['order', ['id', { ascending: false }]],
        ['range', [0, 999]],
      ] }]);
    }
  });

  it('fetchPurchasePage reads one page in the scope, newest recorded first, with the exact count', async () => {
    const rows = [{ id: 'p1', products: { name: 'Cola', sale_price: 10_000 } }];
    for (const [scope, filters] of [[everything, []], [narrow, narrowCalls]] as const) {
      const { db, reads } = fakeDb(() => ({ data: rows, error: null, count: 41 }));
      await expect(fetchPurchasePage(db, 'club-1', scope, { from: 20, to: 39 })).resolves.toEqual({ data: rows, error: null, count: 41 });
      expect(reads).toEqual([{ table: 'stock_purchases', calls: [
        ['select', ['*, products(name, sale_price, name_uz, name_ru, name_en)', { count: 'exact' }]],
        ['eq', ['club_id', 'club-1']],
        ...filters,
        ['order', ['created_at', { ascending: false }]],
        ['order', ['id', { ascending: false }]],
        ['range', [20, 39]],
      ] }]);
    }
    await expect(fetchPurchasePage(failing(), 'club-1', everything, { from: 0, to: 19 })).resolves.toEqual({ data: null, error: FAILURE, count: null });
  });
});
