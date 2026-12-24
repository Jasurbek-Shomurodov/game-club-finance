'use client';

import { useState, type ReactNode } from 'react';
import { productArtKind, productImageSrc, type ProductArtKind } from '@/lib/productImages';
import { useProductImageOverrides } from '@/lib/productImageOverrides';
import { cn } from '@/lib/utils';
import { Skeleton } from './Skeleton';

export type ProductImageSize = 'sm' | 'md' | 'lg' | 'fill';

export interface ProductImageProps {
  /** Product name: uploads and the picture library are looked up by it (`productImageSrc`). */
  name: string;
  /** Product category: picks the drawn tile when the product has no picture. */
  category?: string | null;
  /** `sm` 32px, `md` 40px, `lg` 48px; `fill` takes the width of its parent as a square (a product card). */
  size?: ProductImageSize;
  className?: string;
}

const sizeClasses: Record<ProductImageSize, string> = {
  sm: 'inline-flex h-8 w-8 rounded-lg',
  md: 'inline-flex h-10 w-10 rounded-xl',
  lg: 'inline-flex h-12 w-12 rounded-xl',
  fill: 'flex aspect-square w-full rounded-xl',
};

/** A drawing keeps a margin inside its tile; a small tile gives it more of the room. */
const artClasses: Record<ProductImageSize, string> = {
  sm: 'h-[72%] w-[72%]',
  md: 'h-[70%] w-[70%]',
  lg: 'h-[68%] w-[68%]',
  fill: 'h-[56%] w-[56%]',
};

/**
 * The drawn tiles, one per kind, on a 48 by 48 grid. Two tones from one
 * colour: every shape is outlined in `currentColor` and filled with a faint
 * wash of it; lines that are only detail carry `fill="none"`.
 */
