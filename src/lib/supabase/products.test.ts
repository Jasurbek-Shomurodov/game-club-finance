import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchActiveProductsOrdered,
  fetchProductIdsByName,
  fetchProductLanguageNames,
  fetchProductsOrdered,
  isMissingDeletedColumn,
  isMissingProductNames,
  isMissingSortOrder,
  updateProductSortOrders,
  withProductNameColumns,
} from './products';

type Call = [method: string, args: unknown[]];
interface RecordedQuery { table: string; calls: Call[] }
interface QueryResult { data: unknown; error: unknown }

/**
 * A chainable Supabase query builder that records every filter. Each
 * `from()` starts a new recorded query; awaiting it resolves to what
 * `respond` returns for that query (by order of creation).
 */
function fakeClient(respond: (query: RecordedQuery, index: number) => QueryResult) {
  const queries: RecordedQuery[] = [];
  const from = vi.fn((table: string) => {
    const query: RecordedQuery = { table, calls: [] };
    const index = queries.push(query) - 1;
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'update', 'eq', 'order', 'range', 'returns']) {
      chain[method] = (...args: unknown[]) => { query.calls.push([method, args]); return chain; };
    }
    chain.then = (resolve: (value: QueryResult) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(respond(query, index)).then(resolve, reject);
    return chain;
  });
  return { supabase: { from } as unknown as SupabaseClient, from, queries };
}

const filtersOf = (query: RecordedQuery) => query.calls.filter(([method]) => method === 'eq').map(([, args]) => args);
const ordersOf = (query: RecordedQuery) => query.calls.filter(([method]) => method === 'order').map(([, args]) => args);

const cola = { id: 'cola', club_id: 'club-1', name: 'Cola' };
const missingSortOrder = { code: '42703', message: 'column products.sort_order does not exist' };
const missingNames = { code: '42703', message: 'column products_1.name_uz does not exist' };
const missingDeleted = { code: '42703', message: 'column products.is_deleted does not exist' };

describe('missing column detection', () => {
  it('recognises only an error that names the column', () => {
    expect(isMissingSortOrder(missingSortOrder)).toBe(true);
    expect(isMissingSortOrder(missingDeleted)).toBe(false);
    expect(isMissingDeletedColumn(missingDeleted)).toBe(true);
    expect(isMissingDeletedColumn(missingSortOrder)).toBe(false);
  });

  it('treats no error and an error without a message as not missing', () => {
    for (const error of [null, undefined, {}]) {
      expect(isMissingSortOrder(error)).toBe(false);
      expect(isMissingDeletedColumn(error)).toBe(false);
    }
  });
});

describe('product language names before migration 235', () => {
  it('recognises a read and a write that name a missing column', () => {
    expect(isMissingProductNames(missingNames)).toBe(true);
    expect(isMissingProductNames({ message: "Could not find the 'name_ru' column of 'products' in the schema cache" })).toBe(true);
    for (const error of [missingSortOrder, null, undefined, {}]) expect(isMissingProductNames(error)).toBe(false);
  });

  it('reads again without the names only when they are what is missing', async () => {
    const asked: string[] = [];
    const run = (error: { message?: string } | null) => async (columns: string) => {
      asked.push(columns);
      return { error: columns ? error : null };
    };
    await expect(withProductNameColumns(run(missingNames))).resolves.toEqual({ error: null });
    expect(asked).toEqual([', name_uz, name_ru, name_en', '']);
    const denied = { message: 'permission denied' };
    await expect(withProductNameColumns(run(denied))).resolves.toEqual({ error: denied });
    await withProductNameColumns(run(null));
    expect(asked).toHaveLength(4);
  });
});

describe('fetchProductLanguageNames', () => {
  it('gives the club\'s names by product id, archived products included', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: [{ id: 'cola', name_uz: null, name_ru: 'Кола', name_en: null }], error: null }));
    expect((await fetchProductLanguageNames(supabase, 'club-1')).get('cola')).toEqual({ name_uz: null, name_ru: 'Кола', name_en: null });
    expect(filtersOf(queries[0])).toEqual([['club_id', 'club-1']]);
  });

  it('gives none when the read fails, so the main names stay', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: null, error: missingNames }));
    expect((await fetchProductLanguageNames(supabase, 'club-1')).size).toBe(0);
    expect(queries).toHaveLength(1);
  });
});

