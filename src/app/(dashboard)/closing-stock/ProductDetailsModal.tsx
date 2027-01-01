'use client';

import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { ProductPictureField } from '@/components/bar/ProductPictureField';
import { Button, ButtonLink, DetailList, Modal, ProductImage } from '@/components/PresentationFoundation';
import { normalizeStockCount, type ClosingStockRowData } from '@/lib/closingStock';
import { productsHref } from '@/lib/detailLinks';
import { formatCurrency, formatNumber } from '@/lib/formatters';
import type { ProductPictureUploadResult } from '@/lib/productImageOverrides';
import { productDisplayName } from '@/lib/productNames';

export interface ProductDetailsModalProps {
  /** The product's row on the sheet, unsaved count included; null closes the modal. */
  row: ClosingStockRowData | null;
  onClose: () => void;
  /** Owners set the picture here, as on Products; everyone else only sees it. */
  isOwner: boolean;
  /** The member may open Products. */
  canOpenProducts: boolean;
  /** An upload of the picture started; `onPictureResult` says how it ended. */
  onPictureUpload: () => void;
  onPictureResult: (result: ProductPictureUploadResult) => void;
}

/**
 * The product behind a Closing Stock card, opened over the sheet so the counts
 * typed so far stay as they are. It reads nothing: every figure is the row's own.
 */
export function ProductDetailsModal({ row, onClose, isOwner, canOpenProducts, onPictureUpload, onPictureResult }: ProductDetailsModalProps) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [uploading, setUploading] = useState(false);
  const product = row?.product;
  const link = { variant: 'secondary', fullWidth: true, iconRight: <ArrowRight size={15} aria-hidden="true" /> } as const;

  function unitsLeft(shown: ClosingStockRowData): string {
    if (shown.product.tracks_inventory === false) return t('madeToOrder');
    // Nothing is left to show until a count is typed, as on the card.
    if (shown.closingStock.trim() === '') return '—';
    return `${formatNumber(normalizeStockCount(shown.closingStock))} ${tc(`productUnits.${shown.product.unit ?? 'pcs'}`)}`;
  }

  return (
    <Modal open={Boolean(row)} onClose={onClose} title={product && productDisplayName(product, locale)} locked={uploading}>
      {row && product && (
        <div className="min-w-0 space-y-5">
          {/* An archived product keeps the picture it has, as on Products. */}
          {isOwner && !product.is_deleted ? (
            <ProductPictureField
              large
              name={product.name}
              category={product.category}
              onUploadingChange={(busy) => {
                setUploading(busy);
                if (busy) onPictureUpload();
              }}
              onResult={onPictureResult}
            />
          ) : (
            <div className="mx-auto w-56 max-w-full">
              <ProductImage name={product.name} category={product.category} size="fill" />
            </div>
          )}
          <DetailList
            items={[
              { label: t('category'), value: product.category?.trim() || tc('uncategorized') },
              // An ingredient is never sold (263).
              ...(product.is_ingredient ? [] : [{ label: t('salePrice'), value: `${formatCurrency(product.sale_price)} ${tc('currency')}` }]),
              { label: t('unitsLeft'), value: unitsLeft(row) },
            ]}
          />
          {/* A plain in-app link: with unsaved counts the page's leave guard asks first (CLS-R23). */}
          {canOpenProducts && (uploading
            ? <Button {...link} disabled>{t('openInProducts')}</Button>
            : <ButtonLink {...link} href={productsHref()}>{t('openInProducts')}</ButtonLink>)}
        </div>
      )}
    </Modal>
  );
}
