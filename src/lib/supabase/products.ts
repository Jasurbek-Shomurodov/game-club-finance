import type { SupabaseClient } from '@supabase/supabase-js';
import type { Product } from '@/types';
import { PRODUCT_NAME_FIELDS, productLanguageNames, productSearchNames, type NamedProduct, type ProductLanguageNames } from '@/lib/productNames';
import { matchesProductSearch } from '@/lib/productSearch';
import { fetchAllRows } from './pagination';

type ErrorLike = { message?: string } | null | undefined;

/** Databases before the product ordering migration have no sort_order column. */
export function isMissingSortOrder(error: ErrorLike): boolean {
  return error?.message?.includes('sort_order') ?? false;
}

/** Databases before the product archive migration have no is_deleted column. */
export function isMissingDeletedColumn(error: ErrorLike): boolean {
  return error?.message?.includes('is_deleted') ?? false;
}

/** Databases before the product language names migration (235) have no name_uz, name_ru or name_en. */
export function isMissingProductNames(error: ErrorLike): boolean {
  return PRODUCT_NAME_FIELDS.some((field) => error?.message?.includes(field));
}

const PRODUCT_NAME_COLUMNS = PRODUCT_NAME_FIELDS.map((field) => `, ${field}`).join('');

/**
 * Runs a read that names its product columns with the language names added, and
 * again without them on a database that has none yet, so the page still opens and
 * shows the main names. `run` puts the given text (`, name_uz, …` or nothing)
 * after `name` in its select. Reads with `select('*')` need no such care.
 */
export async function withProductNameColumns<R extends { error: ErrorLike }>(
  run: (nameColumns: string) => PromiseLike<R>,
): Promise<R> {
  const result = await run(PRODUCT_NAME_COLUMNS);
  return isMissingProductNames(result.error) ? run('') : result;
}

export interface ProductListFilters {
  /** Only products currently offered for sale. */
  activeOnly?: boolean;
  /** Only products with a carried stock balance (not made to order). */
  tracksInventoryOnly?: boolean;
}

/**
 * A club's non-archived products in catalog order (sort_order, then name).
 * Older databases may lack sort_order or is_deleted; only the missing column
 * is dropped from the query, so every page falls back the same way.
 */
export async function fetchProductsOrdered(
  supabase: SupabaseClient,
  clubId: string,
  filters: ProductListFilters = {},
) {
  const run = (withSortOrder: boolean, withDeletedFilter: boolean) => {
    let query = supabase.from('products').select('*').eq('club_id', clubId);
    if (filters.activeOnly) query = query.eq('is_active', true);
    if (filters.tracksInventoryOnly) query = query.eq('tracks_inventory', true);
    if (withDeletedFilter) query = query.eq('is_deleted', false);
    if (withSortOrder) query = query.order('sort_order', { ascending: true });
    return query.order('name', { ascending: true }).returns<Product[]>();
  };

  let withSortOrder = true;
  let withDeletedFilter = true;
  let result = await run(withSortOrder, withDeletedFilter);
  while (result.error) {
    if (withSortOrder && isMissingSortOrder(result.error)) withSortOrder = false;
    else if (withDeletedFilter && isMissingDeletedColumn(result.error)) withDeletedFilter = false;
    else break;
    result = await run(withSortOrder, withDeletedFilter);
  }
  return result;
}

/** Active, non-archived products in catalog order. */
export function fetchActiveProductsOrdered(
  supabase: SupabaseClient,
  clubId: string,
  filters: Omit<ProductListFilters, 'activeOnly'> = {},
) {
  return fetchProductsOrdered(supabase, clubId, { ...filters, activeOnly: true });
}

/**
 * Writes catalog positions planned by planProductReorder (normally the two
 * swapped products). Each write is club-scoped; zero updated rows is a
 * failure because RLS silently filters rows the user may not update.
 */
export async function updateProductSortOrders(
  supabase: SupabaseClient,
  clubId: string,
  writes: Array<{ id: string; sort_order: number }>,
  updatedAt = new Date().toISOString(),
) {
  const results = await Promise.all(writes.map((write) => supabase
    .from('products')
    .update({ sort_order: write.sort_order, updated_at: updatedAt })
    .eq('club_id', clubId)
    .eq('id', write.id)
    .select('id')));
  const failed = results.find((result) => result.error || (result.data?.length ?? 0) === 0);
  return { error: failed ? (failed.error ?? { message: 'no rows updated' }) : null };
}

/**
 * The language names of every club product, archived ones included, by id: for a
 * list whose own read gives only the product's id and main name (the Daily
 * Report's stock table). They only decorate it, so a failed read, or a database
 * before 235, gives none and the main names stay.
 */
export async function fetchProductLanguageNames(supabase: SupabaseClient, clubId: string): Promise<Map<string, ProductLanguageNames>> {
  const { data } = await fetchAllRows<ProductLanguageNames & { id: string }>(() => supabase
    .from('products')
    .select(`id${PRODUCT_NAME_COLUMNS}`)
    .eq('club_id', clubId)
    .order('id') as never);
  return new Map((data ?? []).map((row) => [row.id, productLanguageNames(row)]));
}

/** Upper bound on ids passed on to a follow-up `in (...)` filter. */
const PRODUCT_NAME_MATCH_LIMIT = 100;

/**
 * Ids of every club product one of whose names answers `needle` in any language
 * (`matchesProductSearch`, the rule of every bar search), including inactive
 * and archived products, so history searches still find their rows. The club's
 * names are read once and matched here: the database cannot fold spellings.
 */
export async function fetchProductIdsByName(
  supabase: SupabaseClient,
  clubId: string,
  needle: string,
  limit = PRODUCT_NAME_MATCH_LIMIT,
): Promise<{ data: string[]; error: { message?: string } | null }> {
  if (!needle.trim()) return { data: [], error: null };
  const result = await withProductNameColumns((nameColumns) => fetchAllRows<NamedProduct & { id: string }>(() => supabase
    .from('products')
    .select(`id, name${nameColumns}`)
    .eq('club_id', clubId)
    .order('id') as never));
  if (result.error) return { data: [], error: result.error };
  const matching = (result.data ?? []).filter((row) => matchesProductSearch(needle, productSearchNames(row)));
  return { data: matching.slice(0, limit).map((row) => row.id), error: null };
}
