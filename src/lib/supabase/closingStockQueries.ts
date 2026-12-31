import type { SupabaseClient } from '@supabase/supabase-js';
import type { Product } from '@/types';
import type { ClosingStockExistingCount, ClosingStockPurchaseQuantity, ClosingStockSavedValues } from '../closingStock';
import { buildClosingDayRecipes, type ClosingDayRecipes } from '../closingStockRecipes';
import { productLanguageNames } from '../productNames';
import { fetchIngredientOpenings, fetchRecipeBook, fetchSavedRecipeBook } from '../repositories/recipes';
import { isMissingDatabaseColumn } from './errors';
import { fetchActiveProductsOrdered, isMissingSortOrder, withProductNameColumns } from './products';
import { fetchStockOpeningBalances, fetchStockPurchasesForDate } from './stockOpeningBalances';

type SavedProductRelation = Pick<
  Product,
  'id' | 'club_id' | 'name' | 'name_uz' | 'name_ru' | 'name_en' | 'category' | 'current_stock' | 'tracks_inventory' | 'low_stock_threshold'
  | 'sort_order' | 'is_active' | 'is_deleted' | 'created_at' | 'updated_at' | 'is_ingredient' | 'unit'
>;

interface SavedStockCountRow {
  product_id: string;
  previous_stock: number;
  added_today: number;
  adjustment_quantity: number;
  adjustment_reason: string | null;
  closing_stock: number;
  sold_quantity: number;
  sale_price: number;
  cost_price: number;
  giveaway_quantity?: number | null;
  promotion_id?: string | null;
  charge_credit?: number | null;
  recipe_used_quantity?: number | null;
  products?: SavedProductRelation | SavedProductRelation[] | null;
}

const SAVED_COUNT_COLUMNS = 'product_id,previous_stock,added_today,adjustment_quantity,adjustment_reason,closing_stock,sold_quantity,sale_price,cost_price';
// Migration 078; older databases have no giveaway columns.
const GIVEAWAY_COLUMNS = 'giveaway_quantity,promotion_id';
// Migration 228: what shortages charged to staff took off the row's bar cost.
const CHARGE_CREDIT_COLUMN = 'charge_credit';
// Migration 263: ingredients, and what the day's sales used of them.
const RECIPE_COUNT_COLUMN = 'recipe_used_quantity';
const RECIPE_PRODUCT_COLUMNS = ['is_ingredient', 'unit'] as const;
const SAVED_PRODUCT_COLUMNS = 'id,club_id,name,category,current_stock,tracks_inventory,low_stock_threshold,is_active,is_deleted,created_at,updated_at';

/** Everything the closing-stock page needs to build its editable rows for one date. */
export interface ClosingStockDayData {
  products: Product[];
  counts: ClosingStockExistingCount[];
  purchases: ClosingStockPurchaseQuantity[];
  previousClosings: Record<string, number>;
  /** Open business day: purchases are live and saved rows refresh. */
  isCurrentDate: boolean;
  hasSavedCounts: boolean;
  /** A browser draft may be applied (nothing saved for this date yet). */
  draftEligible: boolean;
  /** The day's tech cards (263); absent for a club without ingredients. */
  recipes?: ClosingDayRecipes;
}

export type ClosingStockDayResult =
  | { data: ClosingStockDayData; error: null }
  | { data: null; error: { message?: string } };

export interface LoadClosingStockDayInput {
  clubId: string;
  date: string;
  /** The club's current business date. */
  today: string;
  isOwner: boolean;
  /** Display name for a saved count whose product row is not readable. */
  unknownProductName: string;
}

/** Product for a saved count; the snapshot's prices are the saved ones. */
function productFromSavedCount(count: SavedStockCountRow, clubId: string, unknownProductName: string): Product {
  const relation = Array.isArray(count.products) ? count.products[0] : count.products;
  return {
    id: relation?.id ?? count.product_id,
    club_id: relation?.club_id ?? clubId,
    name: relation?.name ?? unknownProductName,
    ...productLanguageNames(relation),
    category: relation?.category ?? null,
    sale_price: Number(count.sale_price ?? 0),
    cost_price: Number(count.cost_price ?? 0),
    current_stock: relation?.current_stock ?? Number(count.closing_stock ?? 0),
    tracks_inventory: relation?.tracks_inventory ?? true,
    ...(relation?.is_ingredient ? { is_ingredient: true, unit: relation.unit } : {}),
    low_stock_threshold: relation?.low_stock_threshold ?? null,
    sort_order: relation?.sort_order ?? null,
    is_active: relation?.is_active ?? false,
    is_deleted: relation?.is_deleted ?? false,
    created_at: relation?.created_at ?? '',
    updated_at: relation?.updated_at ?? '',
  };
}