describe('fetchProductsOrdered', () => {
  it('reads the club\'s non-archived products in catalog order', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: [cola], error: null }));

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: [cola], error: null });

    expect(queries).toHaveLength(1);
    expect(queries[0].table).toBe('products');
    expect(queries[0].calls[0]).toEqual(['select', ['*']]);
    // Inactive and made-to-order products are part of the full catalog.
    expect(filtersOf(queries[0])).toEqual([['club_id', 'club-1'], ['is_deleted', false]]);
    expect(ordersOf(queries[0])).toEqual([['sort_order', { ascending: true }], ['name', { ascending: true }]]);
  });

  it('narrows to active and stock-tracked products on request', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: [], error: null }));

    await fetchProductsOrdered(supabase, 'club-1', { activeOnly: true, tracksInventoryOnly: true });

    expect(filtersOf(queries[0])).toEqual([
      ['club_id', 'club-1'], ['is_active', true], ['tracks_inventory', true], ['is_deleted', false],
    ]);
  });

  it('orders by name alone before the sort_order migration, keeping the archive filter', async () => {
    const { supabase, queries } = fakeClient((_query, index) =>
      index === 0 ? { data: null, error: missingSortOrder } : { data: [cola], error: null });

    await expect(fetchProductsOrdered(supabase, 'club-1', { activeOnly: true }))
      .resolves.toEqual({ data: [cola], error: null });

    expect(queries).toHaveLength(2);
    expect(ordersOf(queries[1])).toEqual([['name', { ascending: true }]]);
    expect(filtersOf(queries[1])).toEqual([['club_id', 'club-1'], ['is_active', true], ['is_deleted', false]]);
  });

  it('drops only the archive filter before the archive migration, keeping catalog order', async () => {
    const { supabase, queries } = fakeClient((_query, index) =>
      index === 0 ? { data: null, error: missingDeleted } : { data: [cola], error: null });

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: [cola], error: null });

    expect(queries).toHaveLength(2);
    expect(filtersOf(queries[1])).toEqual([['club_id', 'club-1']]);
    expect(ordersOf(queries[1])).toEqual([['sort_order', { ascending: true }], ['name', { ascending: true }]]);
  });

  it('drops both columns one at a time on a database missing both, still club-scoped', async () => {
    const { supabase, queries } = fakeClient((_query, index) => {
      if (index === 0) return { data: null, error: missingSortOrder };
      if (index === 1) return { data: null, error: missingDeleted };
      return { data: [cola], error: null };
    });

    await expect(fetchProductsOrdered(supabase, 'club-1', { tracksInventoryOnly: true }))
      .resolves.toEqual({ data: [cola], error: null });

    expect(queries).toHaveLength(3);
    expect(filtersOf(queries[2])).toEqual([['club_id', 'club-1'], ['tracks_inventory', true]]);
    expect(ordersOf(queries[2])).toEqual([['name', { ascending: true }]]);
    expect(queries.every((query) => filtersOf(query).some(([key, value]) => key === 'club_id' && value === 'club-1'))).toBe(true);
  });

  it('handles the columns going missing in the other order too', async () => {
    const { supabase, queries } = fakeClient((_query, index) => {
      if (index === 0) return { data: null, error: missingDeleted };
      if (index === 1) return { data: null, error: missingSortOrder };
      return { data: [cola], error: null };
    });

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: [cola], error: null });
    expect(queries).toHaveLength(3);
    expect(filtersOf(queries[2])).toEqual([['club_id', 'club-1']]);
    expect(ordersOf(queries[2])).toEqual([['name', { ascending: true }]]);
  });

  it('returns an unrelated error without retrying', async () => {
    const denied = { code: '42501', message: 'permission denied for table products' };
    const { supabase, queries } = fakeClient(() => ({ data: null, error: denied }));

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: null, error: denied });
    expect(queries).toHaveLength(1);
  });

  it('stops when the same missing-column error persists after the column was dropped', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: null, error: missingSortOrder }));

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: null, error: missingSortOrder });
    expect(queries).toHaveLength(2);
  });

  it('stops after both fallbacks are used up', async () => {
    const { supabase, queries } = fakeClient((_query, index) =>
      ({ data: null, error: index === 0 ? missingSortOrder : missingDeleted }));

    await expect(fetchProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: null, error: missingDeleted });
    expect(queries).toHaveLength(3);
  });
});

