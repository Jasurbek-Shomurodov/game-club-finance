'use client';

import { useLocale, useTranslations } from 'next-intl';
import { productNameFoundBy, type NamedProduct } from '@/lib/productNames';

export interface ProductAlsoNamedProps {
  product: NamedProduct;
  /** The search on the page; nothing is drawn while it is empty. */
  query: string;
  /** Pass it only where the page's search reads the category too. */
  category?: string | null;
}

/**
 * The small line under a product's name when a search found it by another of
 * its names ("also: Кола 0.5"), so the row does not look like a wrong answer.
 */
export function ProductAlsoNamed({ product, query, category }: ProductAlsoNamedProps) {
  const locale = useLocale();
  const tc = useTranslations('common');
  const name = productNameFoundBy(product, query, locale, category);
  if (!name) return null;
  return <span className="mt-0.5 block break-words text-xs font-normal text-gray-500">{tc('alsoNamed', { name })}</span>;
}
