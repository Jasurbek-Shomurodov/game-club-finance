import { ProductImage } from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';

export interface ProductNameCellProps {
  /** The product's name as the club wrote it; empty for a product that no longer has one. */
  name: string;
  /** Picks the drawn tile when the product has no picture. */
  category?: string | null;
  /** Shown in place of an empty name; the picture is then the plain tile. */
  fallback?: string;
  /** Classes of the name (its colour and weight where the list differs). */
  nameClassName?: string;
}

/** A row that stands for one bar product: its picture (32px), then its name. */
export function ProductNameCell({ name, category, fallback = '—', nameClassName }: ProductNameCellProps) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <ProductImage name={name} category={category} size="sm" />
      <span className={cn('min-w-0 break-words font-semibold text-gray-900', nameClassName)}>{name || fallback}</span>
    </span>
  );
}