describe('fetchActiveProductsOrdered', () => {
  it('always filters to active products of the club', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: [cola], error: null }));

    await expect(fetchActiveProductsOrdered(supabase, 'club-1')).resolves.toEqual({ data: [cola], error: null });
    expect(filtersOf(queries[0])).toEqual([['club_id', 'club-1'], ['is_active', true], ['is_deleted', false]]);
  });

  it('passes the stock-tracked filter through', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: [], error: null }));

    await fetchActiveProductsOrdered(supabase, 'club-1', { tracksInventoryOnly: true });
    expect(filtersOf(queries[0])).toEqual([
      ['club_id', 'club-1'], ['is_active', true], ['tracks_inventory', true], ['is_deleted', false],
    ]);
  });
});

describe('updateProductSortOrders', () => {
  afterEach(() => { vi.useRealTimers(); });

  const swap = [{ id: 'cola', sort_order: 2 }, { id: 'fanta', sort_order: 1 }];
  const idOf = (query: RecordedQuery) => filtersOf(query).find(([key]) => key === 'id')?.[1];

  it('writes each position scoped to the club and the product', async () => {
    const { supabase, queries } = fakeClient((query) => ({ data: [{ id: idOf(query) }], error: null }));

    await expect(updateProductSortOrders(supabase, 'club-1', swap, '2026-11-13T10:00:00.000Z'))
      .resolves.toEqual({ error: null });

    expect(queries.map((query) => query.table)).toEqual(['products', 'products']);
    expect(queries[0].calls).toEqual([
      ['update', [{ sort_order: 2, updated_at: '2026-11-13T10:00:00.000Z' }]],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['id', 'cola']],
      ['select', ['id']],
    ]);
    expect(queries[1].calls).toEqual([
      ['update', [{ sort_order: 1, updated_at: '2026-11-13T10:00:00.000Z' }]],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['id', 'fanta']],
      ['select', ['id']],
    ]);
  });

  it('stamps the current time when none is given', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T08:30:00.000Z'));
    const { supabase, queries } = fakeClient(() => ({ data: [{ id: 'cola' }], error: null }));

    await updateProductSortOrders(supabase, 'club-1', [swap[0]]);
    expect(queries[0].calls[0]).toEqual(['update', [{ sort_order: 2, updated_at: '2026-11-13T08:30:00.000Z' }]]);
  });

  it('reports a failed write', async () => {
    const denied = { code: '42501', message: 'permission denied' };
    const { supabase } = fakeClient((query) =>
      idOf(query) === 'fanta' ? { data: null, error: denied } : { data: [{ id: 'cola' }], error: null });

    await expect(updateProductSortOrders(supabase, 'club-1', swap)).resolves.toEqual({ error: denied });
  });

  it('treats a write that updated no rows as a failure (RLS filters silently)', async () => {
    const { supabase } = fakeClient((query) =>
      ({ data: idOf(query) === 'fanta' ? [] : [{ id: 'cola' }], error: null }));

    await expect(updateProductSortOrders(supabase, 'club-1', swap)).resolves.toEqual({ error: { message: 'no rows updated' } });
  });

  it('treats a write that returned no data at all as a failure', async () => {
    const { supabase } = fakeClient(() => ({ data: null, error: null }));

    await expect(updateProductSortOrders(supabase, 'club-1', swap)).resolves.toEqual({ error: { message: 'no rows updated' } });
  });

  it('makes no request and succeeds when nothing has to move', async () => {
    const { supabase, from } = fakeClient(() => ({ data: [], error: null }));

    await expect(updateProductSortOrders(supabase, 'club-1', [])).resolves.toEqual({ error: null });
    expect(from).not.toHaveBeenCalled();
  });
});

