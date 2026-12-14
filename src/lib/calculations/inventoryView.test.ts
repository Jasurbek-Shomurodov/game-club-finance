import { describe, expect, it } from 'vitest';
import { listLowStockProducts } from './stock';
import {
  buildInventoryValue,
  latestCountPerProduct,
  lowStockAlertCount,
  productsNeedingEarlierCounts,
} from './inventoryView';

const tracked = { tracks_inventory: true, deleted_at: null };

describe('buildInventoryValue', () => {
  it('live: the catalog stock at its current cost, made-to-order products left out', () => {
    expect(buildInventoryValue({
      basis: 'live',
      products: [
        { current_stock: 10, cost_price: 4_000, tracks_inventory: true },
        { current_stock: 3, cost_price: 2_444.5 },
        { current_stock: 50, cost_price: 1_000, tracks_inventory: false },
      ],
    })).toBe(47_333.5);
    expect(buildInventoryValue({ basis: 'live', products: [] })).toBe(0);
  });

  it('counted: each product\'s latest count on or before the day, however old, at its saved cost', () => {
    const rows = [
      { product_id: 'cola', date: '2026-09-02', closing_stock: 9, cost_price: 4_000, products: tracked },
      { product_id: 'cola', date: '2026-10-30', closing_stock: 7, cost_price: 4_500, products: tracked },
      // After the day: not part of its value.
      { product_id: 'cola', date: '2026-11-02', closing_stock: 1, cost_price: 4_500, products: tracked },
      // Last counted long before: still holds its stock.
      { product_id: 'water', date: '2026-06-12', closing_stock: 12, cost_price: 2_000, products: tracked },
      { product_id: 'service', date: '2026-10-30', closing_stock: 100, cost_price: 10, products: { tracks_inventory: false } },
    ];
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-10-31' })).toBe(7 * 4_500 + 12 * 2_000);
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-30' })).toBe(4_500 + 12 * 2_000);
    expect(buildInventoryValue({ basis: 'counted', rows: [], asOf: '2026-11-30' })).toBe(0);
  });

  it('counted: a deleted product is worth nothing from its business deletion day', () => {
    // 01:30 Tashkent on 24 Nov: the 23rd's business day when the day starts at 06:00, the 24th at midnight.
    const rows = [{ product_id: 'kurt', date: '2026-11-20', closing_stock: 5, cost_price: 1_000, products: { tracks_inventory: true, deleted_at: '2026-11-23T20:30:00+00:00' } }];
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-23' })).toBe(5_000);
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-23', businessDayStartHour: 6 })).toBe(0);
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-24' })).toBe(0);
  });
});

describe('productsNeedingEarlierCounts', () => {
  const window = { from: '2026-10-01', to: '2026-10-31' };

  it('asks for tracked products with no count in the window, unless deleted before it', () => {
    const catalog = [
      { id: 'cola', ...tracked },
      { id: 'chips', ...tracked },
      { id: 'service', tracks_inventory: false },
      // Deleted on the window's first day: still worth something the day before.
      { id: 'late-gone', tracks_inventory: true, deleted_at: '2026-10-01T09:00:00Z' },
      // Deleted two days before the window: nothing to value.
      { id: 'gone', tracks_inventory: true, deleted_at: '2026-09-29T09:00:00Z' },
    ];
    const windowRows = [
      { product_id: 'cola', date: '2026-10-15' },
      // Before or after the window does not cover it.
      { product_id: 'chips', date: '2026-09-30' },
      { product_id: 'chips', date: '2026-11-01' },
    ];
    expect(productsNeedingEarlierCounts(catalog, windowRows, window)).toEqual(['chips', 'late-gone']);
  });
});

describe('latestCountPerProduct', () => {
  it('keeps each product\'s latest count, the first seen on a tie', () => {
    const a = { product_id: 'p', date: '2026-10-01', closing_stock: 1, cost_price: 1 };
    const b = { product_id: 'p', date: '2026-10-02', closing_stock: 2, cost_price: 1 };
    const tie = { ...b, closing_stock: 3 };
    expect(latestCountPerProduct([a, b, tie])).toEqual([b]);
    expect(latestCountPerProduct([])).toEqual([]);
  });
});

describe('lowStockAlertCount', () => {
  const product = (current_stock: number, low_stock_threshold: number | null, tracks_inventory = true) => ({
    name: `p${current_stock}-${low_stock_threshold}`, current_stock, low_stock_threshold, tracks_inventory, is_active: true, is_deleted: false,
  });

  it('counts tracked products at or below their threshold (5 by default), out of stock included', () => {
    const products = [product(0, 5), product(5, 5), product(6, 5), product(4, null), product(6, null), product(2, 0), product(0, 0), product(1, 5, false)];
    expect(lowStockAlertCount(products)).toBe(4);
    // The low-stock list (Telegram, the assistant) names the same products on these thresholds.
    expect(listLowStockProducts(products)).toHaveLength(4);
  });

  it('D9: is the length of the low-stock list on every threshold (negative, unreadable) and leaves out inactive products', () => {
    const products = [
      // Out of stock under a negative threshold: the list names it, so the count does.
      product(0, -1),
      product(-2, -5),
      // A threshold that is not a number reads as 5.
      { ...product(3, null), low_stock_threshold: 'x' as unknown as number },
      { ...product(1, 5), is_active: false },
      { ...product(1, 5), is_deleted: true },
    ];
    expect(lowStockAlertCount(products)).toBe(listLowStockProducts(products).length);
    expect(lowStockAlertCount(products)).toBe(3);
  });
});
