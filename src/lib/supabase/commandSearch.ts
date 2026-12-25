import type { SupabaseClient } from '@supabase/supabase-js';
import { loadDebtors } from '@/lib/usecases/debts';
import type { NamedProduct } from '@/lib/productNames';
import { fetchAllRows } from './pagination';
import { withProductNameColumns } from './products';

export interface CommandSearchProduct extends NamedProduct {
  id: string;
}

export interface CommandSearchData {
  /** The club's products with every name they are known by, deleted ones left out. */
  products: CommandSearchProduct[];
  /** People with an open debt and what each still owes, largest first. */
  debtors: Array<{ name: string; remaining: number }>;
}

export const EMPTY_COMMAND_SEARCH: CommandSearchData = { products: [], debtors: [] };

/**
 * What the command palette can find by name, read once per opening and only
 * for the lists this member can open. A failed read leaves its list empty:
 * the palette still finds pages and actions.
 */
export async function fetchCommandSearchData(
  supabase: SupabaseClient,
  clubId: string,
  include: { products: boolean; debts: boolean },
): Promise<CommandSearchData> {
  const [products, debts] = await Promise.all([
    include.products
      ? withProductNameColumns((nameColumns) => fetchAllRows<CommandSearchProduct & { is_deleted?: boolean | null }>(() => supabase
        .from('products').select(`id, name${nameColumns}, is_deleted`).eq('club_id', clubId).order('name').order('id') as never))
      : null,
    // Who still owes, through the debts use case (`namedDebtors`, the Dashboard's debtors rule).
    include.debts ? loadDebtors(supabase, clubId) : null,
  ]);
  return {
    products: products?.error ? [] : (products?.data ?? []).filter((row) => row.is_deleted !== true)
      .map(({ id, name, name_uz, name_ru, name_en }) => ({ id, name, name_uz, name_ru, name_en })),
    debtors: debts ?? [],
  };
}
