'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ImagePlus } from 'lucide-react';
import { Button, ProductImage } from '@/components/PresentationFoundation';
import { uploadProductPicture, useProductImageOverrides, type ProductPictureUploadResult } from '@/lib/productImageOverrides';
import { productImageKey, productImageSrc } from '@/lib/productImages';
import { cn } from '@/lib/utils';

export interface ProductPictureFieldProps {
  /** The saved product name: a picture belongs to a name, so one still being typed has none. */
  name: string;
  /** The name in the form around the field, if any. While it stands for another picture, the button waits for the form's Save. */
  typedName?: string;
  category?: string | null;
  disabled?: boolean;
  /** The picture large with the button under it, for a product's own sheet; otherwise 80px beside the button. */
  large?: boolean;
  onResult: (result: ProductPictureUploadResult) => void;
  onUploadingChange: (uploading: boolean) => void;
}

/** The product's picture and, for an owner, the button that sets or replaces it. The upload is saved at once, apart from the form around it. */
export function ProductPictureField({ name, typedName = name, category, disabled, large = false, onResult, onUploadingChange }: ProductPictureFieldProps) {
  const t = useTranslations('products.picture');
  const { items, canUpload } = useProductImageOverrides();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  // Only a clear no turns the button off: when the server could not say, the upload itself answers.
  const notConfigured = canUpload === false;
  const renamed = productImageKey(typedName) !== productImageKey(name);
  const off = disabled || notConfigured || renamed;
  const hint = notConfigured ? 'notConfigured' : renamed ? 'saveNameFirst' : 'hint';

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    onUploadingChange(true);
    const result = await uploadProductPicture(name, file);
    setUploading(false);
    onUploadingChange(false);
    // The same photo can be chosen again after a failure.
    if (fileRef.current) fileRef.current.value = '';
    onResult(result);
  }

  return (
    <div className={cn('flex items-center gap-4', large && 'flex-col text-center')}>
      <div className={cn('shrink-0', large ? 'w-56 max-w-full' : 'w-20')}>
        <ProductImage name={name} category={category} size="fill" />
      </div>
      <div className="min-w-0 space-y-1.5">
        <Button
          variant="outline"
          size="sm"
          icon={<ImagePlus size={16} aria-hidden="true" />}
          loading={uploading}
          loadingLabel={t('uploading')}
          disabled={off}
          aria-describedby="product-picture-hint"
          onClick={() => fileRef.current?.click()}
        >
          {t(productImageSrc(name, items) ? 'change' : 'add')}
        </Button>
        <p id="product-picture-hint" className="text-xs leading-5 text-gray-500">{t(hint)}</p>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        disabled={off}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleFile(event.target.files?.[0])}
      />
    </div>
  );
}