/**
 * The saved counts of one date with their products. Each optional column is
 * dropped only when the database says it is missing; when that is a language
 * name (migration 235) the whole read, with its other fallbacks, runs again
 * without the names.
 */
async function fetchSavedCountsWithProducts(supabase: SupabaseClient, clubId: string, date: string) {
  const read = async (nameColumns: string, withCredit: boolean, withRecipes: boolean) => {
    const credit = `${withCredit ? `,${CHARGE_CREDIT_COLUMN}` : ''}${withRecipes ? `,${RECIPE_COUNT_COLUMN}` : ''}`;
    const columns = `${SAVED_PRODUCT_COLUMNS}${nameColumns}${withRecipes ? `,${RECIPE_PRODUCT_COLUMNS.join(',')}` : ''}`;
    const query = (productColumns: string, countColumns = `${SAVED_COUNT_COLUMNS},${GIVEAWAY_COLUMNS}`) => supabase
      .from('daily_stock_counts')
      .select(`${countColumns}${credit},products(${productColumns})`)
      .eq('club_id', clubId)
      .eq('date', date)
      .order('updated_at', { ascending: false })
      .returns<SavedStockCountRow[]>();

    let result = await query(`${columns},sort_order`);
    if (isMissingGiveawayColumns(result.error)) result = await query(`${columns},sort_order`, SAVED_COUNT_COLUMNS);
    if (isMissingSortOrder(result.error)) {
      result = await query(columns);
      if (isMissingGiveawayColumns(result.error)) result = await query(columns, SAVED_COUNT_COLUMNS);
    }
    return result;
  };
  return withProductNameColumns(async (nameColumns) => {
    // Before migration 263 there are no ingredients, before 228 no charge credit: read the same columns without them.
    let result = await read(nameColumns, true, true);
    const hasRecipes = ![RECIPE_COUNT_COLUMN, ...RECIPE_PRODUCT_COLUMNS].some((column) => isMissingDatabaseColumn(result.error, column));
    if (!hasRecipes) result = await read(nameColumns, true, false);
    return isMissingDatabaseColumn(result.error, CHARGE_CREDIT_COLUMN) ? read(nameColumns, false, false) : result;
  });
}

function isMissingGiveawayColumns(error: { message?: string } | null): boolean {
  return error?.message?.includes('giveaway_quantity') ?? false;
}

/** The loaded day with its tech cards; a club without ingredients reads nothing more. */
async function withDayRecipes(
  supabase: SupabaseClient,
  { clubId, date }: LoadClosingStockDayInput,
  day: Omit<ClosingStockDayData, 'recipes'>,
): Promise<ClosingStockDayResult> {
  if (!day.products.some((product) => product.is_ingredient)) return { data: day, error: null };
  try {
    const firstCounted = !day.isCurrentDate && !day.hasSavedCounts;
    const [cards, saved, openings] = await Promise.all([
      // A saved past day keeps the amounts it was saved with, whatever the cards say now.
      day.isCurrentDate || !day.hasSavedCounts ? fetchRecipeBook(supabase, clubId) : {},
      day.hasSavedCounts ? fetchSavedRecipeBook(supabase, clubId, date) : {},
      firstCounted ? fetchIngredientOpenings(supabase, clubId, date, day.products) : {},
    ]);
    if (firstCounted) day = { ...day, previousClosings: { ...day.previousClosings, ...openings } };
    return { data: { ...day, recipes: buildClosingDayRecipes({ ...day, cards, saved }) }, error: null };
  } catch (error) {
    // Without the cards the sheet would show other figures than a save records.
    return { data: null, error: error as { message?: string } };
  }
}

/**
 * A past date: the saved snapshot, or (for an owner, when nothing was saved)
 * the active catalog with that date's purchases and opening balances.
 */
async function loadHistoricalDay(
  supabase: SupabaseClient,
  input: LoadClosingStockDayInput,
): Promise<ClosingStockDayResult> {
  const { clubId, date, today, isOwner, unknownProductName } = input;
  // Purchases are needed whether or not counts were saved: read them alongside.
  const [saved, purchasesRes] = await Promise.all([
    fetchSavedCountsWithProducts(supabase, clubId, date),
    fetchStockPurchasesForDate(supabase, date, clubId),
  ]);
  if (saved.error) return { data: null, error: saved.error };
  if (purchasesRes.error) return { data: null, error: purchasesRes.error };
  const savedCounts = saved.data ?? [];

  if (savedCounts.length === 0 && isOwner) {
    const [productsRes, openingsRes] = await Promise.all([
      fetchActiveProductsOrdered(supabase, clubId),
      fetchStockOpeningBalances(supabase, date, clubId, date === today),
    ]);
    const error = productsRes.error ?? openingsRes.error;
    if (error) return { data: null, error };
    return withDayRecipes(supabase, input, {
      products: productsRes.data ?? [],
      counts: [],
      purchases: purchasesRes.data ?? [],
      previousClosings: openingsRes.data ?? {},
      isCurrentDate: false,
      hasSavedCounts: false,
      draftEligible: true,
    });
  }

  return withDayRecipes(supabase, input, {
    products: savedCounts.map((count) => productFromSavedCount(count, clubId, unknownProductName)),
    counts: savedCounts,
    purchases: purchasesRes.data ?? [],
    previousClosings: {},
    isCurrentDate: false,
    hasSavedCounts: savedCounts.length > 0,
    draftEligible: false,
  });
}