describe('fetchProductIdsByName', () => {
  const catalog = [
    { id: 'cola', name: 'Coca cola 0,5' },
    { id: 'cola-ru', name: 'Кока кола 0.5' },
    { id: 'water', name: 'Газированный 0.5' },
    { id: 'sale', name: 'Combo 50%_off' },
  ];

  it('makes no query for a blank search', async () => {
    const { supabase, from } = fakeClient(() => ({ data: catalog, error: null }));

    await expect(fetchProductIdsByName(supabase, 'club-1', '')).resolves.toEqual({ data: [], error: null });
    await expect(fetchProductIdsByName(supabase, 'club-1', '   ')).resolves.toEqual({ data: [], error: null });
    expect(from).not.toHaveBeenCalled();
  });

  it('matches every product name of the club, in any language, with one read', async () => {
    const { supabase, queries } = fakeClient(() => ({ data: catalog, error: null }));

    await expect(fetchProductIdsByName(supabase, 'club-1', '  KOLA ')).resolves.toEqual({ data: ['cola', 'cola-ru'], error: null });

    // No is_active / is_deleted filter: history searches must find archived products.
    expect(queries).toEqual([{
      table: 'products',
      calls: [
        ['select', ['id, name, name_uz, name_ru, name_en']],
        ['eq', ['club_id', 'club-1']],
        ['order', ['id']],
        ['range', [0, 999]],
      ],
    }]);
    await expect(fetchProductIdsByName(supabase, 'club-1', 'suv')).resolves.toEqual({ data: ['water'], error: null });
  });

  it('matches the names per language, and the main names alone on a database without them', async () => {
    const named = [{ id: 'rusk', name: 'Snack 5', name_ru: 'Сухарики' }, { id: 'cola', name: 'Cola', name_ru: null }];
    const current = fakeClient(() => ({ data: named, error: null }));
    await expect(fetchProductIdsByName(current.supabase, 'club-1', 'suxarik')).resolves.toEqual({ data: ['rusk'], error: null });

    const older = fakeClient((_query, index) => (index === 0 ? { data: null, error: missingNames } : { data: catalog, error: null }));
    await expect(fetchProductIdsByName(older.supabase, 'club-1', 'kola')).resolves.toEqual({ data: ['cola', 'cola-ru'], error: null });
    expect(older.queries.map((query) => query.calls[0])).toEqual([['select', ['id, name, name_uz, name_ru, name_en']], ['select', ['id, name']]]);
    expect(older.queries.map(filtersOf)).toEqual([[['club_id', 'club-1']], [['club_id', 'club-1']]]);
  });

  it('matches typed wildcards literally', async () => {
    const { supabase } = fakeClient(() => ({ data: catalog, error: null }));

    await expect(fetchProductIdsByName(supabase, 'club-1', '50%_off')).resolves.toEqual({ data: ['sale'], error: null });
    await expect(fetchProductIdsByName(supabase, 'club-1', '%')).resolves.toEqual({ data: ['sale'], error: null });
    await expect(fetchProductIdsByName(supabase, 'club-1', 'c%a')).resolves.toEqual({ data: [], error: null });
  });

  it('looks past the first 1,000 products', async () => {
    const page = Array.from({ length: 1_000 }, (_, index) => ({ id: `p${index}`, name: `Product ${index}` }));
    const { supabase, queries } = fakeClient((_, index) => ({ data: index === 0 ? page : catalog, error: null }));

    await expect(fetchProductIdsByName(supabase, 'club-1', 'cola')).resolves.toEqual({ data: ['cola', 'cola-ru'], error: null });
    expect(queries.every((query) => JSON.stringify(filtersOf(query)) === '[["club_id","club-1"]]')).toBe(true);
  });

  it('returns at most 100 ids, or a custom limit', async () => {
    const many = Array.from({ length: 150 }, (_, index) => ({ id: `cola-${index}`, name: `Cola ${index}` }));
    const { supabase } = fakeClient(() => ({ data: many, error: null }));

    expect((await fetchProductIdsByName(supabase, 'club-1', 'cola')).data).toHaveLength(100);
    expect((await fetchProductIdsByName(supabase, 'club-1', 'cola', 5)).data).toEqual(['cola-0', 'cola-1', 'cola-2', 'cola-3', 'cola-4']);
  });

  it('returns the error with no ids', async () => {
    const denied = { code: '42501', message: 'permission denied' };
    const { supabase } = fakeClient(() => ({ data: catalog, error: denied }));

    await expect(fetchProductIdsByName(supabase, 'club-1', 'cola')).resolves.toEqual({ data: [], error: denied });
  });

  it('returns no ids when the response carries no rows', async () => {
    const { supabase } = fakeClient(() => ({ data: null, error: null }));

    await expect(fetchProductIdsByName(supabase, 'club-1', 'cola')).resolves.toEqual({ data: [], error: null });
  });
});
