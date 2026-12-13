import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadEarlierInventoryCounts,
  loadProductSales,
  loadPurchaseFilterProducts,
  loadStockProducts,
} from './inventory';

type Call = [string, unknown[]];

/** A client that answers every read with `answer` and logs its chain; `rpc` answers the sales function. */
function client(answer: { data: unknown; error: unknown }, rpc: { data: unknown; error: unknown } = answer) {
  const log: Array<{ table: string; calls: Call[] }> = [];
  const db = {
    rpc: vi.fn(() => Promise.resolve(rpc)),
    from: vi.fn((table: string) => {
      const calls: Call[] = [];
      log.push({ table, calls });
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'lt', 'lte', 'in', 'order']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
      }
      chain.range = (...args: unknown[]) => { calls.push(['range', args]); return Promise.resolve(answer); };
      return chain;
    }),
  };
  return { db: db as unknown as SupabaseClient, log, rpc: db.rpc };
}

describe('loadStockProducts', () => {
  it("gives the assistant's catalog and throws a failed read as an Error with its message", async () => {
    const rows = [{ name: 'Cola', current_stock: 3 }];
    await expect(loadStockProducts(client({ data: rows, error: null }).db, 'club-1')).resolves.toEqual(rows);
    await expect(loadStockProducts(client({ data: null, error: null }).db, 'club-1')).resolves.toEqual([]);
    const failed = loadStockProducts(client({ data: null, error: { message: 'permission denied' } }).db, 'club-1');
    await expect(failed).rejects.toBeInstanceOf(Error);
    await expect(failed).rejects.toThrow('permission denied');
  });
});

describe('loadProductSales', () => {
  it('reads get_bar_product_sales for the days, and sums the counts on a database before 149', async () => {
    const summed = [{ product_id: 'cola', sold_quantity: 3, bar_income: 30_000, bar_cost: 15_000 }];
    const current = client({ data: [], error: null }, { data: summed, error: null });
    await expect(loadProductSales(current.db, 'club-1', { from: '2026-11-01', to: '2026-11-30' })).resolves.toEqual(summed);
    expect(current.rpc).toHaveBeenCalledWith('get_bar_product_sales', { p_club_id: 'club-1', p_from: '2026-11-01', p_to: '2026-11-30' });
    expect(current.log).toEqual([]);

    const missing = { code: 'PGRST202', message: 'Could not find the function public.get_bar_product_sales' };
    const old = client(
      { data: [{ product_id: 'cola', date: '2026-11-02', sold_quantity: 2, bar_income: 20_000, bar_cost: 10_000 }], error: null },
      { data: null, error: missing },
    );
    const rows = await loadProductSales(old.db, 'club-1', { from: '2026-11-01', to: '2026-11-30' });
    expect(rows).toHaveLength(1);
    expect(old.log[0].table).toBe('daily_stock_counts');
  });
});

describe('loadEarlierInventoryCounts', () => {
  it('reads nothing when every product is counted in the window, and waits for a catalog still loading', async () => {
    const { db, log } = client({ data: [], error: null });
    const catalog = Promise.resolve([{ id: 'cola', tracks_inventory: true }]);
    await expect(loadEarlierInventoryCounts(db, 'club-1', {
      catalog,
      windowRows: [{ product_id: 'cola', date: '2026-11-10' }],
      window: { from: '2026-11-01', to: '2026-11-30' },
      latestOnly: true,
    })).resolves.toEqual([]);
    expect(log).toEqual([]);
  });

  it('keeps each product\'s latest older count for the Dashboard and every one for the report', async () => {
    const rows = [
      { product_id: 'cola', date: '2026-10-20', closing_stock: 4, cost_price: 5_000 },
      { product_id: 'cola', date: '2026-09-02', closing_stock: 9, cost_price: 5_000 },
    ];
    const input = { catalog: [{ id: 'cola' }], windowRows: [], window: { from: '2026-11-01', to: '2026-11-30' } };
    await expect(loadEarlierInventoryCounts(client({ data: rows, error: null }).db, 'club-1', { ...input, latestOnly: true })).resolves.toEqual([rows[0]]);
    await expect(loadEarlierInventoryCounts(client({ data: rows, error: null }).db, 'club-1', { ...input, latestOnly: false })).resolves.toEqual(rows);
  });

  it('throws a failed catalog', async () => {
    const failure = { message: 'denied' };
    await expect(loadEarlierInventoryCounts(client({ data: [], error: null }).db, 'club-1', {
      catalog: Promise.reject(failure), windowRows: [], window: { from: '2026-11-01', to: '2026-11-30' }, latestOnly: true,
    })).rejects.toBe(failure);
  });
});

describe('loadPurchaseFilterProducts', () => {
  it('gives the read back as it came', async () => {
    const failure = { message: 'denied' };
    await expect(loadPurchaseFilterProducts(client({ data: null, error: failure }).db, 'club-1')).resolves.toEqual({ data: null, error: failure });
  });
});