/** A saved count that moved units or money: a sale, a giveaway, a write-off, or an ingredient's use by tech cards (263). */
function hasRecordedActivity(count: ClosingStockExistingCount | undefined): boolean {
  if (!count) return false;
  return Number(count.sold_quantity ?? 0) !== 0
    || Number(count.giveaway_quantity ?? 0) !== 0
    || Number(count.adjustment_quantity ?? 0) !== 0
    || Number(count.recipe_used_quantity ?? 0) !== 0;
}

/**
 * The open business day: the active catalog plus any product that already has
 * a saved count today but is no longer active, so its recorded sales stay in
 * the day's totals. A deleted product whose count recorded nothing is left
 * out: it has no stock and nothing to show.
 */
async function loadOpenDay(
  supabase: SupabaseClient,
  input: LoadClosingStockDayInput,
): Promise<ClosingStockDayResult> {
  const { clubId, date, today } = input;
  const [productsRes, countsRes, purchasesRes, openingsRes] = await Promise.all([
    fetchActiveProductsOrdered(supabase, clubId),
    supabase.from('daily_stock_counts').select('*').eq('club_id', clubId).eq('date', date)
      .returns<ClosingStockExistingCount[]>(),
    fetchStockPurchasesForDate(supabase, date, clubId),
    fetchStockOpeningBalances(supabase, date, clubId, date === today),
  ]);
  const error = productsRes.error ?? countsRes.error ?? purchasesRes.error ?? openingsRes.error;
  if (error) return { data: null, error };

  const activeProducts = productsRes.data ?? [];
  const counts = countsRes.data ?? [];
  const activeIds = new Set(activeProducts.map((product) => product.id));
  const missingIds = counts.map((count) => count.product_id).filter((id) => !activeIds.has(id));
  let savedProducts: Product[] = [];
  if (missingIds.length > 0) {
    const result = await supabase.from('products').select('*')
      .eq('club_id', clubId).in('id', missingIds).returns<Product[]>();
    if (result.error) return { data: null, error: result.error };
    const countByProduct = new Map(counts.map((count) => [count.product_id, count]));
    savedProducts = (result.data ?? []).filter(
      (product) => product.is_deleted !== true || hasRecordedActivity(countByProduct.get(product.id)),
    );
  }

  return withDayRecipes(supabase, input, {
    products: [...activeProducts, ...savedProducts],
    counts,
    purchases: purchasesRes.data ?? [],
    previousClosings: openingsRes.data ?? {},
    isCurrentDate: date === today,
    hasSavedCounts: counts.length > 0,
    draftEligible: counts.length === 0,
  });
}

const SAVED_VALUE_COLUMNS = 'product_id,closing_stock,sold_quantity,adjustment_quantity,adjustment_reason';

/**
 * The values each saved count of one club date records now, read right before
 * a save to tell whether the sheet on screen is still what the database holds.
 */
export async function fetchSavedCountValues(
  supabase: SupabaseClient,
  clubId: string,
  date: string,
): Promise<{ data: ClosingStockSavedValues[] | null; error: { message?: string } | null }> {
  const query = (columns: string) => supabase
    .from('daily_stock_counts')
    .select(columns)
    .eq('club_id', clubId)
    .eq('date', date)
    .returns<ClosingStockSavedValues[]>();
  let result = await query(`${SAVED_VALUE_COLUMNS},${GIVEAWAY_COLUMNS}`);
  if (isMissingGiveawayColumns(result.error)) result = await query(SAVED_VALUE_COLUMNS);
  return { data: result.data ?? null, error: result.error };
}

/** Loads one club date for the closing-stock page; every read is club-scoped. */
export function loadClosingStockDay(
  supabase: SupabaseClient,
  input: LoadClosingStockDayInput,
): Promise<ClosingStockDayResult> {
  return input.date < input.today ? loadHistoricalDay(supabase, input) : loadOpenDay(supabase, input);
}
