import { matchesProductSearch } from './productSearch';

/**
 * A bar product's names (235). `name` is the main name every club has: pictures,
 * exports and reports keep to it. The three language names are optional and are
 * only for showing and finding the product.
 */
export interface ProductLanguageNames {
  name_uz?: string | null;
  name_ru?: string | null;
  name_en?: string | null;
}

export interface NamedProduct extends ProductLanguageNames {
  name: string;
}

export const PRODUCT_NAME_FIELDS = ['name_uz', 'name_ru', 'name_en'] as const;
export type ProductNameField = (typeof PRODUCT_NAME_FIELDS)[number];

const FIELD_BY_LOCALE: Record<string, ProductNameField | undefined> = { uz: 'name_uz', ru: 'name_ru', en: 'name_en' };

const written = (name: unknown): name is string => typeof name === 'string' && name.trim() !== '';

/** The product's name in the app's language, or its main name where that one is not written. */
export function productDisplayName(product: NamedProduct, locale: string): string {
  const field = FIELD_BY_LOCALE[locale];
  const name = field && product[field];
  return written(name) ? name : product.name;
}

/** Every name the product is known by, the main one first: what a search reads. */
export function productSearchNames(product: NamedProduct): string[] {
  return Array.from(new Set([product.name, product.name_uz, product.name_ru, product.name_en].filter(written)));
}

/** Just the language names, for a record that carries the product's name under another key. */
export function productLanguageNames(product: ProductLanguageNames | null | undefined): ProductLanguageNames {
  return { name_uz: product?.name_uz ?? null, name_ru: product?.name_ru ?? null, name_en: product?.name_en ?? null };
}

/** The shown name of a record that keeps the product's main name as `productName` (an adjustment, a charge line). */
export function recordedProductName(record: { productName: string; productNames?: ProductLanguageNames }, locale: string): string {
  return productDisplayName({ ...record.productNames, name: record.productName }, locale);
}

/**
 * The name a search found the product by, when it is not the one on screen: a
 * row that says "Cola" for the query "кока" would otherwise look like a mistake.
 * Null without a query, and when the shown name (or the category, where the page
 * searches it) answers the query by itself.
 */
export function productNameFoundBy(product: NamedProduct, query: string, locale: string, category?: string | null): string | null {
  if (!query.trim()) return null;
  const shown = productDisplayName(product, locale);
  if (matchesProductSearch(query, shown, category)) return null;
  const found = productSearchNames(product).filter((name) => name !== shown && matchesProductSearch(query, name, category));
  // Of several, the one written the way it was typed: "вода" gives the Russian name before "suv".
  const typed = query.trim().toLowerCase();
  return found.find((name) => name.toLowerCase().includes(typed)) ?? found[0] ?? null;
}
