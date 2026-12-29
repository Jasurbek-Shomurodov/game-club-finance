import { ProductImageSkeleton, Skeleton } from '@/components/PresentationFoundation';

/**
 * "Products adjusted most" of StockAdjustmentsLedger while it loads: a picture
 * beside the name and amount, the split bar and the units and days line. Used by the
 * ledger and by the route skeletons that draw it (Write-offs, Reports).
 */
export function TopProductsSkeleton() {
  return (
    <div className="mt-3 space-y-1" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center gap-2.5 px-2.5 py-2">
          <ProductImageSkeleton size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex h-5 items-center justify-between gap-3">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-16" />
            </div>
            <Skeleton className="mt-1.5 h-1.5 w-full rounded-full bg-gray-100" />
            <Skeleton className="mt-2 h-3 w-14 bg-gray-100" />
          </div>
        </div>
      ))}
    </div>
  );
}
