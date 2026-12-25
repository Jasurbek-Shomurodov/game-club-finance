'use client';

import { useLocale } from 'next-intl';
import { ProductImage } from '@/components/PresentationFoundation';
import { productDisplayName, type ProductLanguageNames } from '@/lib/productNames';
import { cn } from '@/lib/utils';

export interface ProductNameCellProps {
  /** The product's main name, which its picture goes by; empty for a product that no longer has one. */
  name: string;
  /** The product (or its language names alone): the cell shows the one of the app's language. */
  names?: ProductLanguageNames;
  /** Picks the drawn tile when the product has no picture. */
  category?: string | null;
  /** Shown in place of an empty name; the picture is then the plain tile. */
  fallback?: string;
  /** Classes of the name (its colour and weight where the list differs). */
  nameClassName?: string;
}

/** A row that stands for one bar product: its picture (32px), then its name in the app's language. */
export function ProductNameCell({ name, names, category, fallback = '—', nameClassName }: ProductNameCellProps) {
  const locale = useLocale();
  const shown = productDisplayName({ ...names, name }, locale);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <ProductImage name={name} category={category} size="sm" />
      <span className={cn('min-w-0 break-words font-semibold text-gray-900', nameClassName)}>{shown || fallback}</span>
    </span>
  );
}