const ART: Record<ProductArtKind, ReactNode> = {
  // A bottle with a label band.
  water: (
    <>
      <rect x="19.5" y="4" width="9" height="5" rx="1.5" />
      <path d="M20 9h8v3.5c0 2.5 5 4 5 9V40a3 3 0 0 1-3 3H18a3 3 0 0 1-3-3V21.5c0-5 5-6.5 5-9z" />
      <path fill="none" d="M15 26h18M15 34h18" />
    </>
  ),
  // A can with its pull tab.
  soda: (
    <>
      <rect x="14" y="9" width="20" height="33" rx="4" />
      <path fill="none" d="M20 9l1.5-4h5l1.5 4M14 15h20M14 36h20" />
      <circle fill="none" cx="24" cy="25.5" r="4.5" />
    </>
  ),
  // A carton with a straw and a fruit on its side.
  juice: (
    <>
      <path d="M14 17l5-7h10l5 7v23a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3z" />
      <path fill="none" d="M14 17h20M25 10l3-6h5M24 23.5c0-2 1.5-3 3-3" />
      <circle fill="none" cx="24" cy="29" r="5.5" />
    </>
  ),
  // A slim can with a bolt.
  energy: (
    <>
      <rect x="16" y="5" width="16" height="38" rx="4" />
      <path fill="none" d="M16 11h16M16 37h16M25.5 16l-5 9h7l-5 9" />
    </>
  ),
  // A cup on its saucer, steaming.
  coffee: (
    <>
      <path d="M10 20h24v8a10 10 0 0 1-10 10h-4a10 10 0 0 1-10-10z" />
      <path fill="none" d="M34 23h2.5a4 4 0 0 1 0 8H33M9 43h26M18 6c-2 3 2 5 0 8M26 6c-2 3 2 5 0 8" />
    </>
  ),
  // A crimped bag with a chip on it.
  chips: (
    <>
      <path d="M14 7h20l-1.5 6c3 7 3 15 0 22l1.5 6H14l1.5-6c-3-7-3-15 0-22z" />
      <path fill="none" d="M15.5 13h17M15.5 35h17" />
      <ellipse fill="none" cx="24" cy="24" rx="5.5" ry="3.5" />
    </>
  ),
  // Two kernels.
  nuts: (
    <>
      <path d="M17 8c7 4 11 11 11 18a11 11 0 0 1-22 0c0-7 4-14 11-18z" />
      <path d="M35 22c4 3 6 7 6 11a6 6 0 0 1-12 0c0-4 2-8 6-11z" />
      <path fill="none" d="M17 16v15M35 28v7" />
    </>
  ),
  // A bar scored into squares, its wrapper pulled down.
  chocolate: (
    <>
      <rect x="12" y="6" width="24" height="36" rx="3" />
      <path fill="none" d="M24 6v24M12 18h24M12 30h24M18 36h12" />
    </>
  ),
  // A sweet in a twisted wrapper.
  candy: (
    <>
      <path d="M16.5 21L7 16v16l9.5-5zM31.5 21L41 16v16l-9.5-5z" />
      <circle cx="24" cy="24" r="8" />
      <path fill="none" d="M20.5 23c1.5-3 6-2.5 6.5 1" />
    </>
  ),
  // A blister of three pads.
  gum: (
    <>
      <rect x="7" y="14" width="34" height="20" rx="4" />
      <rect fill="none" x="12" y="18.5" width="6" height="11" rx="3" />
      <rect fill="none" x="21" y="18.5" width="6" height="11" rx="3" />
      <rect fill="none" x="30" y="18.5" width="6" height="11" rx="3" />
    </>
  ),
  // A cupcake.
  pastry: (
    <>
      <circle cx="24" cy="10.5" r="3" />
      <path d="M12 25a12 11 0 0 1 24 0z" />
      <path d="M14 25h20l-3 17H17z" />
      <path fill="none" d="M21 25l1 17M27 25l-1 17" />
    </>
  ),
  // A bowl, steaming.
  hotFood: (
    <>
      <path d="M8 24h32a16 15 0 0 1-32 0z" />
      <path fill="none" d="M18 43h12M17 8c-2 3 2 5 0 8M24 6c-2 3 2 5 0 8M31 8c-2 3 2 5 0 8" />
    </>
  ),
  // A milk bottle.
  dairy: (
    <>
      <rect x="19" y="4" width="10" height="4" rx="1.5" />
      <path d="M20 8h8v6l5 6v20a3 3 0 0 1-3 3H18a3 3 0 0 1-3-3V20l5-6z" />
      <path fill="none" d="M15 28c3-2 6 2 9 0s6-2 9 0" />
    </>
  ),
  // Three dried cheese balls.
  qurt: (
    <>
      <circle cx="16.5" cy="31" r="8" />
      <circle cx="31.5" cy="31" r="8" />
      <circle cx="24" cy="17" r="8" />
      <path fill="none" d="M21 14c1.5-1.5 3.5-1.5 5 0" />
    </>
  ),
  // A box.
  other: (
    <>
      <path d="M8 16l16-9 16 9v17l-16 9-16-9z" />
      <path fill="none" d="M8 16l16 9 16-9M24 25v17" />
    </>
  ),
};

/**
 * The picture of a bar product: a rounded square that shows the photo an owner
 * uploaded for its name, else its photo from the library
 * (`src/lib/productImages.ts`) or, while it has neither, a drawn tile of the
 * product's kind. A photo that fails to load falls back to the
 * tile. Decorative: the product's name is always shown beside it.
 * `Avatar` is for people.
 */
export function ProductImage({ name, category, size = 'md', className }: ProductImageProps) {
  const src = productImageSrc(name, useProductImageOverrides().items);
  // Remembered by address, so another product in the same place gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const kind = productArtKind(category, name);
  const showsPicture = src !== null && failedSrc !== src;

  return (
    <span
      aria-hidden="true"
      data-product-image={showsPicture ? 'picture' : kind}
      className={cn(
        'shrink-0 select-none items-center justify-center overflow-hidden bg-gray-100 text-gray-500',
        sizeClasses[size],
        className,
      )}
    >
      {showsPicture ? (
        // A plain <img>: the files are small squares, already sized for a tile, behind a signed-in route the image optimizer cannot read.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full w-full object-contain"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <svg
          viewBox="0 0 48 48"
          className={artClasses[size]}
          fill="currentColor"
          fillOpacity={0.16}
          stroke="currentColor"
          strokeWidth={size === 'fill' ? 2 : 3}
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          {ART[kind]}
        </svg>
      )}
    </span>
  );
}

/** The footprint of a `ProductImage` while its row or card loads. */
export function ProductImageSkeleton({ size = 'md', className }: { size?: ProductImageSize; className?: string }) {
  return <Skeleton className={cn('shrink-0', sizeClasses[size], className)} />;
}
